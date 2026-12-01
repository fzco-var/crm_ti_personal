# SPEC 16 — Backend de clientes

> **Estado:** Implementado
> **Depende de:** SPEC 01, SPEC 03, SPEC 12, SPEC 13
> **Fecha:** 2026-11-30
> **Objetivo:** Que `/clients`, `/clients/new` y `/clients/[id]` lean y guarden los contactos, su archivado y su historial en Neon mediante Prisma y Server Actions validadas con Zod.

## Por qué existe este spec

Las tres pantallas de clientes del SPEC 03 leen `data/clients.ts`.
Hoy un contacto creado, editado, archivado o eliminado no sobrevive a una recarga.

El modelo `client` ya tiene casi todas las columnas del formulario (las migraciones `2_client_contact_fields` y `3_client_optional_fields`), pero no cubre todo:

- El rol del contacto es `client.id_rol`, que apunta a `rol`, la tabla de roles de **usuario** del CRM. Decisor, Contacto técnico, Facturación y Usuario final son otro concepto.
- No existen el archivado, la fecha de creación ("cliente desde") ni el historial.
- `email` (50) y `notes` (255) son más cortos de lo que admite el formulario, que hoy no limita nada.

Tickets, proyectos, servicios y el dashboard eligen y muestran clientes de `data/clients.ts` por UUID.
Este spec no los toca: el seed inserta los 8 clientes con los mismos UUID, y un contacto creado en la base no aparece en sus selectores hasta sus propios specs.

Las Server Actions de este spec tampoco comprueban la sesión.
Valen las mismas restricciones del SPEC 12: solo local y preview, hasta el spec de autenticación.

Este spec extiende a `features/clients` la excepción del SPEC 12 de importar `lib/db` y usar `"use server"`.

## Alcance

**Incluye:**

- Migración `9_client_backend`: `contact_role` en lugar de `id_rol`, `email` y `notes` ampliados, `created_at`, `archived_at` y la tabla `client_activity`.
- `deleteRole` deja de tocar `client`.
- `prisma/seed.ts` restablece los 8 clientes de `data/clients.ts` con sus fechas y su historial.
- Esquemas Zod 4 compartidos por el cliente y el servidor, en `features/clients/schemas.ts`.
- Lecturas en `features/clients/queries.ts` y escrituras en `features/clients/actions.ts`.
- `/clients`, `/clients/new` y `/clients/[id]` leen la base en cada petición, dentro de `Suspense`.
- Alta ("Guardar cliente" y "Guardar y crear otro"), edición, archivado, restauración y eliminación guardados en la base.
- Historial escrito por las acciones y mostrado en el panel "Historial".
- Chip "Archivados" en el listado.
- Límites de largo en los campos, con `maxLength` y mensaje "Máximo N caracteres.".
- Cambio del tipo `Client` a fechas ISO, y tipo `SampleClient` para `data/clients.ts`.
- Utilidades de `features/clients/utils.ts` que reciben la lista de clientes en vez de leer `data/clients.ts`.

**Fuera de alcance:**

- Conectar a la base los clientes de tickets, proyectos, servicios y dashboard: siguen leyendo `data/clients.ts`.
- Tickets por cliente desde la base: el panel "Tickets" y el texto de confirmación de la eliminación siguen usando `data/tickets.ts`.
- Entradas de historial de tickets ("Se cerró el ticket…"): solo las siembra el seed.
- Guardar el autor de cada entrada del historial.
- Correo único o rechazo de correos repetidos en el servidor.
- "Deshacer" tras eliminar.
- Descarga real del CSV, menú "⋯" y paginación.
- Tabla de empresas: las empresas se siguen derivando de los contactos.
- Autenticación real y comprobación de sesión en las Server Actions.
- Retirar `data/clients.ts`.
- Desplegar en producción pública.

## Modelo de datos

### Migración `9_client_backend`

Modelos tras la migración (los campos sin comentario no cambian):

