# SPEC 23 — El usuario de la sesión y el panel de sesiones

> **Estado:** Implementado
> **Depende de:** SPEC 12, SPEC 13, SPEC 16, SPEC 17, SPEC 18, SPEC 21, SPEC 22
> **Fecha:** 2026-12-05
> **Objetivo:** Que el CRM use el usuario de la sesión en lugar de `CURRENT_USER_ID` (cuenta propia, autores y solicitante "Yo" de tickets) y que `/users/[id]` muestre y cierre las sesiones reales de cada usuario.

## Por qué existe este spec

El SPEC 21 dejó una sesión que protege pero no identifica.
`CURRENT_USER_ID` (`features/users/constants.ts`) es el UUID fijo de Martín Vidal, y el CRM lo trata como "tú" aunque entre otro usuario:

- Las entradas de tickets se guardan con autor Martín Vidal.
- La protección de la cuenta propia (rol, desactivar, eliminar) protege a Martín Vidal, no a quien tiene la sesión.
- "Tú" en `/users` y el avatar oscuro en `/roles` marcan a Martín Vidal.
- Los historiales de clientes y proyectos dicen "creado por Martín Vidal".
- "Yo" como solicitante de un ticket (`reported_by_me`) no guarda qué usuario lo reportó.

Además, `deleteUser` pone en `NULL` el `id_user` de las entradas de `ticket_activity`, que pasan a mostrarse como "Contacto eliminado".

La tarjeta del menú y el saludo del dashboard ya usan el usuario de la sesión (`AccountCard` y `getSessionUser()`); este spec no los cambia.

La sección "Sesiones abiertas" de `/users/[id]` muestra siempre `0` y "Cerrar todas las sesiones" está `disabled`, aunque la tabla `session` ya guarda IP, user agent y última actividad.

## Alcance

**Incluye:**

- Quitar `CURRENT_USER_ID` de `features/` y `app/`; el seed usa el UUID de Martín Vidal desde `data/users.ts`.
- Cuenta propia en `/users` y `/users/[id]` (rol, desactivar, eliminar, "Tú") según el usuario de la sesión, en el navegador y en las acciones.
- "Restablecer 2FA" deshabilitado en la cuenta propia, en el navegador y en `resetTwoFactor`.
- Avatar oscuro de `/roles` y `/roles/[id]` según el usuario de la sesión.
- Autor de las entradas de tickets: el usuario de la sesión.
- `isOwn` de las entradas de tickets: solo las del usuario de la sesión.
- "Contacto creado por …" y "Proyecto creado por …" con el nombre del usuario de la sesión al crear.
- Migración `15_session_user`: `tickets.id_user_requester` reemplaza a `reported_by_me`, `tickets.requester_name` y `ticket_activity.author_name`.
- Solicitante usuario: "Yo" para quien lo reportó y su nombre para los demás; "<Nombre> (eliminado)" tras eliminar al usuario.
- `deleteUser` guarda el nombre en los tickets que reportó y en las entradas que escribió antes de desvincularlos.
- Panel de sesiones de `/users/[id]`: lista de sesiones vigentes con dispositivo, IP y última actividad, "Cerrar" por sesión y "Cerrar todas las sesiones".
- Actualizar `CLAUDE.md` y las menciones a "SPEC 23" de los SPEC 21 y 22.

**Fuera de alcance:**

- Pantalla "Mi cuenta" (activar, desactivar o regenerar la propia 2FA y los códigos de respaldo): SPEC 24.
- Permisos por rol: cualquier usuario activo con sesión sigue pudiendo hacerlo todo.
- Guardar el autor en `client_activity`, `project_activity` o `service_activity`: los textos ya guardados no cambian.
- Guardar el nombre de un contacto eliminado en tickets o entradas: sigue "Sin solicitante" y "Contacto eliminado".
- "Actividad reciente" de `/users/[id]`: sigue "Sin actividad registrada.".
- Cerrar sesiones al cambiar la contraseña o el rol.
- `updatedAt` de roles con autor.
- Paquetes para leer el user agent (`ua-parser-js`).
- Despliegue en producción.

## Modelo de datos

### Migración `15_session_user`

