# SPEC 19 — Dashboard sobre la base

> **Estado:** Implementado
> **Depende de:** SPEC 10, SPEC 16, SPEC 17, SPEC 18
> **Fecha:** 2026-12-02
> **Objetivo:** Que `/dashboard` calcule sus bloques con los clientes, proyectos y tickets de Neon, y que los servicios de ejemplo tomen su empresa de los clientes de la base.

## Por qué existe este spec

El dashboard del SPEC 10 calcula todo de `data/`: proyectos de `data/projects.ts` (mediante `features/projects/sample-utils.ts`), tickets de `data/tickets.ts`, servicios de `data/services.ts` y, a través de ellos, clientes de `data/clients.ts`.
Clientes (SPEC 16), proyectos (SPEC 17) y tickets (SPEC 18) ya se leen y guardan en Neon.
Hoy un proyecto atrasado, un ticket urgente o un cambio de empresa hecho en la app no aparece en la portada, y sus cifras no cuadran con `/projects` ni `/tickets`.

Servicios no tiene backend: el modelo `services` de Prisma no tiene estado, periodo, renovación automática ni cargos.
Este spec no lo crea. Los servicios siguen saliendo de `data/services.ts`, pero su empresa se busca en los clientes de la base, que comparten los UUID de `data/clients.ts`.

Este spec no añade consultas, acciones ni migraciones: reutiliza `listClients()`, `listProjects()` y `listTickets()`.
`features/dashboard` sigue sin importar `lib/db`.

## Alcance

**Incluye:**

- `app/dashboard/page.tsx` lee `listClients()`, `listProjects()` y `listTickets()` con `await connection()` dentro de `<Suspense>` ("Cargando dashboard…") y pasa las listas a `DashboardView`.
- `app/dashboard/error.tsx` con "Reintentar".
- Las utilidades de `features/dashboard/utils.ts` reciben las listas (`clients`, `projects`, `tickets`) y `today` y `now`, en vez de importar `data/`.
- Proyectos y tickets con los tipos de la base (`Project`, `Ticket`): plazos con `endDate` y `dueDate` sobre `today`, "abierto hace" con `createdAt` sobre `now`, y "reciente" con `updatedAt`.
- Los proyectos archivados no cuentan como activos ni generan avisos.
- La empresa de proyectos y servicios sale de los clientes de la base, con "Sin contacto" si el contacto se eliminó.
- La pantalla espera a `useToday`, `useNow` y `useCurrentHour`.
- Quitar de `features/projects/sample-utils.ts` lo que solo usaba el dashboard (`isOverdue` y `getProjectContacts`) y actualizar los comentarios de `SampleTicket` y `features/tickets/utils.ts` que mencionan el dashboard.
- Actualizar `CLAUDE.md`.

**Fuera de alcance:**

- Backend de servicios: `data/services.ts`, `features/services` y `/services` no cambian. Un servicio creado en `/services` sigue sin guardarse ni aparecer en el dashboard.
- Consultas de agregados en SQL o un `features/dashboard/queries.ts`.
- Cambios en `prisma/` (esquema, migraciones y seed).
- Cambios en `data/`: `data/clients.ts`, `data/projects.ts` y `data/tickets.ts` se quedan para el seed y servicios.
- Cambios en los textos, el diseño o las reglas del SPEC 10, salvo la exclusión de archivados.
- Saludo con el usuario que inició sesión: sigue "Martín Vidal" fijo, hasta el spec de autenticación.
- Guardar los avisos resueltos, registrar cobros o renovaciones desde el dashboard.
- Comprobar la sesión: el dashboard solo lee, pero sigue sin autenticación.

## Modelo de datos

No hay tablas, migraciones ni tipos nuevos.
`AttentionItem`, `AttentionKind` y `RenewalRange` (`features/dashboard/types/dashboard.ts`) y las constantes de `features/dashboard/constants.ts` no cambian.

### Datos que recibe la pantalla

`DashboardView` recibe:

```ts
interface DashboardViewProps {
  clients: Client[]; // listClients(): también los archivados
  projects: Project[]; // listProjects(): también los archivados, con hitos
  tickets: Ticket[]; // listTickets()
}
```

`Dashboard` pasa a las utilidades esas listas, `today` (`useToday`) y `now` (`useNow`).
Los servicios siguen importándose de `data/services.ts` dentro de `features/dashboard/utils.ts`.

### Definiciones

Sustituyen a las de la tabla "Definiciones" del SPEC 10:

| Término | Regla |
|---|---|
| Ticket sin cerrar | `status !== "Cerrado"` |
| Ticket de prioridad alta | `priority` es `Alta` o `Urgente` |
| Ticket reciente | `updatedAt` más reciente |
| Ticket abierto hace | `formatHoursAgo(getHoursSince(createdAt, now))` |
| Días hasta el vencimiento de un ticket | `getDaysUntil(dueDate, today)`; `null` si `dueDate` es `""` |
| Proyecto activo | `archivedAt === null` y `status !== "Completado"` |
| Días hasta el término | `getDaysUntil(endDate, today)` |
| Proyecto atrasado | activo e `isOverdue(project, today)` de `features/projects/utils` |
| Avance de un proyecto | hitos con `done` sobre el total; 0 % sin hitos |
| Código del proyecto de un ticket | `projects.find(({ id }) => id === projectId)?.code`, también si está archivado; nada si `projectId` es nulo |
| Empresa de un proyecto o servicio | `getProjectCompany(clients, { clientId })` de `features/projects/utils`, o "Sin contacto" si da `""` |
| Ingreso mensual | `getServicesSummary(services)`, sin cambios |
| Cobro pendiente | cargo con `paidDay === null` de un servicio no `Cancelado`, sin cambios |

- Un contacto archivado sigue dando su empresa.
- Los tickets abiertos de un proyecto atrasado se cuentan con `getTicketsByProject(tickets, project.id)`, también si su solicitante está archivado o eliminado.
- En "Ingreso recurrente por cliente", los servicios cuyo contacto no está en la base se agrupan en la fila "Sin contacto".
- "Proyectos activos" ordena por días hasta el término ascendente; "Tickets sin cerrar" lista los 5 con `updatedAt` más reciente.

### Utilidades

En `features/dashboard/utils.ts`:

- Se eliminan los `import` de `data/projects`, `data/tickets` y `features/projects/sample-utils`, y el tipo `SampleTicket`.
- `isOpenTicket`, `isHighPriority` y `isActiveProject` pasan a `Ticket` y `Project` (`isActiveProject` comprueba también `archivedAt`).
- `getTicketOpenedText(ticket, now)` usa `createdAt`.
- Una utilidad propia `getCompany(clients, { clientId })` devuelve la empresa o "Sin contacto"; la usan proyectos y servicios. `getServiceCompany` de `features/services` deja de usarse en el dashboard.
- Las funciones exportadas reciben lo que necesitan:
  - `getDashboardKpis(projects, tickets, today)`.
  - `getAttentionItems(clients, projects, tickets, today, now)`.
  - `getActiveProjects(clients, projects, today)`.
  - `getRevenueByCompany(clients)`.
  - `getTicketStatusCounts(tickets)`.
  - `getRecentTickets(projects, tickets, now)`.
  - `getRenewals(clients, range)`.
- `getPendingCharges`, `getGreeting`, `formatLongDate` y `formatRelativeDays` no cambian.

`RenewalsTimeline` recibe `clients` para llamar a `getRenewals`.
`features/dashboard` puede importar tipos de `features/clients`, además de lo que ya importaba de proyectos, servicios y tickets.

## Comportamiento

### Lectura y carga

- `app/dashboard/page.tsx` envuelve un componente `DashboardData` en `<Suspense>` con el fallback "Cargando dashboard…" en `.crm-content`, igual que el estado de carga actual.
- `DashboardData` hace `await connection()` y `Promise.all` de las tres consultas, sin `generateStaticParams` ni caché propia. `npm run build` no necesita la base.
- `DashboardView` sigue mostrando "Cargando dashboard…" mientras `useToday`, `useNow` o `useCurrentHour` sean nulos, y conserva `bfcacheId` como `key`.
- `/dashboard` sigue siendo Partial Prerender (◐).

### Datos al día

- Las acciones de clientes, proyectos y tickets ya llaman a `revalidatePath` de su ruta con `"layout"`; no revalidan `/dashboard`.
- Con `cacheComponents`, `DashboardData` lee la base en cada petición, así que entrar en `/dashboard` por el menú tras guardar muestra los datos nuevos. Si en la implementación el Router Cache del cliente mostrara datos viejos al volver, el paso 2 lo comprueba y se documenta la solución en este spec antes de seguir.

### Fallos de la base

`app/dashboard/error.tsx` (cliente) muestra el `h1` "Dashboard", sin miga de pan, y un `Alert` `danger` "No pudimos cargar el dashboard." con el botón "Reintentar" (`retry()`), como `app/tickets/error.tsx`.
No muestra `error.message`.

