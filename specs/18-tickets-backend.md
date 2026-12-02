# SPEC 18 — Backend de tickets

> **Estado:** Implementado
> **Depende de:** SPEC 01, SPEC 04, SPEC 12, SPEC 16, SPEC 17
> **Fecha:** 2026-12-02
> **Objetivo:** Que `/tickets`, `/tickets/new`, `/tickets/[id]` y los paneles de tickets de clientes y proyectos lean y guarden los tickets y su actividad en Neon mediante Prisma y Server Actions validadas con Zod.

## Por qué existe este spec

Las tres pantallas de tickets del SPEC 04 leen `data/tickets.ts`, y sus proyectos y contactos salen de `data/projects.ts` y `data/clients.ts` mediante `features/projects/sample-utils.ts`.
Hoy un ticket creado, editado, cerrado o eliminado no sobrevive a una recarga, y un proyecto o contacto creado en la base no se puede asignar a un ticket.

Los modelos `tickets` y `ticket_activity` existen desde `4_ticket_fields`, pero no cubren lo que muestran las pantallas:

- Tipo, estado, prioridad y `created_at` son opcionales.
- `id_client` nulo significa "Yo (lo detecté yo)", pero `deleteClient` también lo pone en `NULL`.
- La actividad no distingue al solicitante de un usuario del CRM, y `action` admite 50 caracteres.
- Descripción, resolución y texto de la actividad son `Text` sin tope.

Clientes (SPEC 16) y proyectos (SPEC 17) ya están en Neon con los mismos UUID que `data/clients.ts` y `data/projects.ts`.
Las pantallas de tickets pasan a elegir y mostrar los proyectos y contactos de la base.
Los paneles de tickets de `/clients/[id]` y `/projects/[id]` pasan a leer los tickets de la base.

El dashboard elige y muestra tickets de `data/tickets.ts`.
Este spec no lo toca: el seed inserta los 11 tickets con los mismos UUID, y un ticket creado en la base no aparece en él hasta su propio spec.

Las Server Actions de este spec tampoco comprueban la sesión.
Valen las mismas restricciones del SPEC 12: solo local y preview, hasta el spec de autenticación.

Este spec extiende a `features/tickets` la excepción del SPEC 12 de importar `lib/db` y usar `"use server"`.

## Alcance

**Incluye:**

- Migración `11_ticket_backend`: tipo, estado, prioridad y `created_at` obligatorios, `reported_by_me`, largos con tope, y `kind` e `id_client` en `ticket_activity`.
- `prisma/seed.ts` restablece los 11 tickets de `data/tickets.ts`, convirtiendo sus desfases en fechas en el momento en que se ejecuta, con su actividad.
- Tipo `SampleTicket` para `data/tickets.ts`, que siguen usando el seed y el dashboard.
- Tipo `Ticket` con fechas reales y utilidades de `features/tickets/utils.ts` que reciben las listas de tickets, proyectos y clientes.
- Esquemas Zod 4 compartidos por el cliente y el servidor, en `features/tickets/schemas.ts`.
- Lecturas en `features/tickets/queries.ts` y escrituras en `features/tickets/actions.ts`.
- `/tickets`, `/tickets/new` y `/tickets/[id]` leen tickets, proyectos y clientes de la base en cada petición, dentro de `Suspense`.
- Alta, edición, cambio de estado desde el listado (con "Deshacer"), notas y eliminación guardados en la base.
- Actividad escrita por las acciones, con autor: el usuario del CRM (`id_user`) o el solicitante (`id_client`).
- Entrada `ticket_closed` en el historial del solicitante al cerrar un ticket.
- Selectores de proyecto y solicitante con solo los no archivados, más el ya guardado.
- Tickets sin proyecto ("Sin proyecto") y sin solicitante ("Sin solicitante").
- Límites de largo en los campos, con `maxLength` y mensaje "Máximo N caracteres.".
- Paneles de tickets de `/clients/[id]` y `/projects/[id]`, y sus confirmaciones de eliminación, leyendo la base.
- `deleteClient` pone en `NULL` también `ticket_activity.id_client`.

**Fuera de alcance:**

- Conectar a la base los tickets del dashboard: sigue leyendo `data/tickets.ts`.
- Responsable del ticket (`assignee_id`): la columna no se usa ni se cambia.
- Comprobar en el servidor que el solicitante sea de la empresa del proyecto.
- Archivado de tickets.
- Menú "⋯", adjuntos y notificaciones.
- Listado filtrado por cliente.
- Editar o borrar notas.
- Otros cambios en `deleteClient`, `deleteProject` o `deleteUser`.
- Autenticación real y comprobación de sesión en las Server Actions.
- Retirar `data/tickets.ts`.
- Desplegar en producción pública.

## Modelo de datos

### Migración `11_ticket_backend`

Modelos tras la migración (los campos sin comentario no cambian):