```prisma
model client {
  id_client       String            @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  first_name      String            @db.VarChar(20)
  last_name       String            @db.VarChar(25)
  company         String            @db.VarChar(40)
  number          String?           @db.VarChar(20)  // solo dígitos
  prefix_number   String?           @db.VarChar(5)
  email           String            @db.VarChar(255) // antes 50; sin @unique
  address         String?           @db.VarChar(255)
  office          String?           @db.VarChar(20)
  city            String?           @db.VarChar(50)
  region          String?           @db.VarChar(50)
  contact_role    String            @db.VarChar(20)  // nuevo; sustituye a id_rol
  notes           String?           @db.VarChar(1000) // antes 255
  created_at      DateTime          @default(now()) @db.Timestamp(6) // nuevo
  archived_at     DateTime?         @db.Timestamp(6) // nuevo; NULL es activo
  project         project[]
  services        services[]
  tickets         tickets[]
  client_activity client_activity[] // nuevo
}

// Nuevo: una entrada del panel "Historial" por fila.
model client_activity {
  id_activity String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_client   String   @db.Uuid
  action      String   @db.VarChar(20)  // "created" | "updated" | "archived" | "restored" | "ticket_closed"
  text        String   @db.VarChar(255) // "Cambiaste el teléfono y la dirección"
  created_at  DateTime @default(now()) @db.Timestamp(6)
  client      client   @relation(fields: [id_client], references: [id_client], onDelete: NoAction, onUpdate: NoAction)

  @@index([id_client, created_at])
}
```

- `rol` pierde la relación `client client[]`.
- `contact_role` es `NOT NULL` sin valor por defecto. La migración solo funciona con `client` vacía; el paso 1 lo comprueba antes de aplicarla.
- La base no valida que `contact_role` sea uno de los 4 roles: lo hace Zod antes de escribir.
- `number`, `prefix_number`, `address`, `city` y `region` siguen siendo opcionales en la base aunque el formulario los exige. Las consultas devuelven `NULL` como `""`.
- `office` y `notes` vacíos se guardan como `NULL`.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/9_client_backend/migration.sql`.

### Tipos

`features/clients/types/client.ts`:

```ts
// Cliente de la base, tal como lo recibe el frontend.
export interface Client extends ClientFormValues {
  id: string; // UUID
  role: ClientRole; // client.contact_role
  createdAt: string; // ISO 8601; "cliente desde"
  archivedAt: string | null; // ISO 8601; null es activo
}

export type ClientActivityAction =
  "created" | "updated" | "archived" | "restored" | "ticket_closed";

export interface ClientActivity {
  id: string; // UUID
  action: ClientActivityAction;
  text: string; // sin la fecha
  createdAt: string; // ISO 8601
}

