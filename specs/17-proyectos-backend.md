# SPEC 17 — Backend de proyectos

> **Estado:** Implementado
> **Depende de:** SPEC 01, SPEC 05, SPEC 12, SPEC 16
> **Fecha:** 2026-12-01
> **Objetivo:** Que `/projects`, `/projects/new` y `/projects/[id]` lean y guarden los proyectos, sus hitos, su archivado y su historial en Neon mediante Prisma y Server Actions validadas con Zod.

## Por qué existe este spec

Las tres pantallas de proyectos del SPEC 05 leen `data/projects.ts` y `data/clients.ts`.
Hoy un proyecto creado, editado, archivado o eliminado no sobrevive a una recarga.

El modelo `project` existe desde `0_init`, pero no cubre lo que muestran las pantallas:

- No existen el código ("PRJ-021"), la prioridad, los hitos, el historial ni el archivado.
- `state` y `created_at` son opcionales, y `description` admite 255 caracteres.
- `name_project` es `@unique` y admite 40 caracteres, pero el formulario no lo limita ni lo comprueba.

Los clientes ya están en Neon (SPEC 16) con los mismos UUID que `data/clients.ts`.
Las pantallas de proyectos pasan a elegir y mostrar los contactos de la base, así que un contacto creado en `/clients` ya se puede asignar a un proyecto.

Tickets, servicios y el dashboard eligen y muestran proyectos de `data/projects.ts` por UUID.
Este spec no los toca: el seed inserta los 8 proyectos con los mismos UUID, y un proyecto creado en la base no aparece en ellos hasta sus propios specs.

Las Server Actions de este spec tampoco comprueban la sesión.
Valen las mismas restricciones del SPEC 12: solo local y preview, hasta el spec de autenticación.

Este spec extiende a `features/projects` la excepción del SPEC 12 de importar `lib/db` y usar `"use server"`.

## Alcance

**Incluye:**

- Migración `10_project_backend`: `number_project`, `priority`, `archived_at`, `state` y `created_at` obligatorios, `description` ampliada, y las tablas `project_milestone` y `project_activity`.
- `prisma/seed.ts` restablece los 8 proyectos de `data/projects.ts`, convirtiendo sus desfases en fechas el día en que se ejecuta, con sus hitos y su historial.
- Tipo `SampleProject` para `data/projects.ts` y `features/projects/sample-utils.ts` para tickets, servicios y dashboard.
- Tipo `Project` con fechas reales y utilidades de `features/projects/utils.ts` que reciben las listas de proyectos y clientes.
- Esquemas Zod 4 compartidos por el cliente y el servidor, en `features/projects/schemas.ts`.
- Lecturas en `features/projects/queries.ts` y escrituras en `features/projects/actions.ts`.
- `/projects`, `/projects/new` y `/projects/[id]` leen proyectos y clientes de la base en cada petición, dentro de `Suspense`.
- Alta, edición (con hitos), archivado, restauración y eliminación guardados en la base.
- Historial escrito por las acciones: creación, cambio de estado, término movido, hitos completados, archivado y restauración.
- Nombre de proyecto único, comprobado en el cliente y en el servidor.
- Chip "Archivados" en el listado.
- Límites de largo en los campos, con `maxLength` y mensaje "Máximo N caracteres.".
- Proyectos sin contacto (`id_client` en `NULL` tras `deleteClient`), mostrados como "Sin contacto".

**Fuera de alcance:**

- Conectar a la base los proyectos de tickets, servicios y dashboard: siguen leyendo `data/projects.ts`.
- Tickets por proyecto desde la base: el panel "Tickets del proyecto", "Ver todos" y el texto de confirmación de la eliminación siguen usando `data/tickets.ts`.
- Entradas de historial por cambios de nombre, contacto, descripción, prioridad, inicio o hitos no completados.
- Guardar el autor de cada entrada del historial.
- IDs de hito estables entre guardados.
- "Deshacer" tras eliminar y menú "⋯".
- Panel de proyectos en `/clients/[id]`, alta de proyecto desde un cliente y alta de ticket desde un proyecto.
- Cambios en `deleteClient`.
- Autenticación real y comprobación de sesión en las Server Actions.
- Retirar `data/projects.ts`.
- Desplegar en producción pública.

## Modelo de datos

### Migración `10_project_backend`

Modelos tras la migración (los campos sin comentario no cambian):