```prisma
model tickets {
  id_ticket      String            @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  number_ticket  Int               @unique @default(autoincrement()) // "#T-1048"
  name_ticket    String            @db.VarChar(100)
  type_ticket    String            @db.VarChar(20) // antes opcional; TicketType
  description    String?           @db.VarChar(2000) // antes Text
  id_project     String?           @db.Uuid
  id_client      String?           @db.Uuid
  reported_by_me Boolean           @default(false) // nuevo; "Yo (lo detecté yo)"
  assignee_id    String?           @db.Uuid
  priority       String            @db.VarChar(10) // antes opcional VarChar(20); TicketPriority
  state_ticket   String            @db.VarChar(20) // antes opcional; TicketStatus
  due_date       DateTime?         @db.Date
  waiting_for    String?           @db.VarChar(255)
  resolution     String?           @db.VarChar(1000) // antes Text; la del último cierre
  created_at     DateTime          @default(now()) @db.Timestamp(6) // antes opcional
  client         client?           @relation(fields: [id_client], references: [id_client], onDelete: NoAction, onUpdate: NoAction)
  users          users?            @relation(fields: [assignee_id], references: [id_user], onDelete: NoAction, onUpdate: NoAction)
  project        project?          @relation(fields: [id_project], references: [id_project], onDelete: NoAction, onUpdate: NoAction)
  activity       ticket_activity[]
}

// Una entrada del panel "Actividad" por fila.
model ticket_activity {
  id_activity String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_ticket   String   @db.Uuid
  id_user     String?  @db.Uuid // autor del CRM; NULL si es el solicitante
  id_client   String?  @db.Uuid // nuevo; el solicitante autor de la entrada
  kind        String   @db.VarChar(20) // nuevo; TicketActivityKind
  action      String   @db.VarChar(255) // antes VarChar(50); "cambió el estado de Abierto a Cerrado"
  text        String?  @db.VarChar(1000) // antes Text; NULL es ""
  created_at  DateTime @default(now()) @db.Timestamp(6) // antes opcional
  tickets     tickets  @relation(fields: [id_ticket], references: [id_ticket], onDelete: NoAction, onUpdate: NoAction)
  users       users?   @relation(fields: [id_user], references: [id_user], onDelete: NoAction, onUpdate: NoAction)
  client      client?  @relation(fields: [id_client], references: [id_client], onDelete: NoAction, onUpdate: NoAction) // nuevo

  @@index([id_ticket, created_at])
}
```

- `client` gana la relación inversa `ticket_activity ticket_activity[]`.
- `type_ticket`, `priority`, `state_ticket` y `kind` son `NOT NULL` sin valor por defecto. La migración solo funciona con `tickets` y `ticket_activity` vacías; el paso 1 lo comprueba antes de aplicarla.
- La base no valida que tipo, estado, prioridad y `kind` sean valores conocidos: lo hace Zod antes de escribir.
- `reported_by_me = true` siempre va con `id_client` `NULL`. Lo garantizan las acciones, no la base.
- `description`, `waiting_for`, `resolution` y `text` vacíos se guardan como `NULL`. Las consultas devuelven `NULL` como `""`.
- El código se muestra como `"#T-"` y `number_ticket` (`formatTicketCode`): 1048 es "#T-1048".
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/11_ticket_backend/migration.sql`.

### Tipos

`features/tickets/types/ticket.ts`:

```ts
export type TicketStatus = "Abierto" | "En curso" | "En espera" | "Cerrado"; // no cambia
export type TicketType = "Bug" | "Mejora" | "Cambio" | "Consulta"; // no cambia
export type TicketPriority = "Baja" | "Media" | "Alta" | "Urgente"; // no cambia

export type TicketActivityKind =
  | "opened"
  | "status_changed"
  | "priority_changed"
  | "moved"
  | "edited"
  | "note";

export interface TicketActivity {
  id: string; // UUID
  kind: TicketActivityKind;
  author: string; // "Martín Vidal", el contacto o "Contacto eliminado"
  initials: string; // "MV", "AV" o "?"
  isOwn: boolean; // id_user no nulo
  action: string; // "cambió la prioridad de Media a Alta"
  text: string; // puede ser ""
  createdAt: string; // ISO 8601
}

// Ticket de la base, tal como lo recibe el frontend.
export interface Ticket {
  id: string; // UUID
  code: string; // "#T-1048", de number_ticket
  title: string;
  type: TicketType;
  description: string; // puede ser ""
  projectId: string | null; // null tras eliminar el proyecto
  requesterId: string | null; // null con reportedByMe o tras eliminar el contacto
  reportedByMe: boolean;
  status: TicketStatus;
  priority: TicketPriority;
  dueDate: string; // "2026-11-26" o ""
  waitingFor: string;
  resolution: string; // la del último cierre; "" si no está cerrado
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601; la entrada de actividad más reciente
}

// Valores editables. `requesterId`: UUID, null es "Yo" y "" es sin solicitante.
export interface TicketFormValues {
  title: string;
  type: TicketType;
  description: string;
  projectId: string; // "" sin proyecto
  requesterId: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  dueDate: string;
  waitingFor: string;
  resolution: string;
}