// Cliente de data/clients.ts: el seed y los demás módulos.
export interface SampleClient extends Omit<Client, "archivedAt"> {
  activity: Omit<ClientActivity, "id">[]; // de la más reciente a la más antigua
}
```

- `ClientFormValues` y `ClientRole` no cambian.
- Desaparecen `since` y `history`.
- `data/clients.ts` se tipa con `SampleClient`. Lo importan `prisma/seed.ts` y los módulos de tickets, proyectos y servicios, que solo usan los campos comunes.

### Datos de ejemplo

`data/clients.ts` cambia `since` y `history` por `createdAt` y `activity`. Las fechas son fijas, a las 12:00 UTC:

| Cliente | `createdAt` |
|---|---|
| Andrea Valdés | 2025-03-11 |
| Rodrigo Paredes | 2025-04-02 |
| Javiera Contreras | 2025-06-17 |
| Tomás Riquelme | 2025-06-17 |
| Paula Navarro | 2025-09-08 |
| Ignacio Sepúlveda | 2026-01-20 |
| Catalina Morales | 2026-01-20 |
| Benjamín Araya | 2026-05-04 |

- Andrea lleva 3 entradas: `updated` "Cambiaste el teléfono" (2026-10-18), `ticket_closed` "Se cerró el ticket #T-1037" (2026-10-02) y `created` "Contacto creado por Martín Vidal" (2025-03-11).
- Los otros 7 llevan una entrada `created` "Contacto creado por Martín Vidal" con su `createdAt`.

### Seed

`prisma/seed.ts` añade los clientes después de los usuarios y antes de los ajustes:

- Hace `upsert` completo por UUID de los 8 clientes de `data/clients.ts`, con `archived_at = NULL`.
- A `created_at` le suma su posición en milisegundos, como en los roles, para que el orden por `created_at` sea el de `data/clients.ts`.
- En la misma transacción, borra el historial de cada uno de esos 8 clientes y crea sus entradas de `activity`.
- Los clientes creados desde la app no se tocan.
- Repetirlo restablece los 8 clientes, aunque se hayan editado, archivado o eliminado desde la app.

### Utilidades

`features/clients/utils.ts` deja de importar `data/clients.ts`. Las funciones que lo leían reciben la lista:

| Antes | Después |
|---|---|
| `findClientByEmail(email, excludeId?)` | `findClientByEmail(list, email, excludeId?)` |
| `findClientById(id)` | `findClientById(list, id)` |
| `getCompanies()` | `getCompanies(list)` |
| `findCompany(name)` | `findCompany(list, name)` |
| `suggestCompanies(name)` | `suggestCompanies(list, name)` |
| `getOtherContacts(client)` | `getOtherContacts(list, client)` |

- `getCompanies`, `findCompany`, `suggestCompanies` y `getOtherContacts` ignoran los contactos archivados. `findClientByEmail` los incluye.
- `getChangedGroups(values, original)` devuelve los grupos cambiados (`"nombre"`, `"apellido"`, `"empresa"`, `"teléfono"`, `"correo"`, `"dirección"`, `"rol"`, `"notas"`). Lo usan el aviso de cambios sin guardar de la edición y el servidor.
- `getUpdateText(groups, original, values)` arma el texto del historial (ver "Historial").
- `formatSince(iso)` devuelve "mar 2025", en UTC.

### Esquemas Zod

`features/clients/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla | Columna |
|---|---|---|
| `firstName` | `trim`, 1 a 20 | `first_name` |
| `lastName` | `trim`, 1 a 25 | `last_name` |
| `company` | `trim`, 1 a 40 | `company` |
| `phonePrefix` | uno de `PHONE_PREFIXES` | `prefix_number` |
| `phone` | se quitan los no dígitos; exactamente los dígitos del prefijo | `number` |
| `email` | `trim`, formato de `isValidEmail`, hasta 255 | `email` |
| `street` | `trim`, 1 a 255 | `address` |
| `unit` | `trim`, hasta 20 | `office` |
| `city` | `trim`, 1 a 50 | `city` |
| `region` | uno de `REGIONS` | `region` |
| `role` | uno de los 4 `ClientRole` | `contact_role` |
| `notes` | `trim`, hasta 1000 | `notes` |
| `id` | UUID (`z.uuid()`) | `id_client` |

- Los mensajes de vacío y formato son los del SPEC 03, distintos en el alta y en la edición. El nuevo es "Máximo N caracteres.".
- Los campos de texto llevan `maxLength` con el mismo límite.
- Los objetos usan `z.strictObject`.
- Esquemas: `clientFieldsSchema` (los 12 campos), `createClientSchema` (los campos y `createAnother`, booleano), `updateClientSchema` (`id` y campos) y `clientIdSchema`.
- `getClientFieldErrors` traduce el resultado de `safeParse` a códigos de error que traduce cada formulario.
- El correo repetido no es un error: solo advierte, como en el SPEC 03.

### Acciones

`features/clients/actions.ts` lleva `"use server"` y exporta:

| Acción | Entrada | Efecto |
|---|---|---|
| `createClient` | campos y `createAnother` | En una transacción, inserta el cliente y la entrada `created`. Con `createAnother` falso, redirige a `/clients/<id>?created=1`; con verdadero, devuelve el cliente. |
| `updateClient` | `id` y campos | Compara con lo guardado. Si nada cambió, devuelve el cliente sin escribir. Si no, en una transacción actualiza y escribe la entrada `updated`. Devuelve el cliente y la entrada. |
| `archiveClient` | `id` | Pone `archived_at = now()` y escribe la entrada `archived`. Devuelve el cliente y la entrada. |
| `unarchiveClient` | `id` | Pone `archived_at = NULL` y escribe la entrada `restored`. Devuelve el cliente y la entrada. |
| `deleteClient` | `id` | En una transacción, pone a `NULL` `id_client` en `tickets`, `project` y `services`, borra su `client_activity` y borra el cliente. |

Reglas comunes:

- Toda entrada pasa por `safeParse` antes de consultar la base.
- El resultado es `{ ok: true, client?, entry? }` o `{ ok: false, fieldErrors?, formError? }`.
- El teléfono se guarda solo con dígitos.
- Un `id` que no existe da `formError` "Este contacto ya no existe.".
- `archiveClient` sobre un archivado y `unarchiveClient` sobre un activo devuelven el cliente sin escribir.
- Cualquier otro error de la base da `formError` "No pudimos guardar los cambios. Inténtalo de nuevo.", y el error se registra en el servidor sin los valores del formulario.
- Tras escribir, `revalidatePath("/clients", "layout")`, salvo en `deleteClient`, por el mismo motivo que `deleteUser` en el SPEC 12.

### Historial

| Acción | Texto |
|---|---|
| `created` | "Contacto creado por Martín Vidal" |
| `updated` | "Cambiaste el teléfono", "Cambiaste el teléfono y la dirección", "Cambiaste el nombre, el correo y las notas" |
| `updated` con el rol | "Cambiaste el rol (Decisor → Facturación)", también dentro de una lista |
| `archived` | "Archivaste el contacto" |
| `restored` | "Restauraste el contacto" |
| `ticket_closed` | "Se cerró el ticket #T-1037" (solo el seed) |

- Los grupos llevan artículo: "el nombre", "el apellido", "la empresa", "el teléfono", "el correo", "la dirección", "el rol", "las notas".
- El orden de los grupos es el del aviso de cambios sin guardar.
- El autor no se guarda: sin sesión real siempre sería Martín Vidal.
- El panel muestra todas las entradas, de la más reciente a la más antigua, como `<texto> · <fecha>` con `formatDate` de `features/tickets/utils` ("18 oct 2026").

### Consultas

`features/clients/queries.ts` importa `server-only` y `lib/db`, y exporta:

- `listClients()`: todos, también los archivados, ordenados por `created_at` ascendente y después por `id_client`.
- `getClientById(id)`: `null` si el `id` no es un UUID válido, sin consultar la base, o si no existe. Usa `cache` de React, como `getUserById`.
- `listClientActivity(id)`: las entradas del cliente, de la más reciente a la más antigua.
- Las consultas usan `select` explícito.

### Diferencias con el frontend que siguen abiertas

| Frontend | Base |
|---|---|
| Tickets del panel y de la confirmación de eliminación | Salen de `data/tickets.ts` por `requesterId` |
| Clientes de tickets, proyectos, servicios y dashboard | Salen de `data/clients.ts`; un contacto nuevo no aparece |
| Empresas, con la dirección del primer contacto | No existe tabla de empresas |
| "Contacto creado por Martín Vidal" | No se guarda el autor |

## Comportamiento

### Lectura y carga