### Lo que no cambia

Textos, colores, disposición, orden de los avisos, límite de 6, "y N avisos más", casillas, selector de renovaciones, accesos rápidos, saludo fijo y accesibilidad son los del SPEC 10.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de `connection`, `Suspense` con Cache Components y `error.js`.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon, y sembrando de día.

1. **Pasar las listas a la pantalla.** `DashboardView` recibe `clients`, `projects` y `tickets` y espera a `useNow`. `app/dashboard/page.tsx` las lee con `connection()` dentro de `<Suspense>`, y se crea `app/dashboard/error.tsx`. Las utilidades todavía ignoran las listas: el dashboard muestra lo mismo que antes.
2. **Conectar proyectos.** `isActiveProject` con archivados, `getCompany`, y `getDashboardKpis`, los avisos de proyectos atrasados y que terminan pronto y `getActiveProjects` sobre `projects` y `today`. Comprobar con Playwright que archivar un proyecto en `/projects` y volver al dashboard por el menú lo quita.
3. **Conectar tickets.** `isOpenTicket`, `isHighPriority`, `getTicketOpenedText` y la cuenta de tickets de los proyectos atrasados sobre `tickets`; los avisos de tickets, `getTicketStatusCounts` y `getRecentTickets` con `updatedAt`, `createdAt`, `dueDate`, `today` y `now`. Ya no se importan `data/projects`, `data/tickets` ni `sample-utils`.
4. **Conectar la empresa de los servicios.** `getRevenueByCompany`, los avisos de cobros y renovaciones y `getRenewals` usan `getCompany(clients, service)`; `RenewalsTimeline` recibe `clients`.
5. **Limpiar lo huérfano.** Quitar `isOverdue` y `getProjectContacts` de `features/projects/sample-utils.ts` tras comprobar con una búsqueda que nada más los usa, y actualizar los comentarios de `SampleTicket` (`features/tickets/types/ticket.ts`) y de `features/tickets/utils.ts` que nombran el dashboard.
6. **Actualizar `CLAUDE.md`.** El dashboard lee clientes, proyectos y tickets de Neon y servicios de `data/services.ts`; `data/tickets.ts` queda solo para el seed; `sample-utils` queda solo para servicios; `features/dashboard` importa tipos de `features/clients`; `/dashboard` tiene `error.tsx`. Es un archivo local, sin rastrear en git.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `prisma/` y `data/` no cambian.
- [x] Ningún archivo de `features/dashboard` ni de `app/dashboard` importa `lib/db`, `@prisma/client`, `data/clients`, `data/projects`, `data/tickets` ni `features/projects/sample-utils`, ni contiene `"use server"`. Solo `features/dashboard/utils.ts` importa `data/services`.
- [x] `features/dashboard` solo importa tipos de `features/clients`.
- [x] `features/projects/sample-utils.ts` ya no exporta `isOverdue` ni `getProjectContacts`, y solo lo importa `features/services/utils.ts`.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Antes de cargar se ve "Cargando dashboard…", sin errores de hidratación en consola.
- [x] Justo después de `npx prisma db seed` en la rama de ensayo, sembrando de día, los indicadores muestran $718.250 con "Margen $616.671 · 86%", $35.000 con "1 cobro pendiente", 9 con "4 abiertos · 4 de prioridad alta" y 6 con "1 atrasado".
- [x] Justo después del seed, "Necesita tu atención" muestra PRJ-018, #T-1042, #T-1046, el cobro de $35.000, #T-1048 y #T-1050 en ese orden, y "y 3 avisos más".
- [x] Justo después del seed, "Proyectos activos" lista PRJ-018, PRJ-022, PRJ-021, PRJ-019, PRJ-024 y PRJ-025 en ese orden, y PRJ-018 dice "Atrasado 3 días" en rojo.
- [x] Justo después del seed, "Tickets sin cerrar" muestra Abierto 4, En curso 3 y En espera 2, y 5 tickets; "Próximas renovaciones" muestra 8 servicios con 30 días y 3 con 7.
- [x] Un ticket nuevo de prioridad Urgente creado en `/tickets/new` aparece, al entrar en `/dashboard` por el menú, en "Necesita tu atención" (si cabe en los 6) o en la cuenta de "y N avisos más", en el indicador de tickets y primero en la lista de "Tickets sin cerrar".
- [x] Cerrar ese ticket lo quita del indicador, de los avisos y de "Tickets sin cerrar".
- [x] Archivar PRJ-018 en `/projects` lo quita de "Proyectos activos" y de los avisos, y el indicador pasa a 5 con "Ninguno atrasado". Restaurarlo lo devuelve.
- [x] Cambiar en `/clients` la empresa del contacto de un servicio cambia el nombre de la empresa en "Ingreso recurrente por cliente" y en "Próximas renovaciones".
- [x] Eliminar en `/clients` un contacto con servicios hace que esos servicios aparezcan con "Sin contacto" en los bloques de servicios, y sus proyectos en "Proyectos activos" con "Sin contacto".
- [x] Con la base inaccesible (por ejemplo, `DATABASE_URL` con un host inválido), `/dashboard` muestra "No pudimos cargar el dashboard." con "Reintentar", sin detalles de la base.
- [x] Con Playwright, `/dashboard` no tiene errores en consola ni desborda en horizontal a 1440 px y 390 px, en claro y en oscuro.
- [x] Tras las pruebas, repetir `npx prisma db seed` en la rama de ensayo deja los datos de ejemplo como al principio.

