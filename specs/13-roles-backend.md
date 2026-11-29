# SPEC 13 — Backend de roles y permisos

> **Estado:** Implementado
> **Depende de:** SPEC 01, SPEC 08, SPEC 12
> **Fecha:** 2026-11-29
> **Objetivo:** Que `/roles`, `/roles/new` y `/roles/[id]`, y los roles que muestran las pantallas de usuarios, lean y guarden roles y permisos en Neon mediante Prisma y Server Actions validadas con Zod.

## Por qué existe este spec

El SPEC 12 sembró la tabla `rol` con los 4 roles de `data/roles.ts`, pero sin permisos, y dejó las pantallas de `/roles` leyendo ese archivo.
Hoy un rol creado, editado, duplicado o eliminado no sobrevive a una recarga, y un rol nuevo no se puede asignar a un usuario.

El modelo `rol` no cubre lo que muestra el frontend del SPEC 08: le faltan los permisos, la marca de rol del sistema y las fechas de creación y modificación.
Este spec añade esas columnas, una tabla de permisos, y conecta las tres pantallas de roles y el selector, los filtros y las etiquetas de rol de usuarios.

Las Server Actions de este spec tampoco comprueban la sesión.
Valen las mismas restricciones del SPEC 12: solo local y preview, hasta el spec de autenticación.

Este spec extiende a `features/roles` la excepción del SPEC 12 de importar `lib/db` y usar `"use server"`.

## Alcance

**Incluye:**

- Migración `6_role_permissions`: columnas `system`, `created_at` y `updated_at` en `rol`, `intern_key` único y tabla `rol_permission`.
- `prisma/seed.ts` restablece los 4 roles de ejemplo con sus permisos, su marca de sistema y sus fechas.
- Esquemas Zod 4 compartidos por el cliente y el servidor, en `features/roles/schemas.ts`.
- Lecturas en `features/roles/queries.ts` y escrituras en `features/roles/actions.ts`.
- `/roles`, `/roles/new` y `/roles/[id]` leen los roles de la base en cada petición, dentro de `Suspense`.
- Alta, edición, "Duplicar", eliminación y "Deshacer" guardados en la base.
- Reglas de roles del sistema, del Administrador y de roles con usuarios también en el servidor.
- `/users`, `/users/new` y `/users/[id]` leen los roles de la base.
- Cambio del tipo `Role` a fechas ISO, y tipo `SampleRole` para `data/roles.ts`.
- Utilidades de `features/roles/utils.ts` que reciben la lista de roles en vez de leer `data/roles.ts`.

**Fuera de alcance:**

- Aplicar los permisos: ocultar o bloquear pantallas o acciones según el rol.
- Autenticación real y comprobación de sesión en las Server Actions.
- Registrar quién modificó un rol: "por Martín Vidal" sigue fijo.
- Restaurar `client.id_rol` al deshacer una eliminación.
- Reasignar usuarios de un rol desde `/roles`.
- Filtro de usuarios por rol desde la URL (`/users?role=`).
- Tono elegible por rol.
- Módulo de reportes.
- Backend de clientes, tickets, proyectos y servicios.
- Retirar `data/roles.ts`.
- Desplegar en producción pública.

## Modelo de datos

### Migración `6_role_permissions`

Modelos tras la migración (los campos sin comentario no cambian):

```prisma
model rol {
  id_rol         String           @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  rol            String           @db.VarChar(20)
  intern_key     String           @unique @db.VarChar(50) // antes sin @unique
  description    String?          @db.VarChar(255)
  system         Boolean          @default(false)               // nuevo
  created_at     DateTime         @default(now()) @db.Timestamp(6) // nuevo
  updated_at     DateTime         @default(now()) @db.Timestamp(6) // nuevo
  client         client[]
  users          users[]
  rol_permission rol_permission[] // nuevo
}

// Nuevo: un permiso "módulo.acción" por fila.
model rol_permission {
  id_rol     String @db.Uuid
  permission String @db.VarChar(30)
  rol        rol    @relation(fields: [id_rol], references: [id_rol], onDelete: NoAction, onUpdate: NoAction)

  @@id([id_rol, permission])
}
```

