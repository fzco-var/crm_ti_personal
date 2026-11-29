# SPEC 12 — Backend de usuarios

> **Estado:** Implementado
> **Depende de:** SPEC 01, SPEC 07, SPEC 08, SPEC 11
> **Fecha:** 2026-11-28
> **Objetivo:** Que `/users`, `/users/new` y `/users/[id]` lean y guarden los usuarios en Neon mediante Prisma y Server Actions validadas con Zod, con contraseñas cifradas con scrypt.

## Por qué existe este spec

Es el primer módulo que se conecta a la base.
Hasta ahora `data/users.ts` alimenta a `/users`, a `/roles` (usuarios de cada rol) y al login simulado, y ningún cambio sobrevive a una recarga.

El modelo `users` de Prisma no cubre lo que muestra el frontend del SPEC 07: le faltan el estado de la cuenta, la contraseña temporal, la fecha de cambio de contraseña, la 2FA y el último acceso.
Además, `users.id_rol` apunta a `rol`, que está vacía, mientras los roles viven en `data/roles.ts`.
Este spec amplía `users`, siembra `rol` y `users` con los datos de ejemplo y deja los roles y el login para sus propios specs.

Las Server Actions son endpoints POST públicos.
La sesión del SPEC 11 solo existe en el navegador, así que hasta el spec de autenticación real cualquiera que abra la app puede escribir en la tabla `users`.
Por eso este spec solo se usa en local y en entornos de preview (ver Riesgos).

Este spec sustituye para `features/users` la regla de los SPEC 03 a 11 de no importar `lib/db` ni usar `"use server"`.

## Alcance

**Incluye:**

- Migración `5_user_account_fields`: columnas nuevas en `users`, largos ampliados y `email` único.
- `prisma/seed.ts` idempotente con los 4 roles de `data/roles.ts` y los 6 usuarios de `data/users.ts`.
- Contraseñas cifradas con scrypt de `node:crypto`, en `lib/password.ts`.
- Esquemas Zod 4 compartidos por el cliente y el servidor, en `features/users/schemas.ts`.
- Lecturas en `features/users/queries.ts` y escrituras en `features/users/actions.ts`.
- `/users`, `/users/new` y `/users/[id]` leen la base en cada petición, dentro de `Suspense`.
- Alta, edición, contraseña temporal, desactivación, reactivación, "Restablecer 2FA" y eliminación guardadas en la base.
- Protección de la cuenta propia (`CURRENT_USER_ID`) también en el servidor.
- `/roles` y `/roles/[id]` leen de la base los usuarios de cada rol.
- `app/users/error.tsx` y `app/roles/error.tsx` para cuando la base no responde, y `Alert` `danger` en las acciones fallidas.
- Cambio del tipo `User` a fechas ISO, y tipo `SampleUser` para `data/users.ts`.

**Fuera de alcance:**

- Autenticación real: el login sigue usando `data/users.ts` y `DEMO_PASSWORD`, y un usuario creado en la base todavía no puede entrar.
- Comprobar la sesión en las Server Actions y proteger rutas.
- Backend de roles y permisos: las pantallas de `/roles` siguen leyendo los roles de `data/roles.ts` y sus cambios no se guardan.
- Tablas de sesiones y de actividad: el panel de seguridad las muestra vacías.
- Escribir `last_access_at`: solo lo rellena el seed.
- Envío real del enlace de restablecimiento y 2FA real.
- Backend de clientes, tickets, proyectos y servicios.
- Retirar `data/users.ts`.
- Desplegar en producción pública.

## Modelo de datos

### Migración `5_user_account_fields`

Modelo `users` tras la migración (los campos sin comentario no cambian):