## Decisiones

- **Sí:** servicios siguen de `data/services.ts`, con la empresa de los clientes de la base. El modelo `services` no tiene lo que usa el dashboard y su backend merece su propio spec; lo eligió el usuario.
- **No:** el backend de servicios en este spec. Tocaría 4 dominios y una migración grande.
- **No:** hacer primero el backend de servicios. El dashboard ya puede reflejar clientes, proyectos y tickets reales; lo eligió el usuario.
- **Sí:** leer con las consultas existentes y calcular con las utilidades, como `/tickets`. Una sola regla por cálculo, compartida con las demás pantallas; lo eligió el usuario.
- **No:** un `features/dashboard/queries.ts` con agregados SQL. Duplicaría las reglas de atrasado, prioridad alta y avance.
- **Sí:** ignorar los proyectos archivados. Coincide con el resumen de `/projects`; lo eligió el usuario.
- **Sí:** los tickets cuentan aunque su proyecto esté archivado, y muestran su código. Un ticket urgente sigue siendo urgente.
- **Sí:** "reciente" por `updatedAt` y "abierto hace" por `createdAt` con `useNow`, como `/tickets`. Lo eligió el usuario.
- **Sí:** la empresa de servicios y proyectos con `getProjectCompany(clients, …)` y "Sin contacto". Mismo texto que `/projects` y `/tickets`; lo eligió el usuario.
- **No:** seguir con `getServiceCompany` de `features/services`. Mezclaría empresas de ejemplo y de la base en la misma pantalla.
- **Sí:** quitar `isOverdue` y `getProjectContacts` de `sample-utils`. Quedan sin uso; lo eligió el usuario.
- **No:** retirar `data/tickets.ts`, `data/projects.ts` o `data/clients.ts`. Los usan el seed y servicios.
- **Sí:** saludo fijo "Martín Vidal". Igual que `CURRENT_USER_ID` y la tarjeta del menú; lo eligió el usuario.
- **Sí:** cifras del SPEC 10 justo después del seed como criterio, más pruebas de cambios en la base. Comprueba que nada cambió y que el dashboard sigue a la base; lo eligió el usuario.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Sembrar de noche en Chile desplaza las fechas un día y las cifras no cuadran con el SPEC 10. | Sembrar de día, como indica `CLAUDE.md`. |
| Volver al dashboard muestra datos viejos por el Router Cache. | El paso 2 lo comprueba con Playwright; si pasa, se corrige y se documenta antes de seguir. |
| Probar contra la base principal borra o cambia datos reales. | Usar `.env.ensayo` comprobando su host, y volver a sembrar al terminar. |
| Leer tres listas completas en cada visita se vuelve lento con muchos datos. | Hoy son decenas de filas; los agregados en SQL quedan para un spec propio si hace falta. |
| `getDaysUntil` con fechas DATE y `today` local da un día de diferencia. | Ambos son `"AAAA-MM-DD"`, como en `/projects` y `/tickets`; los criterios del seed lo detectan. |
| Activity deja ocultos los bloques de pantallas visitadas y las pruebas leen el dashboard anterior. | En Playwright, buscar solo elementos visibles. |

## Qué **no** está en este spec

- Backend de servicios y cualquier cambio en `/services`.
- Consultas de agregados en SQL.
- Cambios en `prisma/` o `data/`.
- Saludo con el usuario que inició sesión y autenticación.
- Guardar avisos resueltos o registrar cobros y renovaciones.
- Cambios en los textos y el diseño del SPEC 10.

Cada uno de estos puntos, si se aborda, va en su propio spec.