- Añadir columnas con valor por defecto y una tabla nueva no pierde datos.
- Los 4 roles sembrados por el SPEC 12 tienen claves distintas, así que el índice único de `intern_key` no falla.
- La clave primaria compuesta impide permisos repetidos en un rol.
- La base no valida que `permission` sea una de las 30 claves: lo hace Zod antes de escribir.
- `description` sigue siendo opcional en la base. Las acciones guardan `""` como `NULL` y las consultas devuelven `NULL` como `""`.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/6_role_permissions/migration.sql`.

### Seed

`prisma/seed.ts` cambia solo en los roles:

- Hace `upsert` completo por UUID de los 4 roles de `data/roles.ts`: `rol`, `intern_key`, `description`, `system`, `created_at` y `updated_at` vuelven a los valores de ejemplo.
- Las fechas salen de restar `createdDaysAgo` y `updatedDaysAgo` a la fecha de ejecución, más tantos milisegundos como la posición del rol en `data/roles.ts`: así el orden por `created_at` es Administrador, Técnico, Solo lectura y Soporte externo, aunque los tres primeros comparten `createdDaysAgo`.
- En la misma transacción, borra los permisos de cada uno de esos 4 roles y crea los de `data/roles.ts`.
- Los roles creados desde la app no se tocan.
- Los roles se siembran antes que los usuarios, como hoy.

### Tipos

`features/roles/types/role.ts`:

```ts
// Rol de la base, tal como lo recibe el frontend.
export interface Role {
  id: string; // UUID
  key: string; // rol.intern_key; no cambia al renombrar
  name: string; // rol.rol, hasta 20 caracteres
  description: string; // "" si rol.description es NULL
  system: boolean;
  permissions: PermissionKey[]; // sin repetidos, en el orden de la matriz
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

// Rol de data/roles.ts, solo para el seed.
export interface SampleRole
  extends Omit<Role, "createdAt" | "updatedAt"> {
  createdDaysAgo: number;
  updatedDaysAgo: number;
}
```

- `RoleFormValues` y `RoleUser` no cambian.
- `data/roles.ts` se tipa con `SampleRole` y solo lo importa `prisma/seed.ts`.
- Las fechas ISO pasan a días en el navegador con `daysSince(today, iso)` de `features/users/utils.ts`, como en el SPEC 12.

### Utilidades

`features/roles/utils.ts` deja de importar `data/roles.ts`. Las funciones que lo leían reciben la lista:

| Antes | Después |
|---|---|
| `findRoleById(id)` | `findRoleById(list, id)` |
| `getRoleName(roleId)` | `getRoleName(list, roleId)` |
| `isRoleNameTaken(name, excludeId?)` | `isRoleNameTaken(list, name, excludeId?)` |
| `isRoleKeyTaken(key)` | `isRoleKeyTaken(list, key)` |

- `getRoleNameError` y `getRoleKeyError` reciben también la lista.
- `getCopyNameAndKey(list, role)` calcula el nombre y la clave de una copia (ver "Duplicar"). La usa el servidor; vive en `utils.ts` para poder probarla sin base.

### Esquemas Zod

`features/roles/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla | Mensaje nuevo |
|---|---|---|
| `name` | `trim`, 1 a 20 | — |
| `description` | `trim`, hasta 255 | "Máximo 255 caracteres." |
| `permissions` | lista de las 30 `PermissionKey` (`z.enum`), hasta 30, sin repetidos | — |
| `id` | UUID (`z.uuid()`) | — |
| `createdAt` | fecha ISO 8601 que no es futura | — |

- Los mensajes de vacío, largo, nombre repetido, clave vacía y clave repetida son los del SPEC 08.
- La regla de "Ver" se valida también: un permiso distinto de `ver` exige el `ver` de su módulo. Si falta, la entrada es inválida.
- Los objetos usan `z.strictObject`.
- Esquemas: `roleFieldsSchema` (`name`, `description`, `permissions`), `createRoleSchema` (los campos), `updateRoleSchema` (`id` y campos), `roleIdSchema` y `restoreRoleSchema` (`id`, `key`, campos y `createdAt`).
- El cliente no envía la clave al crear: el servidor la genera con `generateRoleKey(name)`.
- `getRoleFieldErrors` traduce el resultado de `safeParse` a los códigos de error actuales.

### Acciones

`features/roles/actions.ts` lleva `"use server"` y exporta:

| Acción | Entrada | Efecto |
|---|---|---|
| `createRole` | `name`, `description`, `permissions` | Inserta el rol con `system` falso y sus permisos en una transacción, y redirige a `/roles/<id>?created=1`. |
| `updateRole` | `id`, campos | En una transacción, actualiza nombre y descripción, reemplaza los permisos y pone `updated_at = now()`. Devuelve el rol. |
| `duplicateRole` | `id` | Inserta una copia con `system` falso, los mismos permisos y la descripción del original. Devuelve la copia. |
| `deleteRole` | `id` | En una transacción, borra sus permisos, pone a `NULL` `client.id_rol` de ese rol y lo borra. |
| `restoreRole` | `id`, `key`, campos, `createdAt` | Recrea un rol eliminado con el mismo UUID, clave, permisos y `created_at`, `system` falso y `updated_at = now()`. |

Reglas comunes:

- Toda entrada pasa por `safeParse` antes de consultar la base.
- El resultado es `{ ok: true, role? }` o `{ ok: false, fieldErrors?, formError? }`.
- El nombre repetido se comprueba en el servidor contra todos los roles, sin distinguir mayúsculas ni tildes, con `normalizeText`.
- La clave repetida se comprueba igual y, además, el error `P2002` de `intern_key` pasa a "Ya existe un rol con la clave <clave>.".
- Un `id` que no existe da `formError` "Este rol ya no existe.".
- Un rol con `system` verdadero rechaza en `updateRole` un nombre distinto del guardado con "Los roles del sistema no se pueden renombrar.", y `deleteRole` con "Los roles del sistema no se pueden eliminar.".
- El rol con clave `ADMIN_ROLE_KEY` rechaza en `updateRole` cualquier lista que no tenga los 30 permisos con "El rol Administrador siempre tiene todos los permisos.".
- `deleteRole` cuenta los usuarios del rol dentro de la transacción. Con usuarios, rechaza con "Reasigna a sus N usuarios antes de eliminarlo.", en singular con 1.
- `restoreRole` rechaza un `id` que ya existe con "Este rol ya existe.", y un nombre o clave repetidos con "No pudimos deshacer: ya existe un rol con ese nombre o esa clave.".
- Cualquier otro error de la base da `formError` "No pudimos guardar los cambios. Inténtalo de nuevo.", y el error se registra en el servidor sin los valores del formulario.
- Tras escribir, `revalidatePath("/roles", "layout")` y `revalidatePath("/users", "layout")`, salvo en `deleteRole`, por el mismo motivo que `deleteUser` en el SPEC 12.

### Duplicar

- El nombre es "Copia de <nombre>" y la clave `<clave>_copia`.
- Si el nombre o la clave ya existen, se prueba con "Copia 2 de <nombre>" y `<clave>_copia_2`, luego 3, y así hasta encontrar uno libre.
- El nombre se recorta a 20 caracteres y la clave a 50, sin espacios ni `_` al final.
- Ejemplo: Soporte externo da "Copia de Soporte ext" y `soporte_externo_copia`; duplicarlo otra vez da "Copia 2 de Soporte e" y `soporte_externo_copia_2`.

### Consultas

`features/roles/queries.ts` importa `server-only` y `lib/db`, y exporta:

- `listRoles()`: todos, con sus permisos, ordenados por `created_at` ascendente y después por `id_rol`.
- `getRoleById(id)`: `null` si el `id` no es un UUID válido, sin consultar la base, o si no existe. Usa `cache` de React, como `getUserById`.
- Las consultas usan `select` explícito y devuelven los permisos en el orden de la matriz con `sortPermissions`.

### Diferencias con el frontend que siguen abiertas

| Frontend | Base |
|---|---|
| "por Martín Vidal" en la última modificación | No se guarda quién modificó |
| Tono por `key` en `ROLE_TONES` | No existe; los roles nuevos usan `gray` |
| Permisos mostrados en las pantallas | No se aplican a ninguna ruta |

## Comportamiento

### Lectura y carga

- `app/roles/page.tsx` lee `listRoles()` y `listRoleUsers()` dentro de `<Suspense>` tras `await connection()`, con "Cargando roles…" como respaldo.
- `app/roles/new/page.tsx` lee `listRoles()` del mismo modo, para validar nombre y clave repetidos en el cliente, con "Cargando roles…".
- `app/roles/[id]/page.tsx` lee `getRoleById(id)`, `listRoles()` y `listRoleUsers()`, con "Cargando rol…". Deja de tener `generateStaticParams`. Un `id` inexistente o que no es UUID muestra la página de rol no encontrado.
- `generateMetadata` de `/roles/[id]` sigue el patrón de `/users/[id]`: `await connection()` y `getRoleById`.
- `/users`, `/users/new` y `/users/[id]` leen `listRoles()` en su `Suspense` y la pasan a sus componentes en vez de `data/roles.ts`. `/users/new` muestra "Cargando usuario…" hasta tenerla.
- `npm run build` termina sin `DATABASE_URL`.

### Listado

- El orden es el de `listRoles()`. Todos los roles, también las copias, tienen lápiz y página de edición.
- Ninguna fila empieza abierta salvo Técnico, como en el SPEC 08, si existe.
- "Duplicar" llama a `duplicateRole` y queda `disabled` mientras espera. Al responder `ok`, la copia aparece al final con "Sin usuarios" y el aviso "Creaste «<nombre de la copia>».", con "Deshacer".
- "Deshacer" tras duplicar llama a `deleteRole` con la copia. Al responder `ok`, la quita y muestra "Cambio deshecho.".
- Eliminar llama a `deleteRole` y queda `disabled` mientras espera. Al responder `ok`, quita la fila y muestra "Rol «<nombre>» eliminado.", con "Deshacer".
- "Deshacer" tras eliminar llama a `restoreRole` con el rol eliminado. Al responder `ok`, lo vuelve a poner en su posición y muestra "Cambio deshecho.".
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y la lista no cambia.
- El resumen, la búsqueda, los vacíos y el pie son los del SPEC 08, con los datos de la base.

### Alta

- "Guardar rol" valida en el cliente con el esquema y la lista. Si pasa, llama a `createRole` y el botón queda `disabled` con "Guardando…" mientras espera.
- Los errores del servidor se muestran en sus campos como los del cliente. `formError` se muestra en un `Alert` `danger` sobre el botón. Los valores se conservan.
- Al crear, redirige a `/roles/<id>?created=1`. La edición muestra "Rol <nombre> creado con N permisos." y lo cierra al cambiar cualquier campo.
- Desaparece el enlace "Ver listado" del aviso de creación del alta, que ya no se muestra.

### Edición

- "Guardar cambios" llama a `updateRole` y queda `disabled` con "Guardando…" mientras espera.
- Al guardar, el rol devuelto pasa a ser la referencia y se muestran los avisos del SPEC 08. "última modificación" pasa a "hoy" porque sale de `updatedAt`.
- "Eliminar rol" llama a `deleteRole` tras la confirmación del SPEC 08. Al responder `ok`, se muestra el aviso y el bloqueo del SPEC 08. No hay "Deshacer".
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y la pantalla no cambia.
- Al recargar, la pantalla muestra lo guardado.

### Usuarios

- El selector de rol, los filtros y las etiquetas de `/users` muestran los roles de la base, en el orden de `listRoles()`.
- Un rol creado en `/roles/new` aparece en el selector de `/users/new` y se puede asignar.

### Fallos de la base

- Si una lectura falla, `app/roles/error.tsx` muestra "No pudimos cargar los roles." y `app/users/error.tsx` "No pudimos cargar los usuarios.", con "Reintentar". Ya existen desde el SPEC 12.
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath`, `redirect` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Cambiar `rol` y crear `rol_permission` en `prisma/schema.prisma`, generar `6_role_permissions/migration.sql`, aplicarlo con `migrate deploy` en la rama de ensayo y ejecutar `npx prisma generate`.
2. **Actualizar el seed.** `SampleRole` en `features/roles/types/role.ts`, `data/roles.ts` tipado con él, y el `upsert` completo con permisos en `prisma/seed.ts`. Ejecutarlo dos veces en la rama de ensayo. Hasta el paso 3, `Role` conserva sus campos y las pantallas siguen con `data/roles.ts`.
3. **Cambiar el tipo `Role` y las utilidades.** Fechas ISO, utilidades que reciben la lista, y `role-edit-form.tsx` calculando los días con `daysSince`. Hasta el paso 5, las páginas convierten `data/roles.ts` a `Role` y pasan la lista.
4. **Crear los esquemas.** `features/roles/schemas.ts`, `getRoleFieldErrors` y el mensaje de largo de la descripción.
5. **Crear las consultas.** `features/roles/queries.ts`, y las tres páginas de `/roles` leyendo de la base con `Suspense`, sin `generateStaticParams`.
6. **Conectar los usuarios.** `/users`, `/users/new` y `/users/[id]` leen `listRoles()`. Ya nada salvo el seed importa `data/roles.ts`.
7. **Crear el alta.** `createRole` y `role-create-form.tsx` llamándola, con estado de espera, errores del servidor y aviso `?created=1` en la edición.
8. **Crear la edición.** `updateRole` y `role-edit-form.tsx` llamándola, con las reglas de sistema y Administrador en el servidor.
9. **Crear "Duplicar".** `getCopyNameAndKey`, `duplicateRole` y `roles-list.tsx` llamándola, con "Deshacer" que llama a `deleteRole`. Las copias tienen lápiz.
10. **Crear la eliminación.** `deleteRole` y `restoreRole`, conectadas en `roles-list.tsx` (con "Deshacer") y en `role-danger-zone.tsx`.
11. **Actualizar `CLAUDE.md`.** `/roles` y los roles de `/users` leen Neon. `data/roles.ts` queda solo para el seed. Añadir `6_role_permissions`, `rol_permission`, la excepción de `lib/db` y `"use server"` para `features/roles`, y el aviso de que sus acciones no comprueban sesión. Es un archivo local, sin rastrear en git.

`features/roles` puede importar de `lib/db` solo en `queries.ts` y `actions.ts`.
`features/roles/utils.ts` sigue sin importar de `features/users`; los componentes de `features/roles` pueden importar `daysSince` de `features/users/utils`.
`app/users` importa `listRoles` de `features/roles/queries`; `features/users` no importa `queries.ts` ni `actions.ts` de `features/roles`.
Los pasos 3, 8 y 10 superan 50 líneas por los cambios en los formularios; se aceptan porque dividirlos dejaría pantallas a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `6_role_permissions` está aplicada en la rama de ensayo de Neon.
- [x] Solo `features/users/queries.ts`, `features/users/actions.ts`, `features/roles/queries.ts`, `features/roles/actions.ts` y `prisma/seed.ts` importan `lib/db` o `@prisma/client`. Solo los dos `actions.ts` contienen `"use server"`.
- [x] Solo `prisma/seed.ts` importa `data/roles.ts`.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Tras `npx prisma db seed`, `rol` tiene 4 filas y `rol_permission` 50 (30 + 10 + 6 + 4). Ejecutarlo otra vez deja las mismas filas.
- [x] `/roles` muestra "4 roles · 2 del sistema, 2 personalizados", 30/30, 10/30, 6/30 y 4/30, y "1 usuario", "3 usuarios", "2 usuarios" y "Sin usuarios", como en el SPEC 08.
- [x] Antes de cargar, `/roles` muestra "Cargando roles…", sin errores de hidratación en consola.
- [x] Crear "Soporte nivel 2" con la plantilla Solo lectura redirige a `/roles/<uuid>?created=1` con "Rol Soporte nivel 2 creado con 6 permisos.". Al recargar `/roles`, aparece al final con 6/30.
- [x] Crear otro rol "soporte NIVEL 2" muestra "Ya existe un rol con ese nombre." y la base no cambia.
- [x] Tras crearlo, el selector de `/users/new` muestra 5 roles y crear un usuario con "Soporte nivel 2" funciona.
- [x] En Técnico, quitar "Crear en Servicios" y guardar muestra "Rol «Técnico» actualizado. Afecta a 3 usuarios.". Al recargar, Técnico muestra 9/30 y "última modificación hoy".
- [x] Renombrar Solo lectura enviando el nombre desde DevTools muestra "Los roles del sistema no se pueden renombrar." y la base no cambia.
- [x] Quitar `disabled` a una casilla del Administrador desde DevTools, desmarcarla y guardar muestra "El rol Administrador siempre tiene todos los permisos." y la base no cambia.
- [x] "Duplicar" en Soporte externo añade al final "Copia de Soporte ext", con `soporte_externo_copia`, 4/30, "Sin usuarios" y lápiz. Duplicarlo otra vez añade "Copia 2 de Soporte e" con `soporte_externo_copia_2`.
- [x] Tras recargar, las copias siguen y su lápiz abre su edición.
- [x] "Deshacer" tras duplicar quita la copia, muestra "Cambio deshecho." y al recargar ya no está.
- [x] Eliminar Soporte externo en el listado muestra "Rol «Soporte externo» eliminado."; al recargar no está.
- [x] "Deshacer" tras eliminarlo lo recrea con el mismo UUID, 4/30 y la misma fecha de creación; `/roles/<uuid de Soporte externo>` vuelve a abrir.
- [x] Llamar a `deleteRole` con el UUID de Técnico muestra "Reasigna a sus 3 usuarios antes de eliminarlo." y con el de Administrador "Los roles del sistema no se pueden eliminar.". La base no cambia.
- [x] Eliminar "Soporte nivel 2" desde su edición, tras reasignar a su usuario, muestra el aviso y el bloqueo del SPEC 08, y `rol_permission` ya no tiene filas de ese rol.
- [x] `/roles/not-found` y `/roles/00000000-0000-0000-0000-000000000000` muestran la página de rol no encontrado.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/roles` muestra "No pudimos cargar los roles." con "Reintentar", sin la URL.
- [x] Con la base caída tras cargar la edición, "Guardar cambios" muestra "No pudimos guardar los cambios. Inténtalo de nuevo." y conserva lo escrito.
- [x] El login con `martin.vidal@example.com`, `crm-demo-2026` y `123456` sigue llevando a `/dashboard`.
- [x] Con Playwright, `/roles`, `/roles/new`, `/roles/[id]`, `/users` y `/users/new` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.

## Decisiones

- **Sí:** tabla `rol_permission` con clave primaria compuesta. Normalizada, sin repetidos por construcción y lista para aplicar permisos; lo eligió el usuario.
- **No:** columna `text[]` o JSONB en `rol`. Más simples, pero sin garantías en la base y peor para consultar "quién puede X".
- **No:** `CHECK` con las 30 claves en la base. Prisma no lo representa en el esquema y Zod ya lo valida.
- **Sí:** columnas `system`, `created_at` y `updated_at`, e `intern_key` único. Cubren lo que muestra el SPEC 08; lo eligió el usuario.
- **No:** `updated_by`. Sin sesión real siempre sería Martín Vidal y añadiría otra referencia que tratar al borrar usuarios.
- **Sí:** `/users` también lee los roles de la base. Un rol nuevo se puede asignar y el selector cuadra con la validación de `createUser`; lo eligió el usuario.
- **Sí:** "Duplicar" y eliminar se guardan, y "Deshacer" llama a la acción inversa. Conserva la experiencia del SPEC 08 con datos reales; lo eligió el usuario.
- **No:** eliminar solo desde la edición o quitar "Deshacer". Perdería comportamiento del SPEC 08.
- **Sí:** las copias tienen UUID, lápiz y página de edición. Ya existen en la base; el SPEC 08 las dejaba sin página porque eran locales.
- **Sí:** recortar y numerar el nombre y la clave de las copias. Siempre se puede duplicar sin superar los 20 caracteres de `rol.rol`; lo eligió el usuario.
- **Sí:** al eliminar, poner a `NULL` `client.id_rol` en una transacción. Mismo patrón que `deleteUser`; lo eligió el usuario.
- **No:** bloquear la eliminación por clientes. Los clientes no tienen backend y nadie podría quitar esa referencia.
- **Sí:** `restoreRole` recrea el rol con el mismo UUID y fecha de creación. Los enlaces a `/roles/<uuid>` vuelven a funcionar.
- **No:** restaurar `client.id_rol` al deshacer. Habría que enviar al servidor la lista de clientes; se acepta mientras los clientes no tengan backend.
- **Sí:** tras crear, ir a la edición con `?created=1`. Evita un segundo envío duplicado, como en usuarios; lo eligió el usuario.
- **Sí:** orden por `created_at` y copias al final. Lo que se ve no cambia al recargar; lo eligió el usuario.
- **No:** insertar la copia debajo del original. Saltaría de sitio al recargar.
- **Sí:** el seed restablece los 4 roles de ejemplo con sus permisos. Repetirlo deja un estado conocido sin tocar los roles creados en la app; lo eligió el usuario.
- **Sí:** el servidor genera la clave al crear. El cliente no puede elegir una clave que no siga la regla del SPEC 08.
- **Sí:** reglas de sistema, Administrador y usuarios también en el servidor. Las Server Actions son públicas y el cliente se puede saltar.
- **Sí:** la regla de "Ver" también en el esquema. Nunca se guarda un permiso sin "Ver".
- **Sí:** lectura dinámica con `Suspense` y `connection()`, sin `"use cache"`. Mismo motivo que el SPEC 12: la build no necesita la base.
- **Sí:** solo local y preview, sin comprobar sesión. Mismo criterio que el SPEC 12.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Las Server Actions aceptan llamadas de cualquiera, incluido `restoreRole` con un UUID elegido. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| Hay claves repetidas en `rol` y el índice único falla. | Antes de migrar, buscar repetidos de `intern_key` en la rama; hoy solo están los 4 del seed. |
| Cambiar la firma de las utilidades rompe las pantallas de usuarios. | Hacerlo en el paso 3 con las páginas convirtiendo `data/roles.ts`, y comprobar `/users` y `npx tsc --noEmit` al cerrarlo. |
| Dos copias simultáneas eligen el mismo nombre o clave. | El índice único de `intern_key` rechaza la segunda; `duplicateRole` reintenta con el número siguiente una vez. |
| Se asigna un usuario a un rol mientras otro lo elimina. | `deleteRole` cuenta los usuarios dentro de la transacción; la clave foránea `NoAction` impide borrar un rol con usuarios. |
| "Deshacer" falla porque otro rol tomó el nombre o la clave. | `restoreRole` devuelve su error y el aviso lo muestra; el rol sigue eliminado. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer; compilar sin `DATABASE_URL` al cerrar los pasos 5 y 6. |

## Qué **no** está en este spec

- Aplicar los permisos en las pantallas.
- Autenticación real y comprobación de sesión en las acciones.
- Registrar quién modificó un rol.
- Restaurar `client.id_rol` al deshacer.
- Reasignar usuarios desde `/roles` y filtro de usuarios por rol desde la URL.
- Tono elegible por rol y módulo de reportes.
- Backend de clientes, tickets, proyectos y servicios.
- Retirar `data/roles.ts`.
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