```prisma
model users {
  id_user             String            @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  first_name          String            @db.VarChar(30)  // antes 20
  last_name           String            @db.VarChar(30)  // antes 25
  user_name           String            @unique @db.VarChar(24) // antes 20
  email               String            @unique @db.VarChar(255) // antes 50, sin @unique
  password            String            @db.VarChar(255)
  id_rol              String?           @db.Uuid
  created_at          DateTime?         @default(now()) @db.Timestamp(6) // nuevo default
  active              Boolean           @default(true)   // nuevo
  password_temporary  Boolean           @default(false)  // nuevo
  password_changed_at DateTime          @default(now()) @db.Timestamp(6) // nuevo
  two_factor_active   Boolean           @default(false)  // nuevo
  last_access_at      DateTime?         @db.Timestamp(6) // nuevo; null es "nunca"
  tickets             tickets[]
  rol                 rol?              @relation(fields: [id_rol], references: [id_rol], onDelete: NoAction, onUpdate: NoAction)
  ticket_activity     ticket_activity[]
}
```

- Ampliar un `VarChar` y añadir columnas con valor por defecto no pierde datos.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/5_user_account_fields/migration.sql`.
- `user_name` y `email` se guardan siempre en minúsculas, así el índice único no distingue mayúsculas.
- `id_rol` sigue siendo opcional en la base. Las acciones exigen un rol que exista en `rol`.

### Seed

`prisma/seed.ts` se ejecuta con `npx prisma db seed`, configurado en `prisma7.config.ts` como `migrations.seed: "tsx prisma/seed.ts"`.

- Carga `dotenv/config` y crea su propio `PrismaClient` con `PrismaPg` sobre `DIRECT_URL`.
- Hace `upsert` por UUID, así que repetirlo no duplica filas.
- Roles: los 4 de `data/roles.ts`, con `rol = name`, `intern_key = key` y `description`. Los permisos no se guardan.
- Usuarios: los 6 de `data/users.ts`, con `username` y `email` en minúsculas y `password = hashPassword(DEMO_PASSWORD)`.
- Los desfases pasan a fechas restando días a la fecha de ejecución: `created_at`, `password_changed_at` y `last_access_at` (`null` si `lastAccessDaysAgo` es `null`).
- `active`, `password_temporary` y `two_factor_active` se copian.
- Las sesiones y la actividad de `data/users.ts` no se guardan.

### Contraseñas

`lib/password.ts` exporta `hashPassword(password)` y `verifyPassword(password, stored)`.

- Formato guardado: `scrypt$<N>$<r>$<p>$<sal en base64>$<hash en base64>`, con `N = 16384`, `r = 8`, `p = 1`, sal de 16 bytes de `randomBytes` y hash de 64 bytes.
- `verifyPassword` compara con `timingSafeEqual`. Este spec no lo usa en el login, pero lo deja probado para el spec de autenticación.
- `lib/password.ts` solo importa de `node:crypto`, para que `prisma/seed.ts` pueda usarlo.

### Tipos

`features/users/types/user.ts`:

```ts
// Usuario de la base, tal como lo recibe el frontend.
export interface User {
  id: string; // UUID
  firstName: string;
  lastName: string;
  username: string; // sin "@", en minúsculas
  email: string; // en minúsculas
  roleId: string; // "" si id_rol es null
  active: boolean;
  passwordTemporary: boolean;
  passwordChangedAt: string; // ISO 8601
  twoFactorActive: boolean; // false es "Pendiente"
  createdAt: string; // ISO 8601
  lastAccessAt: string | null; // null es "nunca"
}

// Usuario de data/users.ts, solo para el seed y el login simulado.
export interface SampleUser {
  // los mismos campos que el User del SPEC 07, con desfases en días,
  // `sessions` y `activity`
}
```

- `UserSession` y `UserActivity` se quedan solo para `SampleUser`.
- `UserFormValues` y `UserCreateValues` salen de `z.input` de los esquemas, con los mismos campos que hoy.
- `features/roles/types/role.ts` añade `RoleUser = { id; firstName; lastName; username; roleId; active }`. `features/roles/utils.ts` deja de importar `data/users.ts`.
- Las fechas ISO pasan a días en el navegador: `daysSince(today, iso)` en `features/users/utils.ts` convierte el ISO a la fecha local y la resta a `useToday`. `formatPasswordAge`, `formatDaysAgo` y `formatLastAccess` reciben esos días, como hoy.

### Esquemas Zod

`features/users/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla | Mensaje nuevo |
|---|---|---|
| `firstName` | `trim`, 1 a 30 | "Máximo 30 caracteres." |
| `lastName` | `trim`, 1 a 30 | "Máximo 30 caracteres." |
| `username` | `trim`, minúsculas, `/^[a-z0-9._]{3,24}$/` | — |
| `email` | `trim`, minúsculas, `/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/`, hasta 255 | "Máximo 255 caracteres." |
| `roleId` | UUID (`z.uuid()`) | — |
| `password` | 12 a 128 caracteres | "Máximo 128 caracteres." |
| `id` | UUID | — |