```prisma
model project {
  id_project        String              @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  number_project    Int                 @unique @default(autoincrement()) // nuevo; "PRJ-021"
  name_project      String              @unique @db.VarChar(40)
  id_client         String?             @db.Uuid
  description       String?             @db.VarChar(1000) // antes 255
  state             String              @db.VarChar(20) // antes opcional; ProjectStatus
  priority          String              @db.VarChar(10) // nuevo; ProjectPriority
  initial_date      DateTime            @db.Date
  deadline          DateTime            @db.Date
  created_at        DateTime            @default(now()) @db.Timestamp(6) // antes opcional sin valor por defecto
  archived_at       DateTime?           @db.Timestamp(6) // nuevo; NULL es activo
  client            client?             @relation(fields: [id_client], references: [id_client], onDelete: NoAction, onUpdate: NoAction)
  services          services[]
  tickets           tickets[]
  project_milestone project_milestone[] // nuevo
  project_activity  project_activity[]  // nuevo
}

// Nuevo: los hitos de un proyecto, en orden de `position`.
model project_milestone {
  id_milestone String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_project   String   @db.Uuid
  name         String   @db.VarChar(100)
  due_date     DateTime @db.Date
  done         Boolean  @default(false)
  position     Int      @db.SmallInt // 0, 1, 2…
  project      project  @relation(fields: [id_project], references: [id_project], onDelete: NoAction, onUpdate: NoAction)

  @@unique([id_project, position])
}

// Nuevo: una entrada del panel "Historial" por fila.
model project_activity {
  id_activity String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_project  String   @db.Uuid
  action      String   @db.VarChar(20) // ProjectActivityAction
  text        String   @db.VarChar(255) // "Término movido +7 días · motivo: …"
  created_at  DateTime @default(now()) @db.Timestamp(6)
  project     project  @relation(fields: [id_project], references: [id_project], onDelete: NoAction, onUpdate: NoAction)

  @@index([id_project, created_at])
}
```

- `state` y `priority` son `NOT NULL` sin valor por defecto. La migración solo funciona con `project` vacía; el paso 1 lo comprueba antes de aplicarla.
- La base no valida que `state` y `priority` sean valores conocidos: lo hace Zod antes de escribir.
- `description` vacía se guarda como `NULL`. Las consultas devuelven `NULL` como `""`.
- El código se muestra como `"PRJ-"` y `number_project` con al menos 3 dígitos (`formatProjectCode`): 21 es "PRJ-021", 1234 es "PRJ-1234".
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/10_project_backend/migration.sql`.

### Tipos

`features/projects/types/project.ts`:

```ts
export type ProjectStatus =
  "Planificado" | "En curso" | "En pausa" | "Completado"; // no cambia
export type ProjectPriority = "Baja" | "Media" | "Alta"; // no cambia

export interface ProjectMilestone {
  name: string;
  dueDate: string; // "2026-11-26"
  done: boolean;
}

// Proyecto de la base, tal como lo recibe el frontend.
export interface Project {
  id: string; // UUID
  code: string; // "PRJ-021", de number_project
  name: string;
  clientId: string | null; // null tras eliminar el contacto
  description: string; // puede ser ""
  status: ProjectStatus;
  priority: ProjectPriority;
  startDate: string; // "2026-11-01"
  endDate: string;
  createdAt: string; // ISO 8601
  archivedAt: string | null; // ISO 8601; null es activo
  milestones: ProjectMilestone[]; // en orden de `position`
}

export type ProjectActivityAction =
  | "created"
  | "status_changed"
  | "end_moved"
  | "milestone_done"
  | "archived"
  | "restored";

export interface ProjectActivity {
  id: string; // UUID
  action: ProjectActivityAction;
  text: string; // sin la fecha
  createdAt: string; // ISO 8601
}