```prisma
model tickets {
  // … campos actuales, sin reported_by_me …
  id_client         String?  @db.Uuid // solicitante contacto
  id_user_requester String?  @db.Uuid // solicitante usuario del CRM; nunca junto a id_client
  requester_name    String?  @db.VarChar(61) // nombre del usuario solicitante eliminado; "" si no se conoce
  assignee_id       String?  @db.Uuid
  users             users?   @relation("ticket_assignee", fields: [assignee_id], references: [id_user], onDelete: NoAction, onUpdate: NoAction)
  requester_user    users?   @relation("ticket_requester", fields: [id_user_requester], references: [id_user], onDelete: NoAction, onUpdate: NoAction)

  @@index([id_user_requester])
}

model ticket_activity {
  // … campos actuales …
  author_name String? @db.VarChar(61) // nombre del usuario autor eliminado; NULL si no aplica
}

model users {
  // … campos actuales …
  tickets           tickets[] @relation("ticket_assignee")
  requested_tickets tickets[] @relation("ticket_requester")
}
```

- Las dos relaciones de `tickets` con `users` necesitan nombre. El campo `users` (asignado) conserva su nombre para no cambiar las consultas actuales.
- 61 caracteres: nombre (30), espacio y apellido (30).
- La migración, en este orden:
  1. Añade `id_user_requester`, `requester_name` y `author_name`, el índice y la clave foránea.
  2. Un `UPDATE` escrito a mano copia en `id_user_requester` el `id_user` de la entrada `opened` más antigua de cada ticket con `reported_by_me = true`.
  3. Otro `UPDATE` escrito a mano pone `requester_name = ''` en los tickets con `reported_by_me = true` que quedaron sin usuario.
  4. Borra `reported_by_me`.
  5. Añade a mano `CHECK ("id_client" IS NULL OR "id_user_requester" IS NULL)` con el nombre `tickets_requester_check`.
- Prisma no modela el `CHECK`: un `migrate diff` posterior no lo ve ni lo borra.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/15_session_user/migration.sql` y se completa a mano con los pasos 2, 3 y 5.

Estados del solicitante de un ticket:

| `id_client` | `id_user_requester` | `requester_name` | Se muestra |
|---|---|---|---|
| UUID | `NULL` | `NULL` | Nombre del contacto |
| `NULL` | Usuario de la sesión | `NULL` | "Yo" |
| `NULL` | Otro usuario | `NULL` | Nombre del usuario |
| `NULL` | `NULL` | "Martín Vidal" | "Martín Vidal (eliminado)" |
| `NULL` | `NULL` | `""` | "Usuario eliminado" |
| `NULL` | `NULL` | `NULL` | "Sin solicitante" |

Autor de una entrada de `ticket_activity`:

| `id_user` | `id_client` | `author_name` | Se muestra |
|---|---|---|---|
| Usuario | — | — | Su nombre; `isOwn` si es el usuario de la sesión |
| `NULL` | Contacto | — | Nombre del contacto |
| `NULL` | `NULL` | "Martín Vidal" | "Martín Vidal (eliminado)", con sus iniciales |
| `NULL` | `NULL` | `NULL` | "Contacto eliminado" con "?" (como hoy) |

### Tipos

```ts
// features/tickets/types/ticket.ts
export interface Ticket {
  // … campos actuales …
  requesterId: string | null;        // contacto; null si no hay contacto
  reportedByMe: boolean;             // id_user_requester = usuario de la sesión; se calcula al leer
  requesterUser: {                   // null si el solicitante no es un usuario del CRM
    id: string | null;               // null si el usuario se eliminó
    name: string;                    // nombre completo; "" si se eliminó sin nombre conocido
  } | null;
}