- Los mensajes de vacío, formato y largo mínimo son los del SPEC 07. Los repetidos ("Ese nombre de usuario ya existe." y "Ese email ya está en uso.") solo los da el servidor.
- Los objetos usan `z.strictObject`: una clave desconocida invalida la entrada.
- Esquemas: `userFieldsSchema`, `createUserSchema` (campos, `password`, `forcePasswordChange`), `updateUserSchema` (`id`, campos y `temporaryPassword` opcional) y `userIdSchema`.
- `getUserFieldErrors` pasa a traducir el resultado de `safeParse` a los códigos de error actuales. `isUsernameTaken` e `isEmailTaken` se eliminan del cliente.
- La fuerza y la generación de contraseña siguen en `features/users/utils.ts`.

### Acciones

`features/users/actions.ts` lleva `"use server"` y exporta:

| Acción | Entrada | Efecto |
|---|---|---|
| `createUser` | `UserCreateValues` | Inserta con `active` verdadero, `two_factor_active` falso, `password_temporary = forcePasswordChange`, y redirige a `/users/<id>?created=1`. |
| `updateUser` | `id`, campos, `temporaryPassword?` | Actualiza los campos. Con contraseña temporal, cambia `password`, pone `password_temporary` verdadero y `password_changed_at = now()`. |
| `setUserActive` | `id`, `active` | Cambia `active`. |
| `resetTwoFactor` | `id` | Pone `two_factor_active` falso. |
| `deleteUser` | `id` | En una transacción, pone a `NULL` `tickets.assignee_id` y `ticket_activity.id_user` de ese usuario y lo borra. |

Reglas comunes:

- Toda entrada pasa por `safeParse` antes de consultar la base.
- El resultado es `{ ok: true, user? }` o `{ ok: false, fieldErrors?, formError? }`. Nunca incluye `password`.
- Un `roleId` que no existe en `rol` da el error de campo "Elige un rol válido.".
- Un `id` que no existe da `formError` "Este usuario ya no existe.".
- El error `P2002` de Prisma pasa a "Ese nombre de usuario ya existe." o "Ese email ya está en uso.", según la restricción.
- Cualquier otro error de la base da `formError` "No pudimos guardar los cambios. Inténtalo de nuevo.", y el error se registra en el servidor sin los valores del formulario.
- Con `id = CURRENT_USER_ID`, `updateUser` rechaza un `roleId` distinto del guardado con "No puedes cambiar el rol de tu propia cuenta.", `setUserActive(false)` con "No puedes desactivar tu propia cuenta." y `deleteUser` con "No puedes eliminar tu propia cuenta.".
- Tras escribir, `revalidatePath("/users", "layout")` y `revalidatePath("/roles", "layout")`, salvo en `deleteUser`: cualquier `revalidatePath` en la acción vuelve a pedir la página actual, que ya no encuentra al usuario y sustituye el aviso por "Usuario no encontrado". `/users` y `/roles` leen la base en cada petición, así que al volver a ellas ya no aparece (decidido al implementar el paso 12).

### Consultas

`features/users/queries.ts` importa `server-only` y `lib/db`, y exporta:

- `listUsers()`: todos, ordenados por `created_at` ascendente y después por `id_user`.
- `getUserById(id)`: `null` si el `id` no es un UUID válido, sin consultar la base, o si no existe.
- `listRoleUsers()`: `RoleUser[]` para `/roles`, en el mismo orden.
- Las consultas usan `select` explícito y nunca leen `password`.

### Diferencias con el frontend que siguen abiertas

| Frontend | Base |
|---|---|
| Sesiones y actividad en el panel de seguridad | No existen |
| Permisos de los roles | `rol` no tiene permisos |
| Roles creados o editados en `/roles` | No se guardan |
| Login con `data/users.ts` | `users.password` con hash, todavía sin usar |

## Comportamiento

### Lectura y carga

- `app/users/page.tsx` y `app/users/[id]/page.tsx` leen dentro de `<Suspense>` tras `await connection()`, con "Cargando usuarios…" y "Cargando usuario…" como respaldo.
- `/users/[id]` deja de tener `generateStaticParams`. Un `id` inexistente o que no es UUID muestra la página de usuario no encontrado.
- `app/roles/page.tsx` y `app/roles/[id]/page.tsx` leen `listRoleUsers()` del mismo modo y lo pasan a `RolesList` y `RoleEditForm`. `getRoleUsers(list, roleId)` filtra esa lista.
- `npm run build` termina sin `DATABASE_URL`: ninguna lectura ocurre al prerenderizar.

### Listado

- Igual que en el SPEC 07, con los datos de la base.
- "Restablecer" sigue mostrando solo el aviso.

### Alta

- "Crear usuario" valida en el cliente con el esquema. Si pasa, llama a `createUser` y el botón queda `disabled` con "Creando…" mientras espera.
- Los errores del servidor se muestran en sus campos como los del cliente. `formError` se muestra en un `Alert` `danger` sobre el botón. Los valores escritos se conservan.
- Al crear, redirige a `/users/<id>?created=1`. La edición muestra el aviso "Usuario @<usuario> creado con el rol <rol>." y lo cierra al cambiar cualquier campo.

### Edición

- "Guardar cambios" llama a `updateUser` y queda `disabled` con "Guardando…" mientras espera.
- Al guardar, el usuario devuelto pasa a ser el valor guardado y se muestra "Cambios guardados (N).".
- "Desactivar" y "Reactivar" llaman a `setUserActive`. "Restablecer 2FA" llama a `resetTwoFactor`. Sus avisos son los del SPEC 07 y aparecen solo si la acción responde `ok`.
- "Cerrar todas las sesiones" queda `disabled` con "No hay sesiones abiertas.". La actividad muestra "Sin actividad registrada.".
- "Enviar enlace de restablecimiento" sigue mostrando solo el aviso.
- "Eliminar definitivamente" llama a `deleteUser`. Al responder `ok`, se muestra el aviso y el bloqueo del SPEC 07.
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y la pantalla no cambia.
- Al recargar, la pantalla muestra lo guardado.

### Fallos de la base