// Proyecto de data/projects.ts: el seed, tickets, servicios y dashboard.
// Es el `Project` actual del SPEC 05, con desfases en días.
export interface SampleProject {
  id: string;
  code: string;
  name: string;
  clientId: string;
  description: string;
  status: ProjectStatus;
  priority: ProjectPriority;
  startInDays: number;
  endInDays: number;
  createdDaysAgo: number;
  milestones: { name: string; dueInDays: number; done: boolean }[];
  history: { text: string; daysAgo: number }[]; // de la más reciente a la más antigua
}
```

- `ProjectFormValues` y `MilestoneFormValues` no cambian. El alta y la edición siguen admitiendo `clientId: ""`.
- Desaparecen `ProjectHistoryEntry` y los desfases de `Project`.
- `data/projects.ts` se tipa con `SampleProject` y conserva sus datos. Lo importan `prisma/seed.ts` y `features/projects/sample-utils.ts`.

### Utilidades

`features/projects/sample-utils.ts` (nuevo) importa `data/projects.ts` y `data/clients.ts` y reúne lo que usan tickets, servicios y dashboard, con los mismos nombres y sobre `SampleProject`:

- `findProjectById`, `findProjectClient`, `getClientName`, `getProjectCompany`, `getProjectContacts` e `isOverdue`.
- `features/tickets`, `features/services` y `features/dashboard` cambian su import a `sample-utils` y el tipo `Project` a `SampleProject`. Su comportamiento no cambia.
- `addMonths` sigue en `features/projects/utils.ts`.

`features/projects/utils.ts` deja de importar `data/`. Las funciones que lo leían reciben la lista:

| Antes | Después |
|---|---|
| `getProjectCompany(project)` | `getProjectCompany(clients, project)` |
| `getProjectContacts(project)` | `getProjectContacts(clients, project)` |
| `findProjectClient(clientId)` | `findProjectClient(clients, clientId)` |
| `getClientName(clientId)` | `getClientName(clients, clientId)` |
| `getProjectsByClient(clientId)` | `getProjectsByClient(projects, clientId)` |
| `findProjectById(id)` | Se quita: la página lee `getProjectById` |
| `matchesProjectSearch(project, query)` | `matchesProjectSearch(clients, project, query)` |
| `sortProjects(list, sort)` | `sortProjects(clients, list, sort)` |

- `clients` es la lista de `listClients()` (tipo `Client` de `features/clients/types/client.ts`).
- Un proyecto con `clientId` nulo o con un contacto que no está en la lista tiene contacto "" y empresa "". Ordenado por cliente, va al final.
- `getProjectsByClient` ignora los proyectos archivados.
- `isOverdue(project, today)`, `isDueSoon(project, today)` y `getEndText(project, today)` calculan los días hasta `endDate` con `getDaysUntil`. Los textos no cambian.
- `formatHistoryEntry(entry, today)` recibe un `ProjectActivity`: los días desde la fecha local del navegador de `createdAt` (la misma zona que `useToday`) hasta `today`; 0 se muestra como "ahora" y el resto con `formatDate`, como hoy. Con la fecha UTC, de noche en Chile lo recién guardado mostraría la fecha del día siguiente.
- `formatProjectCode(number)` arma "PRJ-021".
- `getNextProjectCode(projects)` devuelve `formatProjectCode` del mayor número de la lista más uno, contando los archivados.
- `toProjectFormValues(project)` deja de recibir `today`: copia las fechas. `clientId` nulo pasa a `""`.
- `findProjectByName(projects, name, excludeId?)` compara con `normalizeText`, contando los archivados.

### Esquemas Zod

`features/projects/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla | Columna |
|---|---|---|
| `name` | `trim`, 1 a 40 | `name_project` |
| `clientId` | UUID (`z.uuid()`) | `id_client` |
| `description` | `trim`, hasta 1000 | `description` |
| `status` | uno de `PROJECT_STATUSES` | `state` |
| `priority` | una de `PROJECT_PRIORITIES` | `priority` |
| `startDate` | fecha `"AAAA-MM-DD"` (`z.iso.date()`) | `initial_date` |
| `endDate` | fecha `"AAAA-MM-DD"`, no anterior a `startDate` | `deadline` |
| `milestones` | hasta 50 | `project_milestone` |
| `milestones[].name` | `trim`, 1 a 100 | `name` |
| `milestones[].date` | fecha, entre `startDate` y `endDate` | `due_date` |
| `milestones[].done` | booleano | `done` |
| `reason` | `trim`, hasta 150 | dentro del texto de `end_moved` |
| `id` | UUID | `id_project` |

- Los mensajes de vacío, fechas y rango son los del SPEC 05. Los nuevos son "Máximo N caracteres.", "Ya existe un proyecto con ese nombre.", "Ponle nombre al hito.", "Indica la fecha del hito." y "Máximo 50 hitos.".
- Un hito sin nombre y sin fecha se descarta al guardar, sin error. Con solo uno de los dos, muestra el error del que falta.
- Los campos de texto llevan `maxLength` con el mismo límite. "Añadir hito" queda `disabled` con 50 hitos.
- El alta solo ofrece "Planificado", "En curso" y "En pausa": `createProjectSchema` rechaza "Completado".
- Los objetos usan `z.strictObject`.
- Esquemas: `projectFieldsSchema` (los 8 campos), `createProjectSchema` (los campos), `updateProjectSchema` (`id`, campos y `reason`) y `projectIdSchema`.
- `getProjectFieldErrors` traduce el resultado de `safeParse` a códigos de error (`empty`, `invalid`, `tooLong`, `endBeforeStart`, `outOfRange`, `tooMany`) que traduce cada formulario. Los errores de hito llevan su posición.
- El nombre repetido se comprueba aparte, contra la lista en el cliente y contra la base en el servidor.

### Acciones

`features/projects/actions.ts` lleva `"use server"` y exporta:

| Acción | Entrada | Efecto |
|---|---|---|
| `createProject` | campos | En una transacción, inserta el proyecto, sus hitos y la entrada `created`. Redirige a `/projects/<id>?created=1`. |
| `updateProject` | `id`, campos y `reason` | Compara con lo guardado. Si nada cambió, devuelve el proyecto sin escribir. Si no, en una transacción actualiza el proyecto, borra y recrea sus hitos, y escribe las entradas del historial. Devuelve el proyecto y las entradas nuevas. |
| `archiveProject` | `id` | Pone `archived_at = now()` y escribe la entrada `archived`. Devuelve el proyecto y la entrada. |
| `unarchiveProject` | `id` | Pone `archived_at = NULL` y escribe la entrada `restored`. Devuelve el proyecto y la entrada. |
| `deleteProject` | `id` | En una transacción, pone a `NULL` `id_project` en `tickets` y `services`, borra sus hitos y su historial, y borra el proyecto. |