// features/users/types/user.ts
export interface UserSession {
  id: string;           // id_session
  device: string;       // "Chrome en Windows", "Dispositivo desconocido"
  ip: string;           // "" si no se conoce
  createdAt: string;    // ISO 8601
  lastSeenAt: string;   // ISO 8601
  isCurrent: boolean;   // la sesión de esta petición
}
```

- `TicketFormValues.requesterId` sigue siendo `string | null`: `null` es "Yo" (el usuario de la sesión), `""` sin solicitante y un UUID un contacto.
- Valor nuevo `SAVED_USER_REQUESTER = "saved-user"` (`features/tickets/constants.ts`): conserva el usuario solicitante guardado, vigente o eliminado. Solo es válido en la edición de un ticket cuyo solicitante es un usuario distinto del de la sesión.
- `ROLE_USER`, `RoleUser` y el resto de tipos de roles no cambian.

### Constantes y utilidades

- `features/users/constants.ts` pierde `CURRENT_USER_ID`.
- `data/users.ts` exporta `SEED_OWNER_USER_ID` (el UUID de Martín Vidal), que solo importa `prisma/seed.ts`.
- `features/clients/constants.ts` y `features/projects/constants.ts` cambian `CREATED_ACTIVITY_TEXT` por `getCreatedActivityText(name)` ("Contacto creado por Ana Pérez", "Proyecto creado por Ana Pérez").
- `getDeviceLabel(userAgent)` en `features/users/utils.ts`: reconoce Edge, Opera, Chrome, Firefox y Safari (en ese orden, porque Edge y Opera incluyen "Chrome") y Windows, macOS, iOS, Android y Linux. Da "Chrome en Windows", solo el navegador o solo el sistema si falta el otro, y "Dispositivo desconocido" si no reconoce ninguno o el user agent es nulo.
- `getSessionUserId()` en `features/auth/session.ts`: `(await requireSession()).userId`, para las páginas que pasan el usuario de la sesión a sus componentes.

## Comportamiento

### Cuenta propia (usuarios y roles)

- `app/users/page.tsx`, `app/users/[id]/page.tsx`, `app/roles/page.tsx` y `app/roles/[id]/page.tsx` leen `getSessionUserId()` y pasan `sessionUserId` a `UsersList`, `UserEditForm`, `RolesList` y `RoleEditForm`.
- `users-table.tsx`, `user-edit-form.tsx`, `role-row.tsx` y `role-users.tsx` comparan con `sessionUserId` en lugar de `CURRENT_USER_ID`.
- `setUserActive`, `deleteUser` y `updateUser` comparan con `session.userId` (el valor que devuelve `requireActionSession()`). Los textos de error no cambian.
- `resetTwoFactor` sobre la cuenta propia responde "No puedes restablecer tu propia 2FA." sin escribir.
- En `/users/[id]` de la cuenta propia, "Restablecer 2FA" está `disabled` y debajo se lee "Para restablecer tu 2FA, pídeselo a otro administrador.".

### Tickets

- `createTicket`, `updateTicket`, `updateTicketStatus` y `addTicketNote` escriben `id_user = session.userId` en sus entradas.
- `listTicketActivity` calcula `isOwn = id_user === session.userId`. Las entradas de otros usuarios del CRM se pintan con el avatar claro, como las de un contacto.
- `toTicket` calcula `reportedByMe` y `requesterUser` con el usuario de la sesión. Las consultas incluyen `requester_user` (nombre y apellido).
- `getRequesterName(clients, ticket)`: "Yo" si `reportedByMe`; si no, con `requesterUser`, su nombre, "<Nombre> (eliminado)" o "Usuario eliminado"; si no, el contacto o "Sin solicitante".
- El alta: "Yo" (`requesterId: null`) guarda `id_user_requester = session.userId` e `id_client = NULL`.
- La edición: `toTicketFormValues` da `null` si `reportedByMe`, `SAVED_USER_REQUESTER` si `requesterUser` es de otro, y si no el contacto o `""`.
- Con `SAVED_USER_REQUESTER`, el selector de solicitante añade la opción "<Nombre> (usuario)" o "<Nombre> (eliminado)". Elegirla no cambia nada; elegir "Yo" pasa el ticket al usuario de la sesión, con la entrada "editó solicitante".
- El servidor rechaza `SAVED_USER_REQUESTER` con `invalid` en el alta o si el ticket guardado no tiene usuario solicitante.
- Al cerrar, `client_activity` solo se escribe si el solicitante es un contacto, como hoy.

### Clientes y proyectos

- `createClient` y `createProject` leen `getSessionUser()` y escriben `getCreatedActivityText(<nombre completo>)`. Las entradas ya guardadas no cambian.
- Si `getSessionUser()` devuelve `null` dentro de la acción (el usuario se eliminó entre la comprobación y la escritura), la acción responde con el error genérico y no escribe.

### `deleteUser` (cambia)

En la transacción, antes de borrar el usuario y además de lo que ya hace:

1. `tickets`: `requester_name = <nombre completo>` e `id_user_requester = NULL` donde `id_user_requester` es el usuario.
2. `ticket_activity`: `author_name = <nombre completo>` e `id_user = NULL` donde `id_user` es el usuario. Sustituye al `updateMany` actual.

### Panel de sesiones de `/users/[id]`

`listUserSessions(userId)` en `features/users/queries.ts`:

- Empieza con `await requireSession()`; con un `userId` que no es UUID devuelve `[]` sin consultar.
- Devuelve las sesiones vigentes: `expires_at` posterior a ahora y `last_seen_at` dentro del plazo de inactividad de `getSecurityPolicy()`.
- Ordena por `last_seen_at`, de la más reciente a la más antigua.
- `isCurrent` compara `id_session` con `session.sessionId`.
- No selecciona `token_hash`.

`app/users/[id]/page.tsx` la lee junto al usuario y pasa `sessions` a `UserEditForm`, que la pasa a `UserSecurity`.

`UserSecurity`:

- "Sesiones abiertas" muestra el total.
- Sin sesiones: "No hay sesiones abiertas." y "Cerrar todas las sesiones" `disabled`.
- Cada sesión es una fila con el dispositivo, la IP (sin IP, "IP desconocida") y "Activa hace N min" (con `useNow`; "Activa ahora" con menos de un minuto). La propia lleva la etiqueta "Esta sesión" y no tiene botón; las demás tienen "Cerrar".
- En la cuenta propia el botón general dice "Cerrar las otras sesiones" y está `disabled` si solo queda la propia; en otra cuenta dice "Cerrar todas las sesiones".
- Los botones son inmediatos, como "Restablecer 2FA": no pasan por "Guardar" ni piden confirmación.

Acciones nuevas en `features/users/actions.ts`, con `await requireActionSession()` antes de `safeParse`:

| Acción | Qué hace | Aviso |
|---|---|---|
| `revokeUserSession(userId, sessionId)` | Borra la sesión si es de ese usuario. Rechaza la sesión propia. | "Sesión cerrada." |
| `revokeUserSessions(userId)` | Borra todas las sesiones del usuario; en la cuenta propia, todas menos la actual. | "Cerramos N sesiones." ("Cerramos 1 sesión.") |

- Devuelven `{ ok, sessions?, formError? }`. `sessions` es la lista nueva, para pintarla sin recargar.
- Una sesión que ya no existe no es un error: se devuelve la lista actual.
- La sesión propia en `revokeUserSession` responde "No puedes cerrar la sesión que estás usando." sin escribir.
- Registran `[users] <acción> falló: Prisma <código>`, sin valores, y llaman a `revalidatePath("/users", "layout")`.
- La sesión cerrada se rechaza en la siguiente petición de ese navegador (proxy o `requireSession`), sin cambios en el proxy.

### Seed

- Importa `SEED_OWNER_USER_ID` de `data/users.ts` en lugar de `CURRENT_USER_ID`.
- `upsert` de tickets: sin `reported_by_me`; `id_user_requester = NULL` y `requester_name = NULL`.
- `ticket_activity`: `author_name = NULL`.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions y `revalidatePath`.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Columnas, relaciones con nombre, `15_session_user/migration.sql` con los `UPDATE` y el `CHECK` a mano, `migrate deploy` en ensayo y `npx prisma generate`. El seed y `toTicket` dejan de usar `reported_by_me` (solicitante usuario y `reportedByMe` aún con `CURRENT_USER_ID`).
2. **Añadir `getSessionUserId()` y quitar `CURRENT_USER_ID` de usuarios y roles.** Páginas, componentes y acciones de `/users` y `/roles` usan el usuario de la sesión; `resetTwoFactor` rechaza la cuenta propia.
3. **Autores y solicitante en tickets.** `id_user` de las entradas, `isOwn`, `reportedByMe`, `requesterUser`, `getRequesterName`, `SAVED_USER_REQUESTER` en el esquema, el selector y las acciones.
4. **`deleteUser` guarda los nombres.** `requester_name` y `author_name` en su transacción; `toTicketActivity` muestra "<Nombre> (eliminado)".
5. **"Creado por" en clientes y proyectos.** `getCreatedActivityText` con `getSessionUser()`. Quitar `CURRENT_USER_ID` de `features/users/constants.ts` y pasar el seed a `SEED_OWNER_USER_ID`.
6. **Panel de sesiones.** `getDeviceLabel`, `UserSession`, `listUserSessions`, `revokeUserSession`, `revokeUserSessions` y la sección de `UserSecurity`.
7. **Actualizar `CLAUDE.md` y los SPEC 21 y 22.** Usuario de la sesión, `15_session_user`, panel de sesiones, y quitar "hasta el SPEC 23" donde ya no aplica.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `15_session_user` está aplicada en la rama de ensayo de Neon.
- [x] Ningún archivo de `features/` ni `app/` contiene `CURRENT_USER_ID`.
- [x] Tras la migración, cada ticket que tenía `reported_by_me = true` tiene `id_user_requester` igual al `id_user` de su entrada `opened`, o `requester_name = ''` si no la tenía.
- [x] Insertar con SQL un ticket con `id_client` e `id_user_requester` a la vez falla por `tickets_requester_check`.
- [x] Entrando como otro usuario que no es Martín Vidal (por ejemplo `ana…@example.com`): `/users` muestra "Tú" en su fila y no en la de Martín, y en su `/users/[id]` el rol, "Desactivar", "Eliminar" y "Restablecer 2FA" están `disabled`.
- [x] Con esa misma cuenta, `/users/[id]` de Martín Vidal permite cambiar su rol, desactivarlo y restablecer su 2FA.
- [x] Llamar a `resetTwoFactor`, `setUserActive(<propio>, false)` y `deleteUser(<propio>)` desde DevTools con la cuenta propia responde con error y no escribe.
- [x] En `/roles` y `/roles/[id]`, el avatar oscuro es el del usuario de la sesión.
- [x] Una nota añadida por ese usuario en un ticket muestra su nombre y el avatar oscuro; para Martín Vidal, la misma entrada muestra el avatar claro.
- [x] Un ticket creado con solicitante "Yo" se ve como "Yo" para quien lo creó y con su nombre para los demás usuarios.
- [x] Editar ese ticket desde otra cuenta muestra "<Nombre> (usuario)" en el selector; guardar sin tocarlo no escribe entradas, y elegir "Yo" lo pasa al usuario de la sesión con "editó solicitante".
- [x] Al eliminar un usuario que reportó tickets y escribió notas, sus tickets muestran "<Nombre> (eliminado)" como solicitante y sus entradas "<Nombre> (eliminado)" con sus iniciales.
- [x] Un cliente y un proyecto creados por ese usuario muestran "Contacto creado por <su nombre>" y "Proyecto creado por <su nombre>"; los ya existentes no cambian.
- [x] Con dos navegadores abiertos con la misma cuenta, `/users/[id]` lista dos sesiones con dispositivo, IP y "Activa hace…", y marca una como "Esta sesión" sin botón.
- [x] "Cerrar" sobre la otra sesión la quita de la lista con "Sesión cerrada.", y el otro navegador va a `/login` en su siguiente navegación.
- [x] En la cuenta propia, "Cerrar las otras sesiones" cierra todas menos la actual, que sigue navegando.
- [x] En otra cuenta, "Cerrar todas las sesiones" borra todas sus filas de `session` con "Cerramos N sesiones.".
- [x] `revokeUserSession` con la sesión propia, desde DevTools, responde "No puedes cerrar la sesión que estás usando." y no la borra.
- [x] Una sesión vencida o inactiva más allá del plazo de `/settings` no aparece en la lista.
- [x] `getDeviceLabel` da "Edge en Windows" para un user agent de Edge (no "Chrome") y "Dispositivo desconocido" para `null`.
- [x] `npx prisma db seed` termina sin errores y los 11 tickets de ejemplo se ven igual que antes.
- [x] Con Playwright, `/users/[id]` con varias sesiones no tiene errores en consola ni desborda en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** la pantalla "Mi cuenta" va en el SPEC 24. Este spec ya toca usuarios, roles, tickets, clientes, proyectos y auth; lo eligió el usuario.
- **Sí:** las páginas pasan `sessionUserId` a los componentes. Los componentes cliente no pueden leer la sesión, y el valor sale de la misma `getSession()` en caché.
- **Sí:** las acciones comparan con el `userId` de `requireActionSession()`, nunca con un valor del navegador.
- **Sí:** `CURRENT_USER_ID` desaparece de `features/` y el seed usa `SEED_OWNER_USER_ID` de `data/users.ts`. Lo eligió el usuario.
- **Sí:** "Restablecer 2FA" deshabilitado en la cuenta propia. Hasta que exista "Mi cuenta", lo hace otro administrador; lo eligió el usuario.
- **Sí:** en la cuenta propia, "Cerrar las otras sesiones" conserva la actual. Lo eligió el usuario.
- **Sí:** lista de sesiones con "Cerrar" por sesión, sin confirmación, como "Restablecer 2FA". Lo eligió el usuario.
- **Sí:** solo se listan las sesiones vigentes (no vencidas ni inactivas). Las demás ya no sirven para entrar y se borran en la siguiente validación.
- **Sí:** `getDeviceLabel` propio. Pocas reglas bastan para una etiqueta orientativa; lo eligió el usuario.
- **No:** `ua-parser-js`. Una dependencia más para una etiqueta.
- **Sí:** `isOwn` solo para las entradas del usuario de la sesión. Lo eligió el usuario.
- **Sí:** "Contacto creado por …" y "Proyecto creado por …" con el nombre al crear, sin migración. Lo eligió el usuario.
- **No:** guardar `id_user` en `client_activity` y `project_activity`. Agranda el spec; el texto con el nombre basta por ahora.
- **Sí:** el solicitante usuario se guarda en `id_user_requester`, excluyente con `id_client`, y `reported_by_me` desaparece. Una clave foránea solo apunta a una tabla, y el `CHECK` impide los dos a la vez; lo eligió el usuario.
- **Sí:** "Yo" para quien reportó el ticket y su nombre para los demás. Lo eligió el usuario.
- **Sí:** la migración asigna los tickets "Yo" existentes al autor de su entrada `opened`. Es quien lo creó; lo eligió el usuario.
- **Sí:** `requester_name` y `author_name` guardan el nombre del usuario eliminado, mostrado como "<Nombre> (eliminado)". Lo eligió el usuario.
- **Sí:** `requester_name = ''` marca un usuario eliminado sin nombre conocido ("Usuario eliminado"), distinto de `NULL` ("Sin solicitante").
- **No:** marcar con "Usuario eliminado" las entradas de `ticket_activity` que ya perdieron su `id_user`. No se distinguen de las de un contacto eliminado.
- **Sí:** `SAVED_USER_REQUESTER` en el selector para conservar el usuario solicitante de otro. Sigue el patrón de "(archivado)" de proyectos y contactos.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| La migración se aplica por error a la rama principal. | Comprobar el host de `DIRECT_URL` antes de `migrate deploy`. |
| Un `migrate diff` posterior no conoce el `CHECK` y se pierde de vista. | Está documentado en el modelo de datos y en `CLAUDE.md`. Prisma no lo borra. |
| El nombre de la relación de `tickets` cambia el cliente generado. | El campo del asignado conserva el nombre `users`; solo se añade `requester_user`. |
| Un administrador se queda solo y no puede restablecer su propia 2FA. | Resuelto en el SPEC 24: con su código actual (TOTP o de respaldo), cambia de teléfono en `/account`. Si perdió el teléfono y los códigos de respaldo, sigue haciendo falta otro administrador (en ensayo, SQL). |
| El user agent miente o es raro. | La etiqueta es orientativa; la IP y la última actividad identifican la sesión. |
| Probar contra la base principal cierra sesiones reales o reasigna tickets. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- Pantalla "Mi cuenta" (SPEC 24).
- Permisos por rol.
- Autor guardado en los historiales de clientes, proyectos y servicios.
- Nombre guardado de los contactos eliminados.
- "Actividad reciente" de `/users/[id]`.
- Cerrar sesiones al cambiar la contraseña o el rol.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