// Ticket de data/tickets.ts: el seed y el dashboard.
// Es el `Ticket` actual del SPEC 04, con desfases.
export interface SampleTicket {
  id: string;
  code: string;
  title: string;
  type: TicketType;
  description: string;
  projectId: string;
  requesterId: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  dueInDays: number | null;
  waitingFor: string;
  activity: SampleTicketActivity[]; // de la más reciente a la más antigua
}
// `SampleTicketActivity` es el `TicketActivity` actual del SPEC 04, con `hoursAgo`.
```

- `data/tickets.ts` se tipa con `SampleTicket` y conserva sus datos. Lo importan `prisma/seed.ts` y `features/dashboard/utils.ts`.
- El autor de una entrada se calcula al leer: con `id_user`, el nombre completo del usuario; si no, con `id_client`, el del contacto; sin ninguno, "Contacto eliminado" con iniciales "?".
- La apertura es la entrada `opened` más antigua; sin ella, `createdAt` y "Contacto eliminado".

### Utilidades

`features/tickets/utils.ts` deja de importar `data/`, y `features/tickets` deja de importar `features/projects/sample-utils`.
Las funciones de proyectos que usa tickets salen de `features/projects/utils.ts`, con las listas de la base.

| Antes | Después |
|---|---|
| `findTicketById(id)` | Se quita: la página lee `getTicketById` |
| `getTicketsByRequester(clientId)` | `getTicketsByRequester(tickets, clientId)` |
| `getTicketsByProject(projectId)` | `getTicketsByProject(tickets, projectId)` |
| `findDuplicateTicket(title, projectId)` | `findDuplicateTicket(tickets, title, projectId)` |
| `getSaveEntries(values, original, changes)` en `ticket-activity.tsx` | `getUpdateEntries(projects, saved, values)` en `utils.ts`, usado por el servidor |

- `formatTicketCode(number)` arma "#T-1048".
- `getNextTicketCode(tickets)` devuelve `formatTicketCode` del mayor número de la lista más uno.
- `getHoursSince(iso, now)` da las horas enteras transcurridas. "Abierto hace", "actualizado hace" y la hora de cada entrada usan `formatDuration` y `formatHoursAgo` con ese valor.
- `useNow()` (nuevo, en `components/use-today.ts`) da la hora del navegador al montarse, nula en el servidor, como `useToday`.
- El aviso de proyecto atrasado calcula los días con `getDaysUntil(project.endDate, today)`. Los textos no cambian.
- Los contactos de un proyecto son los clientes no archivados de su empresa (`getProjectContacts(clients, project)`), más el solicitante guardado aunque esté archivado.
- `toTicketFormValues(ticket)` copia las fechas: `projectId` nulo pasa a `""`, y `requesterId` es `null` con `reportedByMe` y `""` sin solicitante.

### Esquemas Zod

`features/tickets/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla | Columna |
|---|---|---|
| `title` | `trim`, 6 a 100 | `name_ticket` |
| `type` | uno de `TICKET_TYPES` | `type_ticket` |
| `description` | `trim`, hasta 2000 | `description` |
| `projectId` | UUID (`z.uuid()`) | `id_project` |
| `requesterId` | UUID o `null` ("Yo") | `id_client` y `reported_by_me` |
| `status` | uno de `TICKET_STATUSES` | `state_ticket` |
| `priority` | una de `TICKET_PRIORITIES` | `priority` |
| `dueDate` | `""` o fecha `"AAAA-MM-DD"` (`z.iso.date()`) | `due_date` |
| `waitingFor` | `trim`, hasta 255 | `waiting_for` |
| `resolution` | `trim`, hasta 1000 | `resolution` y texto de la entrada |
| `note` | `trim`, 1 a 1000 | `text` de la entrada `note` |
| `id` | UUID | `id_ticket` |

- Los mensajes de nombre corto, proyecto, fecha pasada y resolución son los del SPEC 04. Los nuevos son "Máximo N caracteres.", "Elige quién lo solicitó.", "Ese proyecto ya no existe.", "Ese proyecto está archivado.", "Ese contacto ya no existe." y "Ese contacto está archivado.".
- Los campos de texto llevan `maxLength` con el mismo límite.
- El alta solo ofrece "Abierto", "En curso" y "En espera": `createTicketSchema` rechaza "Cerrado".
- La fecha pasada solo se comprueba en el alta y en el navegador, con `useToday`. El servidor no la comprueba.
- La resolución de 10 caracteres o más al cerrar se comprueba en el cliente y, contra el estado guardado, en el servidor.
- Los objetos usan `z.strictObject`.
- Esquemas: `ticketFieldsSchema` (los 9 campos sin `resolution`), `createTicketSchema` (los campos y `createAnother`), `updateTicketSchema` (`id`, campos y `resolution`), `ticketStatusSchema` (`id` y `status`), `ticketNoteSchema` (`id` y `note`) y `ticketIdSchema`.
- `getTicketFieldErrors` traduce el resultado de `safeParse` a códigos (`empty`, `tooShort`, `tooLong`, `invalid`) que traduce cada formulario con `translateTicketErrors`.

### Acciones

`features/tickets/actions.ts` lleva `"use server"` y exporta:

| Acción | Entrada | Efecto |
|---|---|---|
| `createTicket` | campos y `createAnother` | En una transacción, inserta el ticket y la entrada `opened`. Sin `createAnother`, redirige a `/tickets/<id>?created=1`; con él, devuelve el ticket. |
| `updateTicket` | `id`, campos y `resolution` | Compara con lo guardado. Si nada cambió, devuelve el ticket sin escribir. Si no, en una transacción actualiza el ticket y escribe las entradas. Devuelve el ticket y las entradas nuevas. |
| `updateTicketStatus` | `id` y `status` | Cambia solo el estado, sin resolución, y escribe la entrada `status_changed`. Devuelve el ticket y la entrada. |
| `addTicketNote` | `id` y `note` | Escribe la entrada `note`. Devuelve la entrada. |
| `deleteTicket` | `id` | En una transacción, borra su actividad y el ticket. |

Reglas comunes:

- Toda entrada pasa por `safeParse` antes de consultar la base.
- El resultado es `{ ok: true, ticket?, entries? }` o `{ ok: false, fieldErrors?, formError? }`.
- `projectId` debe existir en `project`. Si no, da el error de campo "Ese proyecto ya no existe.".
- Un proyecto archivado solo se acepta si es el ya guardado en el ticket. Si no, da "Ese proyecto está archivado.".
- `requesterId` debe existir en `client` y no estar archivado, salvo si es el ya guardado. Si no, da "Ese contacto ya no existe." o "Ese contacto está archivado.".
- `requesterId` `null` guarda `reported_by_me = true` e `id_client = NULL`.
- Un `id` que no existe da `formError` "Este ticket ya no existe.".
- Cualquier otro error de la base da `formError` "No pudimos guardar los cambios. Inténtalo de nuevo." y registra `[tickets] <acción> falló: Prisma <código>`, sin los valores del formulario.
- Salir de "En espera" guarda `waiting_for = NULL`.
- Pasar a "Cerrado" desde `updateTicket` guarda la resolución en `resolution`. Desde `updateTicketStatus`, `resolution` queda `NULL`.
- Pasar de "Cerrado" a otro estado pone `resolution = NULL`.
- `updateTicketStatus` con el estado ya guardado devuelve el ticket sin escribir.
- Las entradas propias llevan `id_user = CURRENT_USER_ID`.
- Tras escribir, `revalidatePath` de `/tickets`, `/clients` y `/projects` con `"layout"`, salvo en `deleteTicket`, por el mismo motivo que `deleteUser` en el SPEC 12.

### Actividad

| `kind` | `action` | `text` | Cuándo |
|---|---|---|---|
| `opened` | "abrió el ticket" | — | `createTicket`, propia |
| `status_changed` | "cambió el estado de Abierto a Cerrado" | "Resolución: …", "Esperando: …" o "" | `updateTicket` y `updateTicketStatus` |
| `priority_changed` | "cambió la prioridad de Media a Alta" | "" | `updateTicket` |
| `moved` | "movió el ticket de PRJ-021 a PRJ-022" o "movió el ticket a PRJ-022" | "" | `updateTicket` con otro proyecto |
| `edited` | "editó nombre, descripción" | "" | `updateTicket` con otros campos cambiados |
| `note` | "agregó una nota" | la nota | `addTicketNote` |

- Las frases son las del SPEC 04. El servidor las calcula comparando con lo guardado, no con lo que envía el formulario.
- "editó …" nombra, en este orden, nombre, tipo, descripción, solicitante, fecha límite y espera. La espera solo cuenta si el estado no cambió, como en el SPEC 04.
- Las entradas de un mismo guardado se muestran de arriba abajo en el orden estado, prioridad, proyecto y edición. El servidor les resta un milisegundo por posición a `created_at`.
- Al pasar a "Cerrado", si el ticket tiene `id_client`, la misma transacción escribe en `client_activity` la entrada `ticket_closed` "Se cerró el ticket #T-1050".
- El panel muestra todas las entradas, de la más reciente a la más antigua, con su autor, sus iniciales y "· hace N horas" calculado en el navegador.

### Consultas

`features/tickets/queries.ts` importa `server-only` y `lib/db`, y exporta:

- `listTickets()`: todos, ordenados por `number_ticket` descendente.
- `listTicketsByClient(clientId)` y `listTicketsByProject(projectId)`: los del solicitante o del proyecto, en el mismo orden.
- `getTicketById(id)`: `null` si el `id` no es un UUID válido, sin consultar la base, o si no existe. Usa `cache` de React.
- `listTicketActivity(id)`: las entradas del ticket, de la más reciente a la más antigua, con su autor.
- `updatedAt` es el `created_at` de la entrada más reciente, o `created_at` del ticket sin entradas.
- `due_date` se devuelve como `"AAAA-MM-DD"` en UTC.
- Las consultas usan `select` explícito.

### Seed

`prisma/seed.ts` añade los tickets después de los proyectos y antes de los ajustes:

- Toma como "ahora" el momento en que se ejecuta y como "hoy" su fecha UTC.
- Hace `upsert` completo por UUID de los 11 tickets de `data/tickets.ts`.
- `number_ticket` es el número de su código (1033 a 1051).
- `due_date` es hoy más `dueInDays`, o `NULL`.
- `id_client` es `requesterId` y `reported_by_me` es `false`.
- `created_at` es ahora menos el `hoursAgo` de su última entrada de actividad.
- En la misma transacción, borra y recrea la actividad de esos 11 tickets: 13 entradas. Cada una lleva `created_at` igual a ahora menos `hoursAgo` horas.
- Las entradas con `isOwn` llevan `id_user = CURRENT_USER_ID`; las demás, `id_client` del solicitante.
- El `kind` de las entradas de ejemplo: "abrió el ticket…" es `opened`, "agregó una nota" es `note` y "cambió la prioridad…" es `priority_changed`.
- Al terminar, ajusta la secuencia de `number_ticket` al mayor número guardado, para que el siguiente alta sea #T-1052.
- Los tickets creados desde la app no se tocan.
- Repetirlo restablece los 11 tickets, aunque se hayan editado o eliminado desde la app, y recalcula sus fechas respecto al momento en que se ejecuta.