- Si una lectura falla, `app/users/error.tsx` muestra "No pudimos cargar los usuarios." y `app/roles/error.tsx` "No pudimos cargar los roles.", con el botón "Reintentar".
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath`, `redirect`, `error.js` y Cache Components.
Antes de aplicar la migración, comprobar a qué rama de Neon apunta `DIRECT_URL`. Los pasos 2 y 4 se prueban en una rama de desarrollo; la principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Instalar dependencias.** `zod` y `server-only` en `dependencies`, `tsx` en `devDependencies`.
2. **Migrar el esquema.** Cambiar `users` en `prisma/schema.prisma`, generar `5_user_account_fields/migration.sql`, aplicarlo con `migrate deploy` en la rama de desarrollo y ejecutar `npx prisma generate`.
3. **Crear el cifrado.** `lib/password.ts`, con `hashPassword` y `verifyPassword`.
4. **Crear el seed.** `SampleUser` en `features/users/types/user.ts`, `data/users.ts` tipado con él, `prisma/seed.ts` y `migrations.seed` en `prisma7.config.ts`. Ejecutarlo dos veces en la rama de desarrollo.
5. **Crear los esquemas.** `features/users/schemas.ts`, y `getUserFieldErrors` en `features/users/utils.ts` traduciendo `safeParse`. Añadir los mensajes de largo máximo.
6. **Cambiar el tipo `User`.** Fechas ISO, `daysSince`, y `users-table.tsx`, `user-edit-form.tsx` y `user-security.tsx` calculando los días con `useToday`. Hasta el paso 7, `app/users` convierte `data/users.ts` a `User`.
7. **Crear las consultas.** `features/users/queries.ts`, y `app/users/page.tsx` y `app/users/[id]/page.tsx` leyendo de la base con `Suspense`, sin `generateStaticParams`.
8. **Crear el error de lectura.** `app/users/error.tsx`.
9. **Crear el alta.** `createUser` en `features/users/actions.ts` y `user-create-form.tsx` llamándola, con estado de espera, errores del servidor y aviso `?created=1` en la edición.
10. **Crear la edición.** `updateUser` y `user-edit-form.tsx` llamándola, con contraseña temporal y protección de la cuenta propia.
11. **Crear las acciones inmediatas.** `setUserActive` y `resetTwoFactor`, conectadas en `user-edit-form.tsx` y `user-security.tsx`, y "Cerrar todas las sesiones" `disabled`.
12. **Crear la eliminación.** `deleteUser` con la transacción y `user-danger-zone.tsx` llamándola.
13. **Conectar los roles.** `RoleUser` en `features/roles/types/role.ts`, `getRoleUsers(list, roleId)`, `listRoleUsers()` en `app/roles/page.tsx` y `app/roles/[id]/page.tsx`, y `app/roles/error.tsx`.
14. **Actualizar `CLAUDE.md`.** `/users` y los usuarios de `/roles` leen Neon. `data/users.ts` queda para el seed y el login. Añadir `5_user_account_fields`, `npx prisma db seed`, `lib/password.ts`, la excepción de `lib/db` y `"use server"` para `features/users`, y el aviso de que las acciones no comprueban sesión. Es un archivo local, sin rastrear en git.

`features/users` puede importar de `lib/db` y `lib/password` solo en `queries.ts` y `actions.ts`.
`app/roles` importa `listRoleUsers` de `features/users/queries`; `features/roles` sigue sin importar de `features/users` más que `utils` y `constants`.
Los pasos 9 y 10 superan 50 líneas por el marcado de los formularios; se aceptan porque dividirlos dejaría el formulario a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `5_user_account_fields` está aplicada en la rama de desarrollo de Neon.
- [x] Solo `features/users/queries.ts`, `features/users/actions.ts` y `prisma/seed.ts` importan `lib/db` o `@prisma/client`. Solo `features/users/actions.ts` contiene `"use server"`.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] `features/roles` no importa `data/users.ts` y solo importa de `features/users` sus `utils` y `constants`.
- [x] Tras `npx prisma db seed`, `rol` tiene 4 filas y `users` 6. Ejecutarlo otra vez deja las mismas filas.
- [x] Cada `users.password` empieza por `scrypt$` y no contiene `crm-demo-2026`. `verifyPassword("crm-demo-2026", <hash>)` devuelve `true` y `verifyPassword("otra", <hash>)` devuelve `false`.
- [x] `/users` muestra "6 usuarios · 1 con contraseña temporal · 1 desactivado", 6 filas y "Mostrando 6 de 6 usuarios", como en el SPEC 07.
- [x] Antes de cargar, `/users` muestra "Cargando usuarios…", sin errores de hidratación en consola.
- [x] Crear "Pedro Núñez", `@pnunez`, `pedro.nunez@example.com`, Técnico, redirige a `/users/<uuid>?created=1` con "Usuario @pnunez creado con el rol Técnico.".
- [x] Después, `/users` muestra 7 filas y, al recargar, sigue mostrándolas.
- [x] Crear otro usuario con `@crojas` muestra "Ese nombre de usuario ya existe." en el campo, y con `CAMILA.ROJAS@example.com`, "Ese email ya está en uso.". La base no cambia.
- [x] Un nombre de 31 caracteres muestra "Máximo 30 caracteres." y no llega al servidor.
- [x] En `/users/<uuid de Camila Rojas>`, cambiar el rol a Administrador y guardar muestra "Cambios guardados (1).". Al recargar, el rol es Administrador.
- [x] Definir una contraseña temporal de 16 caracteres y guardar deja "Temporal, aún sin cambiar." tras recargar, y cambia su `password` en la base.
- [x] "Desactivar" en Camila Rojas deja `active = false` en la base y la etiqueta "Desactivado" en `/users` al recargar. "Reactivar" lo revierte.
- [x] "Restablecer 2FA" deja "Pendiente" tras recargar.
- [x] "Cerrar todas las sesiones" está `disabled` y la actividad dice "Sin actividad registrada.".
- [x] En Martín Vidal, quitar `disabled` a un radio de rol desde DevTools y guardar muestra "No puedes cambiar el rol de tu propia cuenta." y la base no cambia.
- [x] Con un ticket de prueba cuyo `assignee_id` es Pedro Núñez, eliminarlo escribiendo `pnunez` muestra "Usuario @pnunez eliminado.". El ticket sigue en la base con `assignee_id` nulo y `/users` vuelve a 6 filas.
- [x] `/users/not-found` y `/users/00000000-0000-0000-0000-000000000000` muestran la página de usuario no encontrado.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/users` muestra "No pudimos cargar los usuarios." con "Reintentar", y `/roles`, "No pudimos cargar los roles.". Ninguno muestra la URL.
- [x] Con la base caída tras cargar la edición, "Guardar cambios" muestra "No pudimos guardar los cambios. Inténtalo de nuevo." y conserva lo escrito.
- [x] Tras crear un usuario Técnico, `/roles` cuenta 4 usuarios en Técnico y `/roles/<uuid de Técnico>` lo lista.
- [x] El login con `martin.vidal@example.com`, `crm-demo-2026` y `123456` sigue llevando a `/dashboard`.
- [x] Ninguna respuesta de las acciones ni ningún registro del servidor contiene una contraseña.
- [x] Con Playwright, `/users`, `/users/new`, `/users/[id]` y `/roles` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.