Reglas comunes:

- Toda entrada pasa por `safeParse` antes de consultar la base.
- El resultado es `{ ok: true, project?, entries? }` o `{ ok: false, fieldErrors?, formError? }`.
- El nombre repetido (con `normalizeText`, contra todos los proyectos menos el propio) da el error de campo "Ya existe un proyecto con ese nombre.". `P2002` de `name_project` da el mismo error.
- `clientId` debe existir en `client`. Si no existe, da el error de campo "Ese contacto ya no existe.".
- Un contacto archivado solo se acepta si es el ya guardado en el proyecto. Si no, da el error de campo "Ese contacto está archivado.".
- Un `id` que no existe da `formError` "Este proyecto ya no existe.".
- `archiveProject` sobre un archivado y `unarchiveProject` sobre un activo devuelven el proyecto sin escribir.
- Cualquier otro error de la base da `formError` "No pudimos guardar los cambios. Inténtalo de nuevo." y registra `[projects] <acción> falló: Prisma <código>`, sin los valores del formulario.
- Los hitos se guardan en el orden del formulario, con `position` desde 0.
- Tras escribir, `revalidatePath("/projects", "layout")`, salvo en `deleteProject`, por el mismo motivo que `deleteUser` en el SPEC 12.

### Historial

| Acción | Texto | Cuándo |
|---|---|---|
| `created` | "Proyecto creado por Martín Vidal" | `createProject` |
| `status_changed` | "Estado: En curso → Completado" | `updateProject` con otro estado |
| `end_moved` | "Término movido +7 días" o "Término movido +7 días · motivo: <motivo>" | `updateProject` con otro término |
| `milestone_done` | "Hito «<nombre>» completado" | `updateProject`, por cada hito hecho cuyo nombre no estaba hecho en lo guardado |
| `archived` | "Proyecto archivado" | `archiveProject` |
| `restored` | "Proyecto restaurado" | `unarchiveProject` |

- El servidor calcula las entradas comparando con lo guardado, no con lo que envía el formulario.
- Un hito nuevo que ya llega hecho escribe su entrada `milestone_done`.
- Las entradas de un mismo guardado se muestran en este orden, de arriba abajo: estado, término e hitos (en el orden del formulario). El servidor les resta un milisegundo por posición a `created_at` para que el orden por fecha lo respete.
- El motivo solo se usa si cambió el término; sin cambio de término se ignora.
- El autor no se guarda: sin sesión real siempre sería Martín Vidal.
- El panel muestra todas las entradas, de la más reciente a la más antigua, con `formatHistoryEntry` ("… · ahora" o "… · 16 nov 2026").

### Consultas

`features/projects/queries.ts` importa `server-only` y `lib/db`, y exporta:

- `listProjects()`: todos, también los archivados, con sus hitos, ordenados por `number_project`.
- `getProjectById(id)`: `null` si el `id` no es un UUID válido, sin consultar la base, o si no existe. Usa `cache` de React, como `getClientById`.
- `listProjectActivity(id)`: las entradas del proyecto, de la más reciente a la más antigua.
- Las fechas `initial_date`, `deadline` y `due_date` se devuelven como `"AAAA-MM-DD"` en UTC.
- Las consultas usan `select` explícito.

### Seed

`prisma/seed.ts` añade los proyectos después de los clientes y antes de los ajustes:

- Toma como "hoy" la fecha UTC del momento en que se ejecuta.
- Hace `upsert` completo por UUID de los 8 proyectos de `data/projects.ts`, con `archived_at = NULL`.
- `number_project` es el número de su código (12, 15, 18, 19, 21, 22, 24 y 25).
- `initial_date`, `deadline` y `due_date` son hoy más `startInDays`, `endInDays` y `dueInDays`.
- `created_at` es ahora menos `createdDaysAgo` días, más su posición en milisegundos.
- En la misma transacción, borra y recrea los hitos y el historial de cada uno de esos 8 proyectos. Cada entrada lleva `created_at` igual a ahora menos `daysAgo` días.
- La acción de las entradas de ejemplo: "Proyecto creado…" es `created`, "Hito «MVP» completado" es `milestone_done` y "Fecha de término movida…" es `end_moved`.
- Al terminar, ajusta la secuencia de `number_project` al mayor número guardado, para que el siguiente alta sea PRJ-026.
- Los proyectos creados desde la app no se tocan.
- Repetirlo restablece los 8 proyectos, aunque se hayan editado, archivado o eliminado desde la app, y recalcula sus fechas respecto al día en que se ejecuta.

### Diferencias con el frontend que siguen abiertas

| Frontend | Base |
|---|---|
| Tickets del panel, de "Ver todos" y de la confirmación de eliminación | Salen de `data/tickets.ts` por `projectId` |
| Proyectos de tickets, servicios y dashboard | Salen de `data/projects.ts`; un proyecto nuevo no aparece |
| `/tickets?project=<uuid>` de un proyecto nuevo | Muestra el listado normal, porque tickets no lo conoce |
| "Proyecto creado por Martín Vidal" | No se guarda el autor |