- `app/clients/page.tsx` lee `listClients()` dentro de `<Suspense>` tras `await connection()`, con "Cargando clientes…" como respaldo.
- `app/clients/new/page.tsx` lee `listClients()` del mismo modo, para las sugerencias de empresa y la advertencia de correo repetido, con "Cargando clientes…".
- `app/clients/[id]/page.tsx` lee `getClientById(id)`, `listClients()` y `listClientActivity(id)`, con "Cargando cliente…". Deja de tener `generateStaticParams`. Un `id` inexistente o que no es UUID muestra la página de cliente no encontrado.
- `generateMetadata` de `/clients/[id]` sigue el patrón de `/users/[id]`: `await connection()` y `getClientById`.
- `npm run build` termina sin `DATABASE_URL`.

### Listado

- Por defecto muestra solo los activos. "N contactos · M empresas" cuenta solo los activos.
- Tras los chips de rol hay un chip "Archivados" con su número, con `aria-pressed`. Pulsado, el listado muestra solo los archivados, cada uno con la etiqueta "Archivado" junto al nombre.
- Los chips de rol, la búsqueda, el pie "Mostrando X de Y contactos" y el orden trabajan sobre la vista actual: activos o archivados.
- Con el chip pulsado y sin archivados se muestra "Sin contactos archivados.".
- "Aún no tienes clientes" solo aparece sin ningún contacto, activo ni archivado.
- "Exportar CSV", "⋯", "Anterior" y "Siguiente" siguen como en el SPEC 03.

### Alta

- "Guardar cliente" y "Guardar y crear otro" validan en el cliente con el esquema. Si pasa, llaman a `createClient`, y ambos botones quedan `disabled` mientras espera; el pulsado muestra "Guardando…".
- Los errores del servidor se muestran en sus campos como los del cliente. `formError` se muestra en un `Alert` `danger` sobre los campos. Los valores se conservan.
- "Guardar cliente" redirige a `/clients/<id>?created=1`. La edición muestra "<Nombre Apellido> quedó guardado en <empresa>." y lo cierra al cambiar cualquier campo.
- "Guardar y crear otro" se queda en el alta, muestra el aviso del SPEC 03, con "(empresa nueva)" si la empresa no existía, y conserva empresa, dirección y prefijo.
- Tras "Guardar y crear otro", la empresa recién usada aparece en las sugerencias y el correo recién guardado advierte como repetido.

### Edición

- "Guardar cambios" llama a `updateClient` y queda `disabled` con "Guardando…" mientras espera.
- Al guardar, el cliente devuelto pasa a ser la referencia, se muestra "Cambios guardados (N)." y la entrada nueva aparece arriba en "Historial".
- "cliente desde" sale de `formatSince(createdAt)` y aparece en todos los contactos.
- La etiqueta "Archivado" del encabezado sale de `archivedAt`.
- "Archivar" llama a `archiveClient` y "Restaurar" a `unarchiveClient`, con el botón `disabled` mientras espera. Al responder `ok`, se muestran los avisos del SPEC 03 y la entrada nueva. Los cambios sin guardar del formulario se conservan.
- "Eliminar" llama a `deleteClient` tras la confirmación del SPEC 03. Al responder `ok`, se muestran el aviso y el bloqueo del SPEC 03.
- "Otros contactos" no muestra los archivados.
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y la pantalla no cambia.
- Al recargar, la pantalla muestra lo guardado.

### Fallos de la base