### Diferencias con el frontend que siguen abiertas

| Frontend | Base |
|---|---|
| Tickets del dashboard | Salen de `data/tickets.ts`; un ticket nuevo no aparece |
| Sin responsable | `assignee_id` existe y no se usa |
| Entradas propias "de Martín Vidal" | `id_user = CURRENT_USER_ID`, sin sesión real |

## Comportamiento

### Lectura y carga

- `app/tickets/page.tsx` lee `listTickets()`, `listProjects()` y `listClients()` dentro de `<Suspense>` tras `await connection()`, con "Cargando tickets…" como respaldo.
- `app/tickets/new/page.tsx` lee lo mismo, con "Cargando ticket…".
- `app/tickets/[id]/page.tsx` lee `getTicketById(id)`, `listTicketActivity(id)`, `listTickets()`, `listProjects()` y `listClients()`, con "Cargando ticket…". Deja de tener `generateStaticParams`. Un `id` inexistente o que no es UUID muestra la página de ticket no encontrado.
- `generateMetadata` de `/tickets/[id]` sigue el patrón de `/projects/[id]`.
- El listado muestra "Cargando tickets…" hasta conocer `useToday` y `useNow`.
- `npm run build` termina sin `DATABASE_URL`.

### Listado

- El filtro de proyecto ofrece los proyectos no archivados que tienen tickets, más los archivados que tienen tickets, con "(archivado)".
- Un ticket sin proyecto muestra "Sin proyecto" y, en "Por proyecto", va en un grupo "Sin proyecto" al final.
- Un ticket sin solicitante muestra "Sin solicitante"; uno con `reportedByMe`, "Yo".
- El selector de estado llama a `updateTicketStatus` y queda `disabled` mientras espera. Al responder `ok`, muestra el aviso del SPEC 04.
- "Deshacer" llama a `updateTicketStatus` con el estado anterior, que escribe otra entrada.
- Si la acción falla, el estado vuelve al anterior y se muestra su `formError` en un `Alert` `danger`.
- `/tickets?project=<uuid>` filtra también por proyectos creados en la base.

### Alta

- El código mostrado es `getNextTicketCode(tickets)`. Es orientativo: el número real lo asigna la base.
- El selector de proyecto ofrece solo los no archivados. El solicitante ofrece los contactos no archivados de su empresa y "Yo".
- El resumen del proyecto, sus avisos y el posible duplicado usan los datos de la base.
- "Crear ticket" valida en el cliente. Si pasa, llama a `createTicket`, y los botones quedan `disabled` con "Creando…" mientras espera.
- Al guardar, redirige a `/tickets/<id>?created=1`. La edición muestra "Ticket #T-1052 creado." y lo cierra al cambiar cualquier campo.
- "Crear y abrir otro" muestra el aviso con el código real y conserva proyecto, solicitante y tipo, como en el SPEC 04.
- Los errores del servidor se muestran en sus campos. `formError` se muestra en un `Alert` `danger`. Los valores se conservan.

### Edición

- "Guardar cambios" valida en el cliente, llama a `updateTicket` y queda `disabled` con "Guardando…" mientras espera.
- Al guardar, el ticket devuelto pasa a ser la referencia, la resolución se vacía, se muestra el aviso del SPEC 04 y las entradas nuevas aparecen arriba en "Actividad".
- "Abierto hace … por …" sale de la apertura y de `useNow`.
- El selector de proyecto ofrece los no archivados y, si el guardado está archivado, también ese, con "(archivado)".
- El solicitante ofrece los contactos no archivados de la empresa del proyecto y "Yo"; el guardado se ofrece aunque esté archivado, con "(archivado)".
- Un ticket sin proyecto muestra "Sin proyecto" en el encabezado y el selector vacío; guardar exige elegir uno con el mensaje de proyecto del alta.
- Un ticket sin solicitante muestra el selector vacío; guardar exige elegir uno con "Elige quién lo solicitó.".
- "Agregar nota" llama a `addTicketNote` y queda `disabled` mientras espera. Al responder `ok`, la entrada aparece arriba y el texto se vacía.
- "Eliminar" llama a `deleteTicket` tras la confirmación del SPEC 04. Al responder `ok`, se muestran el aviso y el bloqueo del SPEC 04.
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y lo escrito se conserva.
- Los tickets relacionados salen de la lista de la base.
- Al recargar, la pantalla muestra lo guardado.

### Clientes y proyectos