## Comportamiento

### Lectura y carga

- `app/projects/page.tsx` lee `listProjects()` y `listClients()` dentro de `<Suspense>` tras `await connection()`, con "Cargando proyectos…" como respaldo.
- `app/projects/new/page.tsx` lee `listProjects()` y `listClients()` del mismo modo, con "Cargando proyecto…".
- `app/projects/[id]/page.tsx` lee `getProjectById(id)`, `listProjects()`, `listClients()` y `listProjectActivity(id)`, con "Cargando proyecto…". Deja de tener `generateStaticParams`. Un `id` inexistente o que no es UUID muestra la página de proyecto no encontrado.
- `generateMetadata` de `/projects/[id]` sigue el patrón de `/clients/[id]`: `await connection()` y `getProjectById`.
- El listado muestra "Cargando proyectos…" hasta conocer `useToday`, porque "Atrasado" y "En N días" dependen de hoy.
- `npm run build` termina sin `DATABASE_URL`.

### Listado

- Por defecto muestra solo los activos. El resumen ("8 proyectos · 6 activos") y los totales por estado cuentan solo los no archivados.
- Tras los chips de estado hay un chip "Archivados" con su número, con `aria-pressed`. Pulsado, el listado muestra solo los archivados, cada uno con la etiqueta "Archivado" junto al nombre.
- Los chips de estado, "Solo atrasados", la búsqueda, el pie y el orden trabajan sobre la vista actual: activos o archivados.
- Con el chip pulsado y sin archivados se muestra "Sin proyectos archivados.".
- "Aún no hay proyectos" solo aparece sin ningún proyecto, activo ni archivado.
- Un proyecto sin contacto muestra "Sin contacto", sin enlace, en la columna de cliente.

### Alta

- El código mostrado es `getNextProjectCode(projects)`. Es orientativo: el número real lo asigna la base.
- El selector de contacto ofrece solo los clientes activos de la base, agrupados por empresa.
- "<empresa> · <rol> · N proyecto(s) con este contacto" cuenta los proyectos no archivados de la base.
- "Crear proyecto" valida en el cliente con el esquema y el nombre repetido. Si pasa, llama a `createProject`, y el botón queda `disabled` con "Creando…" mientras espera.
- Los errores del servidor se muestran en sus campos como los del cliente. `formError` se muestra en un `Alert` `danger` sobre los campos. Los valores se conservan.
- Al guardar, redirige a `/projects/<id>?created=1`. La edición muestra el aviso del SPEC 05 con el código real: "Proyecto PRJ-026 «<nombre>» creado para <contacto> (<empresa>). Termina el <fecha>.", y lo cierra al cambiar cualquier campo.

### Edición

- "Guardar cambios" valida en el cliente, llama a `updateProject` y queda `disabled` con "Guardando…" mientras espera.
- Al guardar, el proyecto devuelto pasa a ser la referencia, el motivo se vacía, se muestra "Cambios guardados (N)." y las entradas nuevas aparecen arriba en "Historial".
- "creado el <fecha>" sale de `createdAt`. La etiqueta "Archivado" del encabezado sale de `archivedAt`.
- El selector de contacto ofrece los clientes activos. Si el contacto guardado está archivado, también lo ofrece, con "(archivado)" tras el nombre.
- Un proyecto sin contacto muestra "Sin contacto" en el encabezado y el selector vacío. Guardar exige elegir uno, con el mensaje de cliente del alta.
- El motivo del término lleva `maxLength` de 150 y muestra "Máximo 150 caracteres.".
- "Archivar" llama a `archiveProject` y "Restaurar" a `unarchiveProject`, con el botón `disabled` mientras espera. Al responder `ok`, se muestran los avisos del SPEC 05 y la entrada nueva. Los cambios sin guardar del formulario se conservan.
- "Eliminar" llama a `deleteProject` tras la confirmación del SPEC 05. Al responder `ok`, se muestran el aviso y el bloqueo del SPEC 05.
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y la pantalla no cambia.
- Al recargar, la pantalla muestra lo guardado.
- "Tickets del proyecto", "Ver todos" y el número de tickets de la confirmación siguen como en el SPEC 05.

### Fallos de la base