- `app/clients/error.tsx` muestra "No pudimos cargar los clientes." con "Reintentar".
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath`, `redirect` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Comprobar con una consulta que `client` está vacía en la rama de ensayo; si no lo está, parar y decidir qué hacer con sus filas. Cambiar `client`, `rol` y crear `client_activity` en `prisma/schema.prisma`, generar `9_client_backend/migration.sql`, aplicarlo con `migrate deploy` y ejecutar `npx prisma generate`. Quitar de `deleteRole` (`features/roles/actions.ts`) la actualización de `client.id_rol`.
2. **Cambiar los tipos y los datos de ejemplo.** `Client`, `ClientActivity` y `SampleClient`; `data/clients.ts` con `createdAt` y `activity`; utilidades que reciben la lista, `formatSince` y `getChangedGroups`. Hasta el paso 5, las páginas convierten `data/clients.ts` a `Client` con `archivedAt: null` y el panel "Historial" lee `activity` de la muestra.
3. **Actualizar el seed.** `upsert` de los 8 clientes y su historial en `prisma/seed.ts`. Ejecutarlo dos veces en la rama de ensayo.
4. **Crear los esquemas.** `features/clients/schemas.ts`, `getClientFieldErrors`, los mensajes de largo y `maxLength` en los campos.
5. **Crear las consultas.** `features/clients/queries.ts`, las tres páginas leyendo de la base con `Suspense`, sin `generateStaticParams`, y `app/clients/error.tsx`. Ya nada de `features/clients` ni de `app/clients` importa `data/clients.ts`.
6. **Crear el alta.** `createClient` y `client-create-form.tsx` llamándola con los dos botones, con estado de espera, errores del servidor y aviso `?created=1` en la edición.
7. **Crear la edición.** `getUpdateText`, `updateClient` y `client-edit-form.tsx` llamándola, con la entrada nueva en "Historial".
8. **Crear el archivado en la edición.** `archiveClient`, `unarchiveClient` y `client-danger-zone.tsx` llamándolas.
9. **Crear el chip "Archivados".** `clients-list.tsx` y `clients-table.tsx`, con la vista de archivados, sus conteos y su vacío.
10. **Crear la eliminación.** `deleteClient`, conectada en `client-danger-zone.tsx`.
11. **Actualizar `CLAUDE.md`.** `/clients` lee Neon; `data/clients.ts` queda para el seed y para tickets, proyectos y servicios. Añadir `9_client_backend`, `client_activity`, `contact_role`, la excepción de `lib/db` y `"use server"` para `features/clients`, y el aviso de que sus acciones no comprueban sesión. Quitar de la descripción de `deleteRole` el paso de `client.id_rol` a `NULL`. Es un archivo local, sin rastrear en git.

`features/clients` puede importar de `lib/db` solo en `queries.ts` y `actions.ts`.
`features/clients` sigue importando de otros dominios solo `features/tickets` (utilidades, `TicketStatusBadge` y `formatDate`).
Los pasos 2, 6 y 7 superan 50 líneas por los cambios en los formularios; se aceptan porque dividirlos dejaría pantallas a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `9_client_backend` está aplicada en la rama de ensayo de Neon.
- [x] Solo los `queries.ts` y `actions.ts` de `features/users`, `features/roles`, `features/settings` y `features/clients`, y `prisma/seed.ts`, importan `lib/db` o `@prisma/client`. Solo los cuatro `actions.ts` contienen `"use server"`.
- [x] Ningún archivo de `features/clients` ni de `app/clients` importa `data/clients.ts`.
- [x] `client` ya no tiene `id_rol` y `features/roles/actions.ts` no menciona `client`.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Tras `npx prisma db seed`, `client` tiene 8 filas y `client_activity` 10 (3 + 7). Ejecutarlo otra vez deja las mismas filas.
- [x] `/clients` muestra 8 filas, ordenadas por apellido, "8 contactos · 5 empresas" y el chip "Archivados" con 0.
- [x] Antes de cargar, `/clients` muestra "Cargando clientes…", sin errores de hidratación en consola.
- [x] La edición de Andrea Valdés muestra "cliente desde mar 2025" y, en "Historial", "Cambiaste el teléfono · 18 oct 2026" primero y "Contacto creado por Martín Vidal · 11 mar 2025" al final.
- [x] La edición de Paula Navarro muestra "cliente desde sep 2025".
- [x] "Guardar cliente" con un alta completa de "Lucía Fernández" en "Andes Logística SpA" redirige a `/clients/<uuid>?created=1` con "Lucía Fernández quedó guardado en Andes Logística SpA.". Al recargar `/clients`, aparece y el resumen dice "9 contactos · 5 empresas".
- [x] "Guardar y crear otro" con un alta completa en la empresa "Nueva Empresa SpA" muestra "(empresa nueva)", conserva empresa, dirección y prefijo, y escribir "Nueva" en la empresa ya la sugiere.
- [x] Un correo de 256 caracteres o unas notas de 1001 muestran "Máximo 255 caracteres." o "Máximo 1000 caracteres." y no llaman al servidor.
- [x] Enviar a `createClient` desde DevTools un rol "Gerente" devuelve un error de campo y la base no cambia.
- [x] El correo `andrea.valdes@example.com` advierte del duplicado en el alta y deja guardar.
- [x] En Rodrigo Paredes, cambiar el teléfono y la región y guardar muestra "Cambios guardados (2)." y la entrada "Cambiaste el teléfono y la dirección · <hoy>". Al recargar, se conservan.
- [x] Cambiar el rol de Rodrigo a Facturación y guardar añade "Cambiaste el rol (Contacto técnico → Facturación)".
- [x] Archivar a Paula Navarro muestra "Contacto archivado.", la etiqueta "Archivado" y "Archivaste el contacto". En `/clients` no aparece, el resumen dice "7 contactos · 4 empresas" y el chip "Archivados" muestra 1.
- [x] Con el chip "Archivados" pulsado, el listado muestra solo a Paula con la etiqueta "Archivado"; sin archivados muestra "Sin contactos archivados.".
- [x] Con Paula archivada, escribir "Ferretería" en el alta no sugiere "Ferretería El Roble", y `paula.navarro@example.com` sigue advirtiendo como repetido.
- [x] Archivar a Ignacio Sepúlveda quita a Ignacio de "Otros contactos en Pacífico Abogados" en la edición de Catalina Morales.
- [x] Restaurar a Paula muestra "Contacto restaurado.", añade "Restauraste el contacto" y la devuelve al listado.
- [x] Eliminar a Lucía Fernández muestra el aviso y el bloqueo del SPEC 03; al recargar `/clients` no está y `client_activity` no tiene filas suyas.
- [x] `/clients/not-found` y `/clients/00000000-0000-0000-0000-000000000000` muestran la página de cliente no encontrado.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/clients` muestra "No pudimos cargar los clientes." con "Reintentar", sin la URL.
- [x] Con la base caída tras cargar la edición, "Guardar cambios" muestra "No pudimos guardar los cambios. Inténtalo de nuevo." y conserva lo escrito.
- [x] `/tickets/new?client=<uuid de Andrea>`, `/projects` y `/services` siguen mostrando los clientes de `data/clients.ts`.
- [x] `/roles` sigue funcionando y eliminar un rol sin usuarios funciona sin tocar `client`.
- [x] Con Playwright, `/clients`, `/clients/new` y `/clients/[id]` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.