- `app/clients/[id]/page.tsx` lee `listTicketsByClient(id)` y lo pasa a la edición. El panel "Tickets" y el número de la confirmación de eliminación salen de esa lista.
- `app/projects/[id]/page.tsx` lee `listTicketsByProject(id)` y lo pasa a la edición. "Tickets del proyecto", "Ver todos" y el número de la confirmación de eliminación salen de esa lista.
- `deleteClient` pone en `NULL` `ticket_activity.id_client` en la misma transacción. Sus entradas pasan a mostrarse como "Contacto eliminado".

### Fallos de la base

- `app/tickets/error.tsx` muestra "No pudimos cargar los tickets." con "Reintentar".
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath`, `redirect` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Comprobar con una consulta que `tickets` y `ticket_activity` están vacías en la rama de ensayo; si no lo están, parar y decidir qué hacer con sus filas. Cambiar `tickets`, `ticket_activity` y `client` en `prisma/schema.prisma`, generar `11_ticket_backend/migration.sql`, aplicarlo con `migrate deploy` y ejecutar `npx prisma generate`.
2. **Separar los datos de ejemplo.** Tipos `SampleTicket` y `SampleTicketActivity`, `data/tickets.ts` tipado con ellos y `features/dashboard/utils.ts` usándolos. Las pantallas de tickets siguen con `data/tickets.ts`, tipadas como `SampleTicket`, hasta el paso 5.
3. **Actualizar el seed.** `upsert` de los 11 tickets y su actividad, y ajuste de la secuencia en `prisma/seed.ts`. Ejecutarlo dos veces en la rama de ensayo.
4. **Crear los esquemas.** `features/tickets/schemas.ts`, `getTicketFieldErrors`, `translateTicketErrors`, los mensajes nuevos y `maxLength` en los campos.
5. **Crear las consultas.** `features/tickets/queries.ts`, los tipos `Ticket` y `TicketActivity` con fechas, `useNow`, las utilidades que reciben las listas, las tres páginas leyendo de la base con `Suspense`, sin `generateStaticParams`, y `app/tickets/error.tsx`. Tickets usa proyectos y contactos de la base, "Sin proyecto" y "Sin solicitante"; guardar, cambiar estado, notas y eliminar siguen siendo locales. Ya nada de `features/tickets` ni de `app/tickets` importa `data/` ni `features/projects/sample-utils`.
6. **Conectar los paneles.** `listTicketsByClient` y `listTicketsByProject` en `app/clients/[id]` y `app/projects/[id]`, y los componentes de clientes y proyectos recibiendo la lista.
7. **Crear el alta.** `createTicket` y `ticket-create-form.tsx` llamándola, con estado de espera, errores del servidor, selectores sin archivados, "Crear y abrir otro" y aviso `?created=1` en la edición.
8. **Crear la edición.** `updateTicket`, `getUpdateEntries`, la entrada `ticket_closed` del cliente y `ticket-edit-form.tsx` llamándola, con los guardados archivados en los selectores y las entradas nuevas en "Actividad".
9. **Crear las notas.** `addTicketNote`, conectada en `ticket-activity.tsx`.
10. **Crear el cambio de estado del listado.** `updateTicketStatus`, conectada en `ticket-status-select.tsx` y `tickets-list.tsx`, con "Deshacer".
11. **Crear la eliminación.** `deleteTicket`, conectada en `ticket-danger-zone.tsx`, y `ticket_activity.id_client` en `NULL` en `deleteClient`.
12. **Actualizar `CLAUDE.md`.** `/tickets` lee Neon; `data/tickets.ts` queda para el seed y el dashboard, y tickets ya no usa `sample-utils`. Añadir `11_ticket_backend`, `reported_by_me`, `kind`, la excepción de `lib/db` y `"use server"` para `features/tickets`, el cambio de `deleteClient` y el aviso de que sus acciones no comprueban sesión. Es un archivo local, sin rastrear en git.

`features/tickets` puede importar de `lib/db` solo en `queries.ts` y `actions.ts`.
`features/tickets` sigue importando de otros dominios solo `features/projects` (utilidades, constantes y tipos) y, de `features/clients` y `features/users`, solo tipos y `CURRENT_USER_ID`.
Los pasos 5, 7 y 8 superan 50 líneas por los cambios en tipos y formularios; se aceptan porque dividirlos dejaría pantallas a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `11_ticket_backend` está aplicada en la rama de ensayo de Neon.
- [x] Solo los `queries.ts` y `actions.ts` de `features/users`, `features/roles`, `features/settings`, `features/clients`, `features/projects` y `features/tickets`, y `prisma/seed.ts`, importan `lib/db` o `@prisma/client`. Solo los seis `actions.ts` contienen `"use server"`.
- [x] Ningún archivo de `app/tickets` ni de `features/tickets` importa `data/` ni `features/projects/sample-utils`.
- [x] Ningún archivo de `features/tickets` importa de `features/clients`, salvo tipos.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Tras `npx prisma db seed`, `tickets` tiene 11 filas y `ticket_activity` 13. Ejecutarlo otra vez deja las mismas filas.
- [x] Justo después del seed, `/tickets` muestra 9 filas, "9 sin cerrar en 6 proyectos · 11 en total", los totales 4, 3, 2 y 2, y "Mostrando 9 de 11 tickets".
- [x] Antes de cargar, `/tickets` muestra "Cargando tickets…", sin errores de hidratación en consola.
- [x] Justo después del seed, #T-1048 muestra "Abierto hace 1 día y 2 horas por Andrea Valdés", "Vence mañana", 3 entradas de actividad y 2 tickets relacionados.
- [x] El alta muestra `#T-1052`.
- [x] Un alta completa en PRJ-021 redirige a `/tickets/<uuid>?created=1` con "Ticket #T-1052 creado.", la entrada "Martín Vidal abrió el ticket" y, al recargar `/tickets`, "12 en total".
- [x] "Crear y abrir otro" muestra el aviso con el código real, conserva proyecto, solicitante y tipo, y el alta pasa a mostrar el siguiente código.
- [x] Un proyecto creado en `/projects` aparece en el selector del alta y se le puede asignar un ticket.
- [x] Un nombre de 101 caracteres, una descripción de 2001, una espera de 256, una resolución de 1001 o una nota de 1001 muestran "Máximo N caracteres." y no llaman al servidor.
- [x] Enviar a `createTicket` desde DevTools el estado "Cerrado" o la prioridad "Crítica" devuelve un error de campo y la base no cambia.
- [x] En #T-1048, "Tomar" y guardar añade "Martín Vidal cambió el estado de Abierto a En curso · recién". Al recargar, se conserva.
- [x] En #T-1048, cerrar con una resolución de 10 caracteres muestra "#T-1048 cerrado. La resolución quedó en la actividad.", añade la entrada con "Resolución: …" y, en `/clients/<uuid de Andrea>`, la entrada "Se cerró el ticket #T-1048".
- [x] Enviar a `updateTicket` desde DevTools el cierre de un ticket abierto sin resolución devuelve un error de campo y la base no cambia.
- [x] Reabrir #T-1037 y guardar deja `resolution` en `NULL`.
- [x] Cambiar prioridad y nombre de #T-1050 y guardar añade, en este orden, "cambió la prioridad de Alta a Urgente" y "editó nombre".
- [x] Mover #T-1048 a PRJ-022 y guardar añade "movió el ticket de PRJ-021 a PRJ-022" y selecciona a Catalina Morales.
- [x] En #T-1049, escribir qué se espera y guardar conserva el texto al recargar.
- [x] "Agregar nota" añade la entrada sin guardar el formulario y, al recargar, sigue ahí.
- [x] Cerrar #T-1050 en el listado muestra "#T-1050 pasó de Abierto a Cerrado."; al recargar sigue cerrado. "Deshacer" lo devuelve a "Abierto" y añade otra entrada.
- [x] Con Javiera Contreras archivada en `/clients`, el alta no la ofrece como solicitante de PRJ-018 y la edición de #T-1046 la muestra con "(archivado)" y deja guardar. Enviar a `createTicket` su UUID desde DevTools devuelve "Ese contacto está archivado.".
- [x] Con PRJ-019 archivado, el alta no lo ofrece y la edición de #T-1040 lo muestra con "(archivado)" y deja guardar.
- [x] Un ticket cuyo proyecto se eliminó en `/projects` muestra "Sin proyecto" en el listado, en el grupo "Sin proyecto" y en la edición, y guardarlo sin elegir proyecto muestra el error de proyecto.
- [x] Un ticket cuyo solicitante se eliminó en `/clients` muestra "Sin solicitante", sus entradas muestran "Contacto eliminado", y guardarlo sin elegir muestra "Elige quién lo solicitó.". Un ticket con "Yo" sigue mostrando "Yo".
- [x] Eliminar el ticket creado muestra el aviso y el bloqueo del SPEC 04; al recargar `/tickets` no está, y `ticket_activity` no tiene filas suyas.
- [x] La edición de Andrea Valdés muestra #T-1048, #T-1044 y #T-1037; un ticket nuevo de Andrea aparece en ese panel al recargar.
- [x] PRJ-021 muestra 3 tickets en "Tickets del proyecto" y "Ver todos" abre `/tickets?project=<uuid>` con 3 filas en "Todos".
- [x] `/tickets/not-found` y `/tickets/00000000-0000-0000-0000-000000000000` muestran la página de ticket no encontrado.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/tickets` muestra "No pudimos cargar los tickets." con "Reintentar", sin la URL.
- [x] Con la base caída tras cargar la edición, "Guardar cambios" muestra "No pudimos guardar los cambios. Inténtalo de nuevo." y conserva lo escrito.
- [x] `/dashboard` sigue mostrando los tickets de `data/tickets.ts`.
- [x] Con Playwright, `/tickets`, `/tickets/new`, `/tickets/[id]`, `/clients/[id]` y `/projects/[id]` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.

## Decisiones

- **Sí:** las pantallas de tickets eligen y muestran proyectos y contactos de la base. Un proyecto o contacto nuevo se puede asignar; lo eligió el usuario.
- **No:** seguir con `sample-utils.ts` en tickets. Un proyecto nuevo no se podría elegir.
- **Sí:** paneles de tickets de clientes y proyectos desde la base. Lo eligió el usuario.
- **No:** conectar el dashboard. Tiene su propio spec de backend; lo eligió el usuario.
- **Sí:** autor por `id_user` o, si no, por `id_client` del solicitante, con el nombre calculado al leer. Conserva el panel de actividad del SPEC 04; lo eligió el usuario.
- **No:** autor como texto ni actividad impersonal. El primero no sigue un cambio de nombre; la segunda cambia el panel.
- **Sí:** `kind` con un código, `action` con la frase armada y `text` con el cuerpo. Mismo criterio que `client_activity`; lo eligió el usuario.
- **Sí:** persistir alta, edición, notas, cambio de estado del listado y eliminación. Lo eligió el usuario.
- **Sí:** "Deshacer" del listado escribe otra entrada. La actividad refleja lo que pasó.
- **No:** archivar tickets. El SPEC 04 los elimina; lo eligió el usuario.
- **Sí:** columna `reported_by_me`. Distingue "Yo" de un contacto eliminado sin cambiar `deleteClient`; lo eligió el usuario.
- **No:** aceptar que un ticket de un contacto eliminado pase a "Yo", ni bloquear `deleteClient`. Lo primero falsea el dato; lo segundo reabre el SPEC 16.
- **Sí:** `deleteClient` pone en `NULL` `ticket_activity.id_client`. Lo exige la nueva clave foránea.
- **Sí:** nombre 6 a 100, descripción 2000, espera 255, resolución 10 a 1000 y nota 1000, con `VarChar`. Lo eligió el usuario.
- **Sí:** el seed convierte los desfases en fechas al ejecutarse y ajusta la secuencia a #T-1052. Mismo criterio que proyectos; lo eligió el usuario.
- **Sí:** entrada `ticket_closed` en el historial del solicitante al cerrar. La acción ya existía; lo eligió el usuario.
- **Sí:** selectores con solo no archivados, más el ya guardado, y comprobación en el servidor. Mismo criterio que proyectos; lo eligió el usuario.
- **Sí:** "Sin proyecto" y "Sin solicitante", obligatorios al guardar. Mismo criterio que "Sin contacto" en proyectos; lo eligió el usuario.
- **Sí:** `resolution` guarda la del último cierre y se vacía al reabrir. El texto queda siempre en la actividad; lo eligió el usuario.
- **Sí:** cerrar desde el listado sin resolución. Es la regla del SPEC 04.
- **Sí:** la apertura de un alta es una entrada propia, de Martín Vidal. Quien registra el ticket es el usuario del CRM.
- **Sí:** "Crear ticket" redirige a la edición con `?created=1` y "Crear y abrir otro" se queda. Mismo patrón que `createClient` del SPEC 16; evita un duplicado por doble envío.
- **No:** comprobar en el servidor que el solicitante sea de la empresa del proyecto. El formulario ya lo limita y no protege nada sin sesión.
- **Sí:** `useNow` en `components/use-today.ts`. Las horas relativas dependen del reloj del navegador, como "hoy".
- **Sí:** lectura dinámica con `Suspense` y `connection()`, sin `"use cache"`. Mismo motivo que el SPEC 12.
- **Sí:** solo local y preview, sin comprobar sesión. Mismo criterio que el SPEC 12.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Las Server Actions aceptan llamadas de cualquiera, incluido `deleteTicket` con cualquier UUID. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. |
| `tickets` o `ticket_activity` tienen filas en alguna rama y las columnas `NOT NULL` fallan. | El paso 1 cuenta las filas antes de migrar, en ensayo y antes del `migrate deploy` en la principal. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| Sin re-sembrar, los ejemplos envejecen y dejan de mostrar "Vence mañana" y "1 día y 2 horas". | Los criterios dicen "justo después del seed"; re-sembrar los restablece. |
| El código orientativo del alta no coincide con el real si se eliminó el último ticket o hay dos altas a la vez. | El aviso tras guardar usa el código real. |
| Cerrar y deshacer en el listado deja en el historial del cliente "Se cerró el ticket…". | Se acepta: el cierre ocurrió. |
| `deleteClient` falla si no pone en `NULL` `ticket_activity.id_client`. | El paso 11 lo cambia; comprobarlo con el criterio de solicitante eliminado. |
| Un ticket nuevo no aparece en el dashboard. | Está documentado en "Diferencias" y en `CLAUDE.md`; se resuelve en el spec de backend del dashboard. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer; compilar sin `DATABASE_URL` al cerrar los pasos 5 y 6. |
| Cambiar las pantallas de clientes y proyectos rompe sus paneles. | El paso 6 solo cambia la fuente de la lista; revisar `/clients/[id]` y `/projects/[id]`. |
| Repetir el seed borra los cambios hechos desde la app a los 11 tickets de ejemplo y a su actividad. | Es el comportamiento buscado para tener un estado conocido; lo dice este spec y `CLAUDE.md`. |

## Qué **no** está en este spec

- Tickets de la base en el dashboard.
- Responsable del ticket.
- Comprobación en el servidor de que el solicitante sea de la empresa del proyecto.
- Archivado de tickets.
- Menú "⋯", adjuntos y notificaciones.
- Listado filtrado por cliente.
- Editar o borrar notas.
- Otros cambios en `deleteClient`, `deleteProject` o `deleteUser`.
- Autenticación real y comprobación de sesión en las acciones.
- Retirar `data/tickets.ts`.
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