- `app/projects/error.tsx` muestra "No pudimos cargar los proyectos." con "Reintentar".
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath`, `redirect` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Comprobar con una consulta que `project` está vacía en la rama de ensayo; si no lo está, parar y decidir qué hacer con sus filas. Cambiar `project` y crear `project_milestone` y `project_activity` en `prisma/schema.prisma`, generar `10_project_backend/migration.sql`, aplicarlo con `migrate deploy` y ejecutar `npx prisma generate`.
2. **Separar los datos de ejemplo.** Tipo `SampleProject`, `data/projects.ts` tipado con él y `features/projects/sample-utils.ts`. `features/tickets`, `features/services` y `features/dashboard` importan de `sample-utils` y usan `SampleProject`. Las pantallas de proyectos siguen con `data/projects.ts`, tipadas como `SampleProject`, hasta el paso 5.
3. **Actualizar el seed.** `upsert` de los 8 proyectos, sus hitos y su historial, y ajuste de la secuencia en `prisma/seed.ts`. Ejecutarlo dos veces en la rama de ensayo.
4. **Crear los esquemas.** `features/projects/schemas.ts`, `getProjectFieldErrors`, los mensajes nuevos, `maxLength` en los campos y el tope de 50 hitos en el formulario.
5. **Crear las consultas.** `features/projects/queries.ts`, el tipo `Project` con fechas, `ProjectActivity`, las utilidades que reciben las listas, las tres páginas leyendo de la base con `Suspense`, sin `generateStaticParams`, y `app/projects/error.tsx`. El listado y la edición muestran lo guardado, contactos de la base y "Sin contacto"; guardar, archivar y eliminar siguen siendo locales. Ya nada de `features/projects`, salvo `sample-utils.ts`, ni de `app/projects` importa `data/`.
6. **Crear el alta.** `createProject`, el nombre repetido y `project-create-form.tsx` llamándola, con estado de espera, errores del servidor, selector de contactos activos y aviso `?created=1` en la edición.
7. **Crear la edición.** `updateProject` con las entradas del historial y `project-edit-form.tsx` llamándola, con el contacto archivado en el selector y las entradas nuevas en "Historial".
8. **Crear el archivado en la edición.** `archiveProject`, `unarchiveProject` y `project-danger-zone.tsx` llamándolas.
9. **Crear el chip "Archivados".** `projects-list.tsx` y `projects-table.tsx`, con la vista de archivados, sus conteos y su vacío.
10. **Crear la eliminación.** `deleteProject`, conectada en `project-danger-zone.tsx`.
11. **Actualizar `CLAUDE.md`.** `/projects` lee Neon; `data/projects.ts` queda para el seed y `sample-utils.ts`, que usan tickets, servicios y dashboard. Añadir `10_project_backend`, `project_milestone`, `project_activity`, `number_project`, la excepción de `lib/db` y `"use server"` para `features/projects`, y el aviso de que sus acciones no comprueban sesión. Es un archivo local, sin rastrear en git.

`features/projects` puede importar de `lib/db` solo en `queries.ts` y `actions.ts`.
`features/projects` sigue importando de otros dominios solo `features/tickets` y, de `features/clients`, solo tipos.
Los pasos 2, 5, 6 y 7 superan 50 líneas por los cambios en tipos y formularios; se aceptan porque dividirlos dejaría pantallas a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `10_project_backend` está aplicada en la rama de ensayo de Neon.
- [x] Solo los `queries.ts` y `actions.ts` de `features/users`, `features/roles`, `features/settings`, `features/clients` y `features/projects`, y `prisma/seed.ts`, importan `lib/db` o `@prisma/client`. Solo los cinco `actions.ts` contienen `"use server"`.
- [x] Ningún archivo de `app/projects` ni de `features/projects`, salvo `features/projects/sample-utils.ts`, importa `data/projects.ts` ni `data/clients.ts`.
- [x] Ningún archivo de `features/projects` importa de `features/clients`, salvo tipos.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Tras `npx prisma db seed`, `project` tiene 8 filas, `project_milestone` 4 y `project_activity` 10 (3 + 7). Ejecutarlo otra vez deja las mismas filas.
- [x] El mismo día del seed, `/projects` muestra 8 filas, "8 proyectos · 6 activos", los totales 3, 1, 1 y 2, y el chip "Archivados" con 0.
- [x] El mismo día del seed, PRJ-018 muestra "Atrasado 3 días", PRJ-022 "En 4 días" y PRJ-015 "Terminado".
- [x] Antes de cargar, `/projects` muestra "Cargando proyectos…", sin errores de hidratación en consola.
- [x] El mismo día del seed, PRJ-021 muestra "2 de 4 hechos · 2 pendientes", "Vencido hace 2 días" en el tercer hito, "2/4", "Quedan 12 d", "71%" y, en "Historial", "Hito «MVP» completado" primero y "Proyecto creado por Martín Vidal" al final.
- [x] El alta muestra `PRJ-026`.
- [x] "Crear proyecto" con un alta completa de "Migración a la nube" para Andrea Valdés redirige a `/projects/<uuid>?created=1` con "Proyecto PRJ-026 «Migración a la nube» creado para Andrea Valdés (Andes Logística SpA)…". Al recargar `/projects`, aparece y el resumen dice "9 proyectos · 7 activos".
- [x] Tras ese alta, elegir a Andrea Valdés en otra alta muestra "Andes Logística SpA · Decisor · 2 proyectos con este contacto".
- [x] Un alta con el nombre "portal de pacientes" muestra "Ya existe un proyecto con ese nombre." y no llama al servidor.
- [x] Un nombre de 41 caracteres, una descripción de 1001 o un motivo de 151 muestran "Máximo 40 caracteres.", "Máximo 1000 caracteres." o "Máximo 150 caracteres." y no llaman al servidor.
- [x] Con 50 hitos, "Añadir hito" queda `disabled`. Enviar 51 hitos a `updateProject` desde DevTools devuelve un error de campo y la base no cambia.
- [x] Enviar a `createProject` desde DevTools el estado "Completado" o la prioridad "Urgente" devuelve un error de campo y la base no cambia.
- [x] Un hito con nombre y sin fecha muestra "Indica la fecha del hito."; uno sin nombre ni fecha se descarta al guardar.
- [x] En PRJ-021, elegir "Completado", pulsar "Marcar todos como hechos" y guardar añade, en este orden, "Estado: En curso → Completado · ahora", "Hito «Descarga de facturas e integración con el ERP» completado · ahora" y "Hito «Pruebas con usuarios y paso a producción» completado · ahora". Al recargar, se conservan.
- [x] En PRJ-022, "+1 semana" con el motivo "cambio de alcance" y guardar muestra "Cambios guardados (1)." y añade "Término movido +7 días · motivo: cambio de alcance · ahora". Al recargar, el término es el nuevo.
- [x] Cambiar la prioridad de PRJ-024 y guardar muestra "Cambios guardados (1)." sin añadir entradas al historial.
- [x] Archivar PRJ-019 muestra "Proyecto archivado.", la etiqueta "Archivado" y la entrada "Proyecto archivado". En `/projects` no aparece, el resumen dice "7 proyectos · 5 activos" y el chip "Archivados" muestra 1.
- [x] Con el chip "Archivados" pulsado, el listado muestra solo PRJ-019 con la etiqueta "Archivado"; sin archivados muestra "Sin proyectos archivados.".
- [x] Restaurar PRJ-019 muestra "Proyecto restaurado.", añade la entrada "Proyecto restaurado" y lo devuelve al listado.
- [x] Con Benjamín Araya archivado en `/clients`, el alta no lo ofrece y la edición de PRJ-019 lo muestra con "(archivado)" y deja guardar. Enviar a `createProject` su UUID desde DevTools devuelve "Ese contacto está archivado.".
- [x] Un proyecto cuyo contacto se eliminó en `/clients` muestra "Sin contacto" en el listado y en la edición, y guardarlo sin elegir contacto muestra el error de cliente.
- [x] Eliminar "Migración a la nube" muestra el aviso y el bloqueo del SPEC 05; al recargar `/projects` no está, y `project_milestone` y `project_activity` no tienen filas suyas.
- [x] `/projects/not-found` y `/projects/00000000-0000-0000-0000-000000000000` muestran la página de proyecto no encontrado.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/projects` muestra "No pudimos cargar los proyectos." con "Reintentar", sin la URL.
- [x] Con la base caída tras cargar la edición, "Guardar cambios" muestra "No pudimos guardar los cambios. Inténtalo de nuevo." y conserva lo escrito.
- [x] `/tickets?project=<uuid de PRJ-021>` sigue mostrando 3 filas, y `/tickets`, `/services` y `/dashboard` siguen mostrando los proyectos de `data/projects.ts`.
- [x] Con Playwright, `/projects`, `/projects/new` y `/projects/[id]` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.