## Decisiones

- **Sí:** `contact_role` como texto validado por Zod y eliminar `client.id_rol`. Los 4 roles de contacto son fijos y no son roles de usuario; lo eligió el usuario.
- **No:** tabla `client_role`. Más garantías en la base, pero los roles siguen fijos en el código.
- **No:** sembrar los roles de contacto en `rol`. Aparecerían en `/roles` y en el selector de `/users`.
- **Sí:** `archived_at` y chip "Archivados" en el listado. Un archivado se puede encontrar y restaurar sin URL; lo eligió el usuario.
- **No:** archivados ocultos sin acceso, o visibles en el listado normal. Lo primero los pierde; lo segundo contradice la zona de peligro.
- **Sí:** los archivados no cuentan en el resumen, las sugerencias de empresa ni "Otros contactos", pero sí en el correo repetido. Un correo repetido con un archivado sigue siendo útil de advertir; lo eligió el usuario.
- **Sí:** tabla `client_activity` escrita por las acciones. Conserva el panel "Historial" con datos reales; lo eligió el usuario.
- **Sí:** guardar el texto ya armado y una `action`. Las entradas del seed ("Se cerró el ticket…") no se pueden reconstruir desde los campos.
- **Sí:** textos en segunda persona, sin autor guardado. Mantiene la redacción de la plantilla; sin sesión real el autor siempre sería Martín Vidal; lo eligió el usuario.
- **Sí:** el servidor calcula los cambios contra lo guardado. El cliente no puede escribir un historial que no corresponde.
- **Sí:** ampliar `email` a 255 y `notes` a 1000, y dejar nombre, apellido y empresa. Un correo largo es habitual; lo eligió el usuario.
- **Sí:** "Guardar cliente" redirige a la edición con `?created=1` y "Guardar y crear otro" se queda. Evita un duplicado por doble envío y conserva la carga en serie; lo eligió el usuario.
- **Sí:** `deleteClient` pone a `NULL` las referencias y borra el historial en una transacción. Mismo patrón que `deleteUser` y `deleteRole`; lo eligió el usuario.
- **No:** bloquear la eliminación por referencias o borrado lógico. Hoy no hay referencias en la base, y el borrado lógico cambia el significado de "Se borra para siempre".
- **No:** "Deshacer" tras eliminar. El SPEC 03 no lo tiene.
- **Sí:** fechas fijas en `data/clients.ts` y el historial de Andrea en el seed. La plantilla usa fechas absolutas; lo eligió el usuario.
- **No:** desfases en días. Las entradas "18 oct 2026" de la plantilla dejarían de coincidir.
- **Sí:** el correo repetido solo advierte, sin índice único. Dos contactos pueden compartir un correo genérico; lo eligió el usuario.
- **Sí:** tickets, proyectos, servicios y dashboard siguen con `data/clients.ts`. Conectarlos toca 4 dominios más; lo eligió el usuario.
- **No:** CSV real, menú "⋯" ni paginación. Con 8 contactos no hace falta; lo eligió el usuario.
- **Sí:** lectura dinámica con `Suspense` y `connection()`, sin `"use cache"`. Mismo motivo que el SPEC 12: la build no necesita la base.
- **Sí:** solo local y preview, sin comprobar sesión. Mismo criterio que el SPEC 12.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Las Server Actions aceptan llamadas de cualquiera, incluido `deleteClient` con cualquier UUID. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. |
| `client` tiene filas en alguna rama y `contact_role NOT NULL` falla, o `id_rol` se pierde. | El paso 1 cuenta las filas antes de migrar, en ensayo y antes del `migrate deploy` en la principal. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| Un contacto creado en la base no aparece en tickets, proyectos ni servicios. | Está documentado en "Diferencias" y en `CLAUDE.md`; se resuelve en los specs de backend de esos módulos. |
| `formatDate` y `formatSince` usan UTC y una entrada escrita de noche en Chile muestra el día siguiente. | Se acepta: los datos de ejemplo van a las 12:00 UTC. Se corrige cuando Regional se aplique a las fechas. |
| Tras "Guardar y crear otro", la lista del alta no se refresca y no sugiere la empresa nueva. | `revalidatePath` en la acción refresca la ruta; comprobarlo con el criterio correspondiente al cerrar el paso 6. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer; compilar sin `DATABASE_URL` al cerrar el paso 5. |
| Repetir el seed borra los cambios hechos desde la app a los 8 clientes de ejemplo y a su historial. | Es el comportamiento buscado para tener un estado conocido; lo dice este spec y `CLAUDE.md`. |

## Qué **no** está en este spec

- Clientes de la base en tickets, proyectos, servicios y dashboard.
- Tickets por cliente desde la base.
- Historial de tickets fuera del seed y autor de cada entrada.
- Correo único.
- "Deshacer" tras eliminar.
- Descarga de CSV, menú "⋯" y paginación.
- Tabla de empresas.
- Autenticación real y comprobación de sesión en las acciones.
- Retirar `data/clients.ts`.
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