## Decisiones

- **Sí:** columnas nuevas en `users` para estado, contraseña temporal, cambio de contraseña, 2FA y último acceso. Mantiene casi todo el SPEC 07; lo eligió el usuario.
- **No:** tablas de sesiones y actividad. Sin login real solo tendrían datos inventados.
- **Sí:** largos 30, 30, 24 y 255, y `email` único. Lo pidió el usuario; 24 coincide con la regla de usuario del SPEC 07.
- **Sí:** usuario y email en minúsculas al guardar. Así el índice único hace de comprobación sin distinguir mayúsculas.
- **Sí:** sembrar `rol` con los 4 roles y los mismos UUID, y dejar los roles en `data/roles.ts`. La clave foránea funciona sin hacer ya el backend de roles; lo eligió el usuario.
- **No:** backend de roles en este spec. Sumaría permisos y otras tres pantallas.
- **Sí:** `/roles` lee los usuarios de la base y el login sigue con `data/users.ts`. Lo eligió el usuario; los conteos de roles cuadran con `/users`.
- **No:** login contra la base. Es la mitad de la autenticación real y va en su spec.
- **Sí:** Server Actions. Es lo propio de App Router; lo eligió el usuario.
- **No:** Route Handlers REST. No hay otros clientes además de la web.
- **Sí:** scrypt de `node:crypto`. No añade dependencias y es resistente a ataques por fuerza bruta; lo eligió el usuario.
- **No:** argon2 y bcryptjs. El primero añade un binario nativo; el segundo es más débil.
- **Sí:** contraseña de hasta 128 caracteres. Limita el coste de scrypt ante entradas enormes.
- **Sí:** seed idempotente con `upsert` y `tsx`. Se puede repetir y `tsx` resuelve el alias `@/`; lo eligió el usuario.
- **No:** datos de ejemplo en una migración. Llegarían a producción.
- **Sí:** lectura dinámica con `Suspense` y `connection()`. La build no necesita la base; lo eligió el usuario.
- **No:** `"use cache"` con `cacheTag`. Obligaría a conectar la base al compilar.
- **Sí:** al eliminar, poner a `NULL` las referencias en una transacción. Conserva tickets e historial; lo eligió el usuario.
- **No:** bloquear el borrado o borrado lógico. El primero obliga a reasignar a mano; el segundo complica todas las consultas.
- **Sí:** validación en capas con Zod 4: esquema compartido, servidor como autoridad, `z.strictObject`, restricciones únicas en la base y reglas de cuenta propia en el servidor. El usuario pidió más seguridad y eligió esta recomendación.
- **Sí:** traducir `P2002` en vez de solo consultar antes de insertar. Dos altas simultáneas podrían pasar la consulta.
- **Sí:** `server-only` en `queries.ts` y `select` sin `password`. Evita que la consulta o el hash lleguen al cliente.
- **Sí:** `error.tsx` en `/users` y `/roles`, y `Alert` en las acciones. Lo eligió el usuario.
- **No:** volver a `data/users.ts` si la base falla. Ocultaría el problema y mezclaría dos fuentes.
- **Sí:** "Restablecer 2FA" se guarda; sesiones y enlace siguen simulados. Lo eligió el usuario.
- **Sí:** fechas ISO en `User` y `SampleUser` con desfases para `data/users.ts`. Los días se calculan en el navegador, como en el resto del CRM; lo eligió el usuario.
- **No:** convertir a desfases en el servidor. Cerca de medianoche el servidor y el navegador podrían diferir en un día.
- **Sí:** tras crear, ir a la edición del usuario nuevo con `?created=1`. Evita un segundo envío duplicado; lo eligió el usuario.
- **Sí:** solo local y preview, sin comprobar sesión en las acciones. Lo eligió el usuario; el spec de autenticación la añadirá.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Las Server Actions aceptan llamadas de cualquiera mientras no haya autenticación. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. |
| La migración se aplica por error a la rama principal de Neon. | Comprobar `DIRECT_URL` antes de `migrate deploy` y probar en una rama de desarrollo, como manda `CLAUDE.md`. |
| Hay filas en `users` con email repetido y el índice único falla. | La base tiene 0 filas hoy; si no, buscar repetidos con `lower(email)` antes de migrar. |
| El usuario de la base y el de `data/users.ts` se desincronizan y el login deja entrar a alguien desactivado en la base. | Se acepta hasta el spec de autenticación; `CLAUDE.md` lo documenta. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer y `Suspense` con respaldo; compilar sin `DATABASE_URL` al cerrar el paso 7. |
| `generateMetadata` de `/users/[id]` lee la base y bloquea la página. | Seguir la guía de metadatos con Cache Components de `node_modules/next/dist/docs/`. |
| Un UUID mal formado hace fallar a Prisma con un error de la base. | `getUserById` y las acciones validan el `id` con Zod antes de consultar. |
| La forma de `P2002` cambia con el adapter `PrismaPg` y no se sabe qué campo se repite. | Si la restricción no se identifica, consultar cuál de los dos valores existe y devolver ese error. |
| Los errores del servidor exponen la URL de conexión o datos del formulario. | Mensajes fijos al cliente y registro del error sin valores. |
| scrypt bloquea el servidor con muchas altas seguidas. | Usar la versión asíncrona de `scrypt` y el límite de 128 caracteres. |

## Qué **no** está en este spec

- Autenticación real, login contra la base y comprobación de sesión en las acciones.
- Backend de roles y permisos.
- Sesiones, actividad y último acceso escritos por la app.
- Envío real de correos y 2FA real.
- Backend de clientes, tickets, proyectos y servicios.
- Retirar `data/users.ts`.
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