## Decisiones

- **Sí:** las pantallas de proyectos eligen y muestran los contactos de la base. Un contacto creado en `/clients` se puede asignar, y "Sin contacto" refleja `deleteClient`; lo eligió el usuario.
- **No:** seguir con `data/clients.ts` en proyectos. Un contacto nuevo no se podría asignar.
- **Sí:** `app/projects` lee `listClients()` y pasa la lista. `features/projects` sigue sin importar de `features/clients` más que tipos.
- **Sí:** `data/projects.ts` conserva los desfases y el seed los convierte en fechas el día que se ejecuta. Re-sembrar restablece "Atrasado 3 días" y los criterios del SPEC 05; lo eligió el usuario.
- **No:** fechas fijas como en el SPEC 16. Los textos relativos de los ejemplos envejecerían.
- **Sí:** `number_project` autoincremental, como `tickets.number_ticket`, y el alta muestra el siguiente número orientativo. Lo eligió el usuario.
- **No:** columna `code` de texto. Calcular el siguiente y evitar colisiones sería trabajo del servidor.
- **Sí:** nombre único con 40 caracteres, comparado con `normalizeText` y contando los archivados, y descripción ampliada a 1000. La base ya lo exigía; lo eligió el usuario.
- **No:** quitar `@unique` y ampliar el nombre a 100.
- **Sí:** historial de creación, estado, término, hitos completados, archivado y restauración. Son los hechos que la plantilla muestra; lo eligió el usuario.
- **No:** entradas por cualquier cambio ("Cambiaste el nombre y la prioridad"). Llenaría el panel de ruido.
- **Sí:** textos impersonales ("Proyecto archivado", "Estado: …"). Siguen el estilo de las entradas de la plantilla de proyectos, distinto del de clientes.
- **Sí:** tabla `project_milestone` que se borra y recrea al guardar. Es lo más simple y nada referencia un hito; lo eligió el usuario.
- **No:** actualizar hitos por id ni columna JSON. Más código o ninguna validación de la base.
- **Sí:** hitos completados detectados por nombre contra lo guardado. Sin IDs estables, el nombre es la referencia que ve el usuario.
- **Sí:** hito 100, motivo 150 y hasta 50 hitos. Los textos del historial caben en 255; el usuario subió el tope de 20 a 50.
- **Sí:** hito vacío descartado; hito a medias con error. Un renglón en blanco no debe impedir guardar, pero la base exige nombre y fecha.
- **Sí:** `archived_at` y chip "Archivados", como en clientes. Lo eligió el usuario.
- **Sí:** el selector solo ofrece contactos activos, salvo el ya guardado, y el servidor lo comprueba. Lo eligió el usuario.
- **Sí:** "Sin contacto" para `id_client` nulo y contacto obligatorio al guardar. No cambia `deleteClient`; lo eligió el usuario.
- **No:** bloquear la eliminación de clientes con proyectos. Reabre el SPEC 16, ya implementado.
- **Sí:** "Crear proyecto" redirige a la edición con `?created=1`. Evita un duplicado por doble envío; lo eligió el usuario.
- **Sí:** `deleteProject` pone a `NULL` las referencias de `tickets` y `services` y borra hitos e historial en una transacción. Mismo patrón que `deleteClient`; lo eligió el usuario.
- **Sí:** el historial conserva el formato relativo ("ahora" o fecha), calculado en el navegador. La pantalla no cambia respecto al SPEC 05; lo eligió el usuario.
- **Sí:** el listado espera a `useToday`. Atrasado y próximo ya no son desfases guardados.
- **Sí:** tickets, servicios y dashboard siguen con `data/projects.ts` mediante `sample-utils.ts`. Conectarlos toca tres dominios más; lo eligió el usuario.
- **Sí:** `sample-utils.ts` separado de `utils.ts`. Así `utils.ts` no importa `data/` y los otros dominios solo cambian el import.
- **Sí:** lectura dinámica con `Suspense` y `connection()`, sin `"use cache"`. Mismo motivo que el SPEC 12: la build no necesita la base.
- **Sí:** solo local y preview, sin comprobar sesión. Mismo criterio que el SPEC 12.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Las Server Actions aceptan llamadas de cualquiera, incluido `deleteProject` con cualquier UUID. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. |
| `project` tiene filas en alguna rama y `state` o `priority` `NOT NULL` fallan. | El paso 1 cuenta las filas antes de migrar, en ensayo y antes del `migrate deploy` en la principal. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| El seed usa la fecha UTC y `useToday` la local: de noche en Chile, los desfases salen corridos un día. | Se acepta; los criterios se comprueban de día. Se corrige cuando Regional se aplique a las fechas. |
| Sin re-sembrar, los ejemplos envejecen y dejan de mostrar "Atrasado 3 días". | Los criterios dicen "el mismo día del seed"; re-sembrar los restablece. |
| El código orientativo del alta no coincide con el real si se eliminó el último proyecto o hay dos altas a la vez. | El aviso tras guardar usa el código real; el del alta se presenta como el siguiente previsto. |
| Renombrar un hito y marcarlo hecho en el mismo guardado escribe su entrada aunque ya estuviera hecho con otro nombre. | Se acepta: la referencia es el nombre. |
| Un proyecto nuevo no aparece en tickets, servicios ni dashboard, y "Ver todos" muestra el listado normal. | Está documentado en "Diferencias" y en `CLAUDE.md`; se resuelve en los specs de backend de esos módulos. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer; compilar sin `DATABASE_URL` al cerrar el paso 5. |
| Cambiar los imports de tickets, servicios y dashboard rompe sus pantallas. | El paso 2 solo mueve funciones y tipos, sin cambios de comportamiento; compilar y revisar `/tickets`, `/services` y `/dashboard`. |
| Repetir el seed borra los cambios hechos desde la app a los 8 proyectos de ejemplo, a sus hitos y a su historial. | Es el comportamiento buscado para tener un estado conocido; lo dice este spec y `CLAUDE.md`. |

## Qué **no** está en este spec

- Proyectos de la base en tickets, servicios y dashboard.
- Tickets por proyecto desde la base.
- Historial de cambios de nombre, contacto, descripción, prioridad o inicio, y autor de cada entrada.
- IDs de hito estables.
- "Deshacer" tras eliminar y menú "⋯".
- Panel de proyectos en clientes y altas cruzadas entre clientes, proyectos y tickets.
- Cambios en `deleteClient`.
- Autenticación real y comprobación de sesión en las acciones.
- Retirar `data/projects.ts`.
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
