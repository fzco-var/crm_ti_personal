# SPEC 20 — Backend de servicios

> **Estado:** Implementado
> **Depende de:** SPEC 06, SPEC 12, SPEC 16, SPEC 17, SPEC 19
> **Fecha:** 2026-12-03
> **Objetivo:** Que `/services`, `/services/new`, `/services/[id]` y los bloques de servicios de `/dashboard` lean y guarden los servicios, sus cobros y su historial en Neon mediante Prisma y Server Actions validadas con Zod.

## Por qué existe este spec

Las tres pantallas del SPEC 06 leen `data/services.ts`, y sus contactos y proyectos salen de `data/clients.ts` y `data/projects.ts` mediante `features/projects/sample-utils.ts`.
Hoy un servicio creado, editado, renovado, cancelado o eliminado no sobrevive a una recarga, y un contacto o proyecto creado en la base no se puede asignar a un servicio.

El dashboard (SPEC 19) ya lee clientes, proyectos y tickets de Neon, pero sus servicios siguen saliendo de `data/services.ts`.

El modelo `services` existe desde `0_init`, pero no cubre lo que muestran las pantallas:

- No tiene tipo, proveedor, periodicidad, renovación automática, estado, notas, creación, último día ni motivo de baja.
- `expiration_days` (los días de aviso) es texto.
- No hay tabla de cobros ni de historial.

Clientes (SPEC 16) y proyectos (SPEC 17) ya están en Neon con los mismos UUID que `data/clients.ts` y `data/projects.ts`.
`deleteClient` y `deleteProject` ya ponen en `NULL` `services.id_client` e `id_project`.

Además de conectar la base, este spec amplía la edición del SPEC 06: un historial de lo que pasó con el servicio, cobros que se pueden desmarcar y corregir, y contacto y tipo editables.

Las Server Actions de este spec tampoco comprueban la sesión.
Valen las mismas restricciones del SPEC 12: solo local y preview, hasta el spec de autenticación.

Este spec extiende a `features/services` la excepción del SPEC 12 de importar `lib/db` y usar `"use server"`.

## Alcance

**Incluye:**

- Migración `12_service_backend`: columnas nuevas en `services`, `expiration_days` como `SmallInt` y las tablas `service_charge` y `service_activity`.
- `prisma/seed.ts` restablece los 11 servicios de `data/services.ts`, sus 4 cobros y su historial, convirtiendo sus desfases en fechas al ejecutarse.
- Tipos `SampleService` y `SampleServiceCharge` para `data/services.ts`, que solo usa el seed.
- Tipo `Service` con fechas reales y cobros, tipo `ServiceActivity`, y utilidades de `features/services/utils.ts` que reciben las listas de servicios, clientes y proyectos y `today`.
- Esquemas Zod 4 compartidos por el cliente y el servidor, en `features/services/schemas.ts`.
- Lecturas en `features/services/queries.ts` y escrituras en `features/services/actions/index.ts` (se importan desde `@/features/services/actions`).
- `/services`, `/services/new` y `/services/[id]` leen servicios, proyectos y clientes de la base en cada petición, dentro de `Suspense`.
- Alta, edición (incluida la cancelación), "Registrar renovación" con "Deshacer", "Marcar pagado" y eliminación guardados en la base.
- Historial del servicio: las acciones escriben entradas en `service_activity` y la edición las muestra en una tarjeta "Historial".
- Cobros: "Desmarcar" devuelve un cobro pagado a pendiente, y "Editar" corrige su monto y su costo.
- Edición: el contacto y el tipo se pueden cambiar, también en un servicio sin contacto.
- Selectores de contacto y proyecto con solo los no archivados, más el ya guardado.
- Servicios sin contacto ("Sin contacto") y sin proyecto ("Sin proyecto").
- Comprobación en el servidor de que el proyecto sea de la empresa del contacto, del nombre repetido en la empresa y de Mantención con proveedor "Tú" y costo 0.
- Límites de largo y de monto, con `maxLength` y mensajes.
- `/dashboard` lee `listServices()`: indicadores, avisos de cobros y renovaciones, "Ingreso recurrente por cliente" y "Próximas renovaciones" salen de la base.
- Eliminar `features/projects/sample-utils.ts`, que queda sin uso.

**Fuera de alcance:**

- Crear o borrar cobros desde la app: ni a mano ni al renovar. Solo el seed crea cobros.
- Corregir el periodo o la fecha de pago de un cobro.
- Autor de las entradas del historial: no se guarda.
- Editar o borrar entradas del historial.
- Paneles de servicios en `/clients/[id]` y `/projects/[id]`.
- Alta de servicio desde un cliente o un proyecto (`?client=`, `?project=`).
- Avisos reales de renovación (correo, notificaciones) y cobros o renovaciones automáticos.
- Cambios en `deleteClient`, `deleteProject` o `deleteUser`.
- Autenticación real y comprobación de sesión en las Server Actions.
- Retirar `data/services.ts`, `data/clients.ts` o `data/projects.ts`: los usa el seed.
- Cambios en los textos y el diseño del SPEC 06 y del SPEC 10, salvo lo que añade este spec.
- Desplegar en producción pública.

## Modelo de datos

### Migración `12_service_backend`

Modelos tras la migración (los campos sin comentario no cambian):

```prisma
model services {
  id_services      String             @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  name_services    String             @db.VarChar(100)
  type_service     String             @db.VarChar(30) // nuevo; ServiceType
  provider         String             @db.VarChar(60) // nuevo; "Tú" en Mantención
  id_client        String?            @db.Uuid
  id_project       String?            @db.Uuid
  period           String             @db.VarChar(5) // nuevo; "mes" | "año"
  charge_client    Int                // CLP por periodo
  cost             Int                // CLP por periodo
  date_renovation  DateTime           @db.Date
  expiration_days  Int                @db.SmallInt // antes VarChar; ServiceNoticeDays
  auto_renew       Boolean            @default(true) // nuevo
  state            String             @db.VarChar(20) // nuevo; ServiceStatus
  notes            String?            @db.VarChar(1000) // nuevo; NULL es ""
  end_date         DateTime?          @db.Date // nuevo; solo si está "Cancelado"
  cancel_reason    String?            @db.VarChar(150) // nuevo; solo si está "Cancelado"
  created_at       DateTime           @default(now()) @db.Timestamp(6) // nuevo
  client           client?            @relation(fields: [id_client], references: [id_client], onDelete: NoAction, onUpdate: NoAction)
  project          project?           @relation(fields: [id_project], references: [id_project], onDelete: NoAction, onUpdate: NoAction)
  service_charge   service_charge[]
  service_activity service_activity[]
}

// Un cobro al cliente por periodo.
model service_charge {
  id_charge   String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_services String    @db.Uuid
  period      DateTime  @db.Date // primer día del mes: "2026-11-01"
  amount      Int       // CLP cobrado al cliente ese periodo
  cost        Int       // CLP pagado al proveedor ese periodo
  paid_at     DateTime? @db.Date // NULL es pendiente
  services    services  @relation(fields: [id_services], references: [id_services], onDelete: NoAction, onUpdate: NoAction)

  @@unique([id_services, period])
}

// Una entrada de la tarjeta "Historial" por fila.
model service_activity {
  id_activity String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_services String   @db.Uuid
  action      String   @db.VarChar(20) // ServiceActivityAction
  text        String   @db.VarChar(255)
  created_at  DateTime @default(now()) @db.Timestamp(6)
  services    services @relation(fields: [id_services], references: [id_services], onDelete: NoAction, onUpdate: NoAction)

  @@index([id_services, created_at])
}
```

- Los nombres de las columnas existentes no cambian.
- `type_service`, `provider`, `period` y `state` son `NOT NULL` sin valor por defecto. La migración solo funciona con `services` vacía; el paso 1 lo comprueba antes de aplicarla.
- La base no valida que tipo, periodicidad, estado, días de aviso y `action` sean valores conocidos: lo hace Zod o la acción antes de escribir.
- `notes` y `cancel_reason` vacíos se guardan como `NULL`. Las consultas devuelven `NULL` como `""`.
- `end_date` y `cancel_reason` solo tienen valor con `state = "Cancelado"`. Lo garantizan las acciones, no la base.
- El historial no guarda autor ni tiene relación con `client`, así que `deleteClient` no cambia.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/12_service_backend/migration.sql`. Si Prisma no sabe convertir `expiration_days` y lo borra y recrea, se acepta: la tabla está vacía.

### Tipos

`features/services/types/service.ts`:

```ts
// ServiceType, ServiceStatus, ServicePeriod y ServiceNoticeDays no cambian.

export interface ServiceCharge {
  id: string; // UUID
  period: string; // "2026-11-01", primer día del mes
  amount: number;
  cost: number;
  paidAt: string | null; // "2026-11-03"; null es pendiente
}

// Servicio de la base, tal como lo recibe el frontend.
export interface Service {
  id: string; // UUID
  name: string;
  type: ServiceType;
  provider: string;
  clientId: string | null; // null tras eliminar el contacto
  projectId: string | null;
  period: ServicePeriod;
  charge: number;
  cost: number;
  renewDate: string; // "2026-12-10"
  noticeDays: ServiceNoticeDays;
  autoRenew: boolean;
  status: ServiceStatus;
  notes: string; // puede ser ""
  createdAt: string; // ISO 8601
  endDate: string; // "" si no está "Cancelado"
  cancelReason: string; // puede ser ""
  charges: ServiceCharge[]; // del periodo más reciente al más antiguo
}

export type ServiceActivityAction =
  | "created"
  | "updated"
  | "paused"
  | "cancelled"
  | "reactivated"
  | "renewed"
  | "renewal_undone"
  | "charge_paid"
  | "charge_unpaid"
  | "charge_edited";

export interface ServiceActivity {
  id: string; // UUID
  action: ServiceActivityAction;
  text: string; // "Servicio cancelado · motivo: …"
  createdAt: string; // ISO 8601
}

// Servicio de data/services.ts: solo el seed.
// Es el `Service` actual del SPEC 06, con desfases.
export interface SampleService { /* … */ }
// `SampleServiceCharge` es el `ServiceCharge` actual del SPEC 06, con `monthsAgo` y `paidDay`.
```

- `ServiceFormValues` no cambia: `clientId` es `""` en un servicio sin contacto, y la edición también usa `type` y `clientId`.
- `data/services.ts` se tipa con `SampleService` y conserva sus datos. Solo lo importa `prisma/seed.ts`.

### Utilidades

`features/services/utils.ts` deja de importar `data/` y `features/projects/sample-utils`.
Las funciones de proyectos que usa servicios salen de `features/projects/utils.ts`, con las listas de la base.

| Antes | Después |
|---|---|
| `findServiceById(id)` | Se quita: la página lee `getServiceById` |
| `getServiceCompany(service)` | `getServiceCompany(clients, service)`; `""` sin contacto |
| `findServiceClient(service)` | `findServiceClient(clients, service)` |
| `getCompanyProjects(clientId)` | `getCompanyProjects(clients, projects, clientId, savedProjectId)` |
| `getServiceProject(service)` | `getServiceProject(projects, service)` |
| `getServiceCompanies(list)` | `getServiceCompanies(clients, list)` |
| `getOtherServices(service)` | `getOtherServices(clients, services, service)` |
| `matchesServiceSearch(service, query)` | `matchesServiceSearch(clients, projects, service, query)` |
| `sortServices(list, sort)` | `sortServices(clients, list, sort)`; la renovación compara `renewDate` |
| `isRenewalOverdue`, `isRenewalSoon`, `getUpcomingRenewals`, `getRenewalText` | Reciben `today` y usan `getDaysUntil(renewDate, today)` |
| `getServicesSummary(list)` | `getServicesSummary(clients, list, today)` |
| `renewService(service)` | `getNextRenewal(service)`: `renewDate` más 30 o 365 días; lo usa el servidor |
| `getChargePeriod(today, monthsAgo)` | `formatMonth(charge.period)` |
| `getSinceText(today, createdDaysAgo)` | `getSinceText(createdAt)`, con la fecha local del navegador |
| `getChargesSummary(charges)` | Igual, con `paidAt` en vez de `paidDay` |
| `toServiceFormValues(service, today)` | `toServiceFormValues(service)`: copia las fechas; `endDate` vacío pasa a ser `renewDate`, y `clientId` nulo, `""` |

- `getCompanyProjects` devuelve los proyectos no archivados cuyo contacto es de la empresa del contacto, más el guardado aunque esté archivado o sea de otra empresa.
- Los contactos del selector son los no archivados, más el guardado aunque esté archivado, con "(archivado)".
- `getServicesSummary` no cuenta "Sin contacto" entre las empresas.
- `findDuplicateService(clients, services, name, clientId, excludeId)` busca un servicio no cancelado de la misma empresa con el mismo nombre, con `normalizeText`. Sin contacto, no busca.
- `getChangedFields(clients, saved, values)` da los campos cambiados, en el orden nombre, tipo, proveedor, contacto, proyecto, periodicidad, cobro, costo, renovación, aviso, renovación automática y notas. Lo usan el resumen de cambios sin guardar y el servidor.
- `getUpdateEntries(clients, projects, saved, values)` arma las entradas del historial de una edición (ver "Historial"). Solo la usa el servidor.
- `getInvalidCreateFields` y `getInvalidEditFields` se sustituyen por los esquemas Zod.

### Esquemas Zod

`features/services/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla | Columna |
|---|---|---|
| `name` | `trim`, 1 a 100 | `name_services` |
| `type` | uno de `SERVICE_TYPES` | `type_service` |
| `provider` | `trim`, 1 a 60 | `provider` |
| `clientId` | UUID (`z.uuid()`); en la edición también `""` | `id_client` |
| `projectId` | `""` o UUID | `id_project` |
| `period` | `"mes"` o `"año"` | `period` |
| `charge` | entero, 1 a 99.999.999 | `charge_client` |
| `cost` | entero, 0 a 99.999.999 | `cost` |
| `renewDate` | fecha `"AAAA-MM-DD"` (`z.iso.date()`) | `date_renovation` |
| `noticeDays` | 3, 7, 15 o 30 | `expiration_days` |
| `autoRenew` | booleano | `auto_renew` |
| `status` | uno de `SERVICE_STATUSES` | `state` |
| `notes` | `trim`, hasta 1000 | `notes` |
| `endDate` | fecha; obligatoria con "Cancelado" | `end_date` |
| `cancelReason` | `trim`, hasta 150 | `cancel_reason` |
| `amount` | entero, 1 a 99.999.999 | `service_charge.amount` |
| `chargeCost` | entero, 0 a 99.999.999 | `service_charge.cost` |
| `id` | UUID | `id_services` o `id_charge` |
| `today` | fecha `"AAAA-MM-DD"` | `paid_at` |

- Los mensajes de nombre, proveedor, cliente, cobro y renovación pasada son los del SPEC 06.
- Los nuevos son "Máximo N caracteres.", "El monto no puede superar $99.999.999.", "Indica el último día.", "Ese contacto ya no existe.", "Ese contacto está archivado.", "Ese proyecto ya no existe.", "Ese proyecto está archivado.", "Ese proyecto no es de la empresa del contacto." y "Ya hay un servicio con ese nombre en <empresa>.".
- El monto de un cobro usa el mensaje de cobro del SPEC 06.
- Los campos de texto llevan `maxLength` con el mismo límite; los de monto aceptan hasta 8 dígitos.
- El alta solo acepta "Activo" y "En pausa": `createServiceSchema` rechaza "Cancelado".
- La renovación pasada solo se comprueba en el alta y en el navegador, con `useToday`. El servidor no la comprueba.
- Los objetos usan `z.strictObject`.
- Esquemas: `serviceFieldsSchema` (los campos comunes, con `type` y `clientId`), `createServiceSchema` (los campos y `createAnother`), `updateServiceSchema` (`id` y los campos, con `endDate` y `cancelReason`), `serviceRenewalSchema` (`id` y `renewDate`), `chargePaidSchema` (`id` y `today`), `chargeAmountsSchema` (`id`, `amount` y `chargeCost`), `chargeIdSchema` y `serviceIdSchema`.
- `getServiceFieldErrors` traduce el resultado de `safeParse` a códigos (`empty`, `tooLong`, `tooHigh`, `invalid`, y fuera del esquema `gone`, `archived`, `otherCompany` y `duplicate`) que traduce cada formulario con `translateServiceErrors` (`features/services/components/service-errors.ts`).
- `getServiceServerCodes` muestra los errores del servidor mientras el campo conserve el valor enviado.

### Acciones

`features/services/actions/index.ts` lleva `"use server"` y exporta:

| Acción | Entrada | Efecto |
|---|---|---|
| `createService` | campos y `createAnother` | Inserta el servicio y la entrada `created`. Sin `createAnother`, redirige a `/services/<id>?created=1`; con él, devuelve el servicio. |
| `updateService` | `id` y campos | Compara con lo guardado. Si nada cambió, devuelve el servicio sin escribir. Si no, lo actualiza, escribe sus entradas y devuelve el servicio y las entradas. |
| `renewService` | `id` | Mueve `date_renovation` con `getNextRenewal` sobre lo guardado y escribe `renewed`. Devuelve el servicio, la fecha anterior y la entrada. |
| `setServiceRenewal` | `id` y `renewDate` | Guarda esa fecha ("Deshacer") y escribe `renewal_undone`. Devuelve el servicio y la entrada. |
| `markChargePaid` | `id` del cobro y `today` | Guarda `paid_at = today` y escribe `charge_paid`. Si ya estaba pagado, devuelve el cobro sin escribir. |
| `unmarkChargePaid` | `id` del cobro | Pone `paid_at = NULL` y escribe `charge_unpaid`. Si ya estaba pendiente, devuelve el cobro sin escribir. |
| `updateCharge` | `id` del cobro, `amount` y `chargeCost` | Guarda monto y costo y escribe `charge_edited`. Si nada cambió, devuelve el cobro sin escribir. |
| `deleteService` | `id` | En una transacción, borra su historial, sus cobros y el servicio. |

Reglas comunes:

- Toda entrada pasa por `safeParse` antes de consultar la base.
- El resultado es `{ ok: true, service?, charge?, entries?, previousRenewDate? }` o `{ ok: false, fieldErrors?, formError? }`.
- Cada escritura y sus entradas del historial van en la misma transacción, con las comprobaciones contra la base.
- `clientId` debe existir en `client` y no estar archivado, salvo si es el ya guardado. Si no, da "Ese contacto ya no existe." o "Ese contacto está archivado.".
- En la edición, `clientId` `""` solo se acepta si el guardado es nulo. Si no, da el error de cliente del SPEC 06.
- `projectId` debe existir en `project` y no estar archivado, salvo si es el ya guardado. Si no, da "Ese proyecto ya no existe." o "Ese proyecto está archivado.".
- Si cambió el proyecto o el contacto, un proyecto elegido debe tener un contacto con la misma `company` que el contacto del servicio. Si no, o si el servicio no tiene contacto y el proyecto cambió, da "Ese proyecto no es de la empresa del contacto.".
- El nombre no puede repetir, con `normalizeText`, el de otro servicio no cancelado de la misma empresa. Si no, da "Ya hay un servicio con ese nombre en <empresa>.". En la edición solo se comprueba si cambió el nombre o el contacto.
- En Mantención, el servidor guarda `provider = "Tú"` y `cost = 0`, sin importar lo enviado. Los cobros no se fuerzan.
- Pasar a "Cancelado" exige `endDate` y guarda `end_date` y `cancel_reason`. Cualquier otro estado los pone en `NULL`.
- Un `id` que no existe da `formError` "Este servicio ya no existe." o "Este cobro ya no existe.".
- Cualquier otro error de la base da `formError` "No pudimos guardar los cambios. Inténtalo de nuevo." y registra `[services] <acción> falló: Prisma <código>`, sin los valores del formulario.
- Tras escribir, `revalidatePath("/services", "layout")`, salvo en `deleteService`, por el mismo motivo que `deleteUser` en el SPEC 12. `/dashboard` no se revalida: lo lee en cada petición.

### Historial

Las entradas son impersonales, sin autor, como en proyectos.
Las fechas y los meses del texto se escriben con el formato del SPEC 06 ("10 ene 2027", "nov 2026").

| `action` | `text` | Cuándo |
|---|---|---|
| `created` | "Servicio creado" | `createService` |
| `updated` | "Cambiaste el cobro ($35.000 → $40.000) y las notas" | `updateService` con campos cambiados, sin contar el estado |
| `paused` | "Servicio pausado" | `updateService` a "En pausa" |
| `cancelled` | "Servicio cancelado · último día: 10 ene 2027 · motivo: …" | `updateService` a "Cancelado"; sin motivo, omite esa parte |
| `reactivated` | "Servicio reactivado" | `updateService` de "En pausa" o "Cancelado" a "Activo" |
| `renewed` | "Renovación registrada: 10 ene 2027" | `renewService` |
| `renewal_undone` | "Renovación deshecha: vuelve al 10 dic 2026" | `setServiceRenewal` |
| `charge_paid` | "Cobro de nov 2026 marcado como pagado" | `markChargePaid` |
| `charge_unpaid` | "Cobro de nov 2026 vuelto a pendiente" | `unmarkChargePaid` |
| `charge_edited` | "Cobro de nov 2026 corregido: $35.000 → $40.000 · costo $19.000 → $21.000" | `updateCharge`; solo nombra lo que cambió |

- `updated` nombra los campos de `getChangedFields` en su orden, unidos por comas e "y". Cobro, costo, tipo y contacto llevan el valor anterior y el nuevo: "el tipo (Hosting e infraestructura → Mantención)", "el contacto (Andrea Valdés → Catalina Morales)". Un contacto eliminado se nombra "Sin contacto".
- Si el texto supera 255 caracteres, se corta a 254 y se añade "…".
- Las entradas de un mismo guardado se muestran de arriba abajo en el orden estado y cambios. El servidor resta un milisegundo por posición a `created_at`.
- La tarjeta muestra todas las entradas, de la más reciente a la más antigua, con la fecha y la hora locales del navegador.

### Consultas

`features/services/queries.ts` importa `server-only` y `lib/db`, y exporta:

- `listServices()`: todos, también los cancelados, con sus cobros, ordenados por `created_at`.
- `getServiceById(id)`: `null` si el `id` no es un UUID válido, sin consultar la base, o si no existe. Usa `cache` de React.
- `listServiceActivity(id)`: las entradas del servicio, de la más reciente a la más antigua.
- Las fechas DATE se devuelven como `"AAAA-MM-DD"` en UTC.
- Las consultas usan `select` explícito.

### Seed

`prisma/seed.ts` añade los servicios después de los tickets y antes de los ajustes, en una transacción:

- Toma como "ahora" el momento en que se ejecuta y como "hoy" su fecha UTC.
- Hace `upsert` completo por UUID de los 11 servicios de `data/services.ts`.
- `date_renovation` es hoy más `renewInDays`. `end_date` es hoy más `endInDays`, o `NULL`.
- `created_at` es ahora menos `createdDaysAgo` días, más su posición en milisegundos.
- `expiration_days` es `noticeDays`; `notes` y `cancel_reason` vacíos son `NULL`.
- Borra y recrea los cobros de esos 11 servicios: 4 filas, todas de "Hosting del portal de clientes".
- El `period` de cada cobro es el primer día del mes de hoy menos `monthsAgo` meses. `paid_at` es el día `paidDay` de ese mes, o `NULL`.
- Borra y recrea el historial de esos 11 servicios: una entrada `created` "Servicio creado" por servicio, con el `created_at` del servicio, y una `cancelled` para "Hosting compartido antiguo", con su último día y su motivo, el día anterior a `end_date` a las 12:00 UTC. 12 entradas.
- Los servicios creados desde la app no se tocan.
- Repetirlo restablece los 11 servicios, sus cobros y su historial, aunque se hayan editado, renovado, pagado o eliminado desde la app, y recalcula sus fechas.

## Comportamiento

### Lectura y carga

- `app/services/page.tsx` lee `listServices()`, `listProjects()` y `listClients()` dentro de `<Suspense>` tras `await connection()`, con "Cargando servicios…" como respaldo.
- `app/services/new/page.tsx` lee lo mismo, con "Cargando servicio…".
- `app/services/[id]/page.tsx` lee `getServiceById(id)`, `listServiceActivity(id)`, `listServices()`, `listProjects()` y `listClients()`, con "Cargando servicio…". Deja de tener `generateStaticParams`. Un `id` inexistente o que no es UUID muestra la página de servicio no encontrado.
- `generateMetadata` de `/services/[id]` sigue el patrón de `/tickets/[id]`.
- Las pantallas siguen mostrando "Cargando…" hasta conocer `useToday`.
- `npm run build` termina sin `DATABASE_URL`.

### Listado

- Un servicio sin contacto muestra "Sin contacto" en la empresa, sin enlace. El filtro de empresa lo ofrece al final.
- Un servicio sin proyecto no muestra código, como hoy.
- "Registrar renovación" llama a `renewService` y queda `disabled` mientras espera. Al responder `ok`, muestra el aviso del SPEC 06 con la fecha devuelta.
- "Deshacer" llama a `setServiceRenewal` con `previousRenewDate`.
- Si una acción falla, la fecha no cambia y se muestra su `formError` en un `Alert` `danger`.
- Al recargar, la renovación registrada se conserva.

### Alta

- El selector de cliente ofrece los contactos no archivados. El proyecto ofrece "Sin proyecto" y los proyectos no archivados de la empresa del contacto.
- La vista previa parte del ingreso mensual de `listServices()`.
- "Guardar servicio" valida en el cliente, incluido el nombre repetido con la lista. Si pasa, llama a `createService`, y los botones quedan `disabled` con "Guardando…" mientras espera.
- Al guardar, redirige a `/services/<id>?created=1`. La edición muestra "Servicio «<nombre>» creado." y lo cierra al cambiar cualquier campo.
- "Guardar y agregar otro" muestra el aviso del SPEC 06, conserva cliente y proyecto, y suma el servicio guardado al ingreso de la vista previa.
- Los errores del servidor se muestran en sus campos. `formError` se muestra en un `Alert` `danger`. Los valores se conservan.

### Edición

- "desde <mes año>" sale de `createdAt`.
- "Guardar cambios" valida en el cliente, llama a `updateService` y queda `disabled` con "Guardando…" mientras espera.
- Al guardar, el servicio devuelto pasa a ser la referencia, se muestra el aviso del SPEC 06 y las entradas nuevas aparecen arriba en "Historial".
- Un servicio sin contacto muestra "Sin contacto" en la cabecera, sin enlace. El proyecto ofrece "Sin proyecto" y el guardado, y se puede guardar.
- El proyecto ofrece los no archivados de la empresa y, si el guardado está archivado, también ese, con "(archivado)".
- "Marcar pagado" llama a `markChargePaid` con `today` y queda `disabled` mientras espera. Al responder `ok`, muestra "Pagado hoy" y el aviso del SPEC 06. No cuenta como cambio.
- Un cobro pagado muestra "Pagado el día N", con el día de `paidAt`.
- "Otros servicios de <empresa>" sale de la lista de la base. Sin contacto, muestra "Sin otros servicios.".
- "Eliminar" llama a `deleteService` tras la confirmación del SPEC 06. Al responder `ok`, se muestran el aviso y el bloqueo del SPEC 06, también en los botones de los cobros.
- Si una acción falla, se muestra su `formError` en un `Alert` `danger` y lo escrito se conserva.
- Al recargar, la pantalla muestra lo guardado.

### Contacto y tipo en la edición

- El cliente es el selector de contactos del alta. Ofrece los no archivados y el guardado, aunque esté archivado, con "(archivado)".
- En un servicio sin contacto, el selector empieza vacío y se puede guardar sin elegir.
- Elegir un contacto de otra empresa deja el proyecto en "Sin proyecto" y cambia "Otros servicios de <empresa>" a la nueva empresa al guardar. Uno de la misma empresa conserva el proyecto.
- El tipo es el grupo de `.crm-option` del alta, con los 4 tipos.
- Pasar a Mantención fija el proveedor en "Tú", de solo lectura, y el costo en 0. Salir de Mantención vacía el proveedor, que pasa a ser obligatorio.
- Contacto y tipo cuentan como cambio, con "· modificado". El resumen los muestra como "contacto (Andrea Valdés → Catalina Morales)" y "tipo (Hosting e infraestructura → Mantención)".
- "Descartar" devuelve contacto, tipo, proveedor, costo y proyecto a lo guardado.

### Cobros

- Un cobro pagado muestra "Desmarcar". Pulsarlo pide confirmación en la misma fila ("¿Volver a pendiente?" con "Sí, desmarcar" y "Cancelar"). Al confirmar, llama a `unmarkChargePaid`, y al responder `ok` el cobro pasa a "Pendiente" con el aviso "Cobro de nov 2026 vuelto a pendiente.".
- Cada cobro muestra "Editar". Pulsarlo cambia monto y costo de esa fila por dos `MoneyField` con "Guardar" y "Cancelar". Solo una fila se edita a la vez.
- "Guardar" valida en el cliente, llama a `updateCharge` y queda `disabled` mientras espera. Al responder `ok`, la fila vuelve a su vista con los montos nuevos y el aviso "Cobro de nov 2026 actualizado.".
- Los errores de monto y costo se muestran bajo su campo, con `aria-invalid` y `aria-describedby`.
- El resumen de cobros y "1 cobro pendiente · $35.000" se recalculan con la respuesta.
- Desmarcar y editar cobros no cuentan como cambio del formulario, y sus entradas aparecen arriba en "Historial".
- Los botones llevan un `aria-label` con el periodo, como "Marcar pagado".

### Historial en la edición

- La columna lateral de `/services/[id]` muestra la tarjeta "Historial" bajo "Otros servicios de <empresa>".
- Cada entrada muestra su texto y "10 dic 2026, 14:30" en la fecha y la hora locales del navegador.
- Sin entradas, muestra "Sin actividad registrada.".

### Dashboard

- `app/dashboard/page.tsx` lee también `listServices()` en el mismo `Promise.all` y pasa `services` a `DashboardView`.
- `features/dashboard/utils.ts` deja de importar `data/services`. Las funciones que usan servicios los reciben: `getDashboardKpis(projects, services, tickets, today)`, `getAttentionItems(clients, projects, services, tickets, today, now)`, `getRevenueByCompany(clients, services)`, `getPendingCharges(services)` y `getRenewals(clients, services, range, today)`.
- Los días hasta la renovación son `getDaysUntil(renewDate, today)`.
- Un cobro pendiente muestra su mes con `formatMonth(period)`, y ordena por los meses entre `period` y el mes de `today`, como el SPEC 19.
- `RenewalsTimeline` recibe `services`.
- Textos, orden y diseño no cambian.

### Fallos de la base

- `app/services/error.tsx` muestra "No pudimos cargar los servicios." con "Reintentar".
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath`, `redirect` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon, y sembrando de día. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Comprobar con una consulta que `services` está vacía en la rama de ensayo; si no lo está, parar y decidir qué hacer con sus filas. Cambiar `services` y crear `service_charge` y `service_activity` en `prisma/schema.prisma`, generar `12_service_backend/migration.sql`, aplicarlo con `migrate deploy` y ejecutar `npx prisma generate`.
2. **Separar los datos de ejemplo.** Tipos `SampleService` y `SampleServiceCharge`, y `data/services.ts` tipado con ellos. Las pantallas y el dashboard siguen con `data/services.ts`, tipados como `SampleService`, hasta los pasos 5 y 6.
3. **Actualizar el seed.** `upsert` de los 11 servicios y recreación de sus cobros y su historial en `prisma/seed.ts`. Ejecutarlo dos veces en la rama de ensayo.
4. **Crear los esquemas.** `features/services/schemas.ts`, `getServiceFieldErrors`, `service-errors.ts`, los mensajes nuevos y `maxLength` en los campos.
5. **Crear las consultas.** `features/services/queries.ts`, los tipos `Service`, `ServiceCharge` y `ServiceActivity` con fechas, las utilidades que reciben las listas, las tres páginas leyendo de la base con `Suspense`, sin `generateStaticParams`, `app/services/error.tsx` y la tarjeta "Historial" (`service-history.tsx`) con las entradas de la base. Servicios usa contactos y proyectos de la base, "Sin contacto" y "Sin proyecto"; guardar, renovar, pagar y eliminar siguen siendo locales. Ya nada de `features/services` ni de `app/services` importa `data/` ni `features/projects/sample-utils`.
6. **Conectar el dashboard.** `listServices()` en `app/dashboard/page.tsx`, `services` en `DashboardView` y `RenewalsTimeline`, y las utilidades de `features/dashboard/utils.ts` sobre la lista y `today`. Eliminar `features/projects/sample-utils.ts` tras comprobar con una búsqueda que nada lo importa.
7. **Crear el alta.** `createService` con su entrada `created`, y `service-create-form.tsx` llamándola, con estado de espera, errores del servidor, selectores sin archivados, nombre repetido, "Guardar y agregar otro" y aviso `?created=1` en la edición.
8. **Crear la edición.** `updateService`, `getChangedFields`, `getUpdateEntries` y `service-edit-form.tsx` llamándola, con cancelación, proyecto guardado archivado, servicio sin contacto y las entradas nuevas en "Historial". Contacto y tipo siguen sin poder cambiarse.
9. **Hacer editables contacto y tipo.** Selector de contacto y tipo en `service-edit-form.tsx`, con el proyecto a "Sin proyecto" al cambiar de empresa, Mantención, "· modificado", el resumen de cambios y las comprobaciones del servidor para contacto, proyecto y nombre.
10. **Crear la renovación del listado.** `renewService` y `setServiceRenewal`, con sus entradas, conectadas en `services-list.tsx`, con "Deshacer".
11. **Crear el pago de cobros.** `markChargePaid` y `unmarkChargePaid`, con sus entradas, conectadas en `service-charges.tsx`, con la confirmación de "Desmarcar".
12. **Crear la edición de cobros.** `updateCharge`, con su entrada, y la fila editable de `service-charges.tsx`.
13. **Crear la eliminación.** `deleteService`, conectada en `service-danger-zone.tsx`.
14. **Actualizar `CLAUDE.md`.** `/services` y los servicios del dashboard leen Neon; `data/services.ts`, `data/clients.ts` y `data/projects.ts` quedan solo para el seed; `sample-utils.ts` ya no existe. Añadir `12_service_backend`, `service_charge`, `service_activity`, la excepción de `lib/db` y `"use server"` para `features/services` y el aviso de que sus acciones no comprueban sesión. Es un archivo local, sin rastrear en git.

`features/services` puede importar de `lib/db` solo en `queries.ts` y `actions/index.ts`.
`features/services` sigue importando de otros dominios solo utilidades de `features/projects/utils` y `features/tickets/utils` y, de `features/clients` y `features/projects`, tipos.
Los pasos 5, 7, 8 y 9 superan 50 líneas por los cambios en tipos y formularios; se aceptan porque dividirlos dejaría pantallas a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `12_service_backend` está aplicada en la rama de ensayo de Neon.
- [x] Solo los `queries.ts` y `actions.ts` (en servicios, `actions/index.ts`) de `features/users`, `features/roles`, `features/settings`, `features/clients`, `features/projects`, `features/tickets` y `features/services`, y `prisma/seed.ts`, importan `lib/db` o `@prisma/client`. Solo esos siete archivos de acciones contienen `"use server"`.
- [x] Ningún archivo de `app/` ni de `features/` importa `data/`, salvo `features/auth` (`data/users.ts`, por el login simulado). Solo `prisma/seed.ts` importa los demás.
- [x] `features/projects/sample-utils.ts` no existe.
- [x] Ningún archivo de `features/services` importa de `features/clients`, salvo tipos.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Tras `npx prisma db seed`, `services` tiene 11 filas, `service_charge` 4 y `service_activity` 12. Ejecutarlo otra vez deja las mismas filas.
- [x] Justo después del seed, `/services` muestra $718.250, "9 servicios activos · 4 clientes", $101.579, $616.671, "86% de lo que cobras", 8 y "4 necesitan que las renueves tú".
- [x] Justo después del seed, el listado muestra 10 filas con las pestañas 10, 3, 3, 2 y 2; la primera es "Soporte evolutivo app de agenda · bolsa 20 h" y "Mostrar cancelados" muestra 11.
- [x] Antes de cargar, `/services` muestra "Cargando servicios…", sin errores de hidratación en consola.
- [x] Justo después del seed, "Hosting del portal de clientes" muestra 4 cobros, "1 cobro pendiente · $35.000", el resumen $100.000, $76.000 y $24.000, y "Historial" con "Servicio creado".
- [x] Justo después del seed, "Hosting compartido antiguo" muestra en "Historial" "Servicio cancelado · último día: <fecha> · motivo: El cliente migró a su propio servidor" sobre "Servicio creado".
- [x] "Marcar pagado" en el cobro pendiente muestra "Pagado hoy", añade "Cobro de <mes> marcado como pagado" al historial y, al recargar, muestra "Pagado el día <hoy>" y "Todo al día".
- [x] "Desmarcar" en un cobro pagado pide confirmación; al confirmar, el cobro pasa a "Pendiente", el resumen se recalcula, el historial añade "Cobro de <mes> vuelto a pendiente" y, al recargar, se conserva.
- [x] "Editar" en un cobro de $35.000 con monto 40.000 y "Guardar" muestra $40.000, recalcula el resumen y añade "Cobro de <mes> corregido: $35.000 → $40.000". "Cancelar" deja la fila como estaba.
- [x] Un monto de cobro vacío o de 9 dígitos muestra su error y no llama al servidor.
- [x] Un alta completa redirige a `/services/<uuid>?created=1` con "Servicio «<nombre>» creado." y "Servicio creado" en el historial y, al recargar `/services`, aparece en el listado y en el ingreso mensual.
- [x] "Guardar y agregar otro" muestra el aviso, conserva cliente y proyecto, y la vista previa parte del ingreso con el servicio guardado.
- [x] Un contacto y un proyecto creados en `/clients` y `/projects` aparecen en los selectores del alta y de la edición y se pueden asignar.
- [x] Un nombre de 101 caracteres, un proveedor de 61, unas notas de 1001, un motivo de 151 o un cobro de 9 dígitos muestran su error y no llaman al servidor.
- [x] Crear "VPS 4 GB para el sitio" para Benjamín Araya muestra "Ya hay un servicio con ese nombre en Viña Los Quillayes." y no lo guarda. Crearlo para Andrea Valdés sí lo guarda.
- [x] Enviar a `createService` desde DevTools el estado "Cancelado", un proyecto de otra empresa o un UUID inexistente devuelve un error de campo y la base no cambia.
- [x] Enviar a `createService` desde DevTools una Mantención con proveedor "Otro" y costo 5.000 guarda proveedor "Tú" y costo 0.
- [x] Guardar un cobro de 40.000 en "Hosting del portal de clientes" muestra el aviso del SPEC 06, añade "Cambiaste el cobro ($35.000 → $40.000)" y, al recargar, se conserva.
- [x] Cancelar ese servicio con último día y motivo, y guardar, añade "Servicio cancelado · último día: … · motivo: …" y muestra "Último día: <fecha> · Motivo: <motivo>" al recargar. Reactivarlo y guardar añade "Servicio reactivado" y deja `end_date` y `cancel_reason` en `NULL`.
- [x] Pasar a "En pausa" y cambiar las notas en un mismo guardado añade, de arriba abajo, "Servicio pausado" y "Cambiaste las notas".
- [x] En "Hosting del portal de clientes", cambiar el contacto a Catalina Morales deja el proyecto en "Sin proyecto" y muestra "contacto (Andrea Valdés → Catalina Morales)". Guardar añade "Cambiaste el contacto (Andrea Valdés → Catalina Morales) y el proyecto" y, al recargar, la empresa es la de Catalina.
- [x] Enviar a `updateService` desde DevTools un contacto de otra empresa conservando PRJ-021 devuelve "Ese proyecto no es de la empresa del contacto." y la base no cambia.
- [x] Cambiar el tipo de "VPS 4 GB para el sitio" a Mantención deja el proveedor en "Tú", de solo lectura, y el costo en 0, y muestra "tipo (Hosting e infraestructura → Mantención)". Volver a Hosting vacía el proveedor y guardar sin escribirlo muestra el error de proveedor.
- [x] "Registrar renovación" del soporte evolutivo deja 7 y "3 necesitan que las renueves tú", añade "Renovación registrada: <fecha>" a su historial y, al recargar, se conserva. "Deshacer" lo devuelve a su fecha, añade "Renovación deshecha: vuelve al <fecha>" y, al recargar, se conserva.
- [x] Con Javiera Contreras archivada en `/clients`, el alta no la ofrece y la edición de "API de WhatsApp para recordatorios" la muestra con "(archivado)" y deja guardar. Enviar su UUID a `createService` desde DevTools devuelve "Ese contacto está archivado.".
- [x] Con PRJ-021 archivado, el alta no lo ofrece y la edición de "Hosting del portal de clientes" lo muestra con "(archivado)" y deja guardar.
- [x] Un servicio cuyo contacto se eliminó en `/clients` muestra "Sin contacto" en el listado, en el filtro y en la edición, se puede guardar sin elegir contacto, y elegir uno y guardar lo asigna.
- [x] Eliminar un servicio muestra el aviso y el bloqueo del SPEC 06; al recargar `/services` no está, y `service_charge` y `service_activity` no tienen filas suyas.
- [x] `/services/not-found` y `/services/00000000-0000-0000-0000-000000000000` muestran la página de servicio no encontrado.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/services` muestra "No pudimos cargar los servicios." con "Reintentar", sin la URL.
- [x] Con la base caída tras cargar la edición, "Guardar cambios", "Desmarcar" y "Guardar" de un cobro muestran "No pudimos guardar los cambios. Inténtalo de nuevo." y conservan lo escrito.
- [x] Justo después del seed, `/dashboard` muestra los mismos indicadores, avisos, "Ingreso recurrente por cliente" y "Próximas renovaciones" que los criterios del SPEC 19.
- [x] Un servicio activo nuevo creado en `/services/new` suma su cobro mensual al indicador de ingreso de `/dashboard` al entrar por el menú. Cancelarlo lo quita.
- [x] Pagar el cobro pendiente quita su aviso y el "1 cobro pendiente" de `/dashboard`. Desmarcarlo los devuelve.
- [x] Con Playwright, `/services`, `/services/new`, `/services/[id]` y `/dashboard` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.
- [x] Tras las pruebas, repetir `npx prisma db seed` en la rama de ensayo deja los datos de ejemplo como al principio.

## Decisiones

- **Sí:** conectar el dashboard en este spec. Si no, un servicio nuevo no aparecería en la portada y sus cifras no cuadrarían con `/services`; lo eligió el usuario.
- **Sí:** tabla `service_charge` con un cobro por periodo. La edición muestra cobros y el dashboard avisa de los pendientes; lo eligió el usuario.
- **No:** crear cobros desde la app o al renovar. El SPEC 06 no lo hace y añadiría reglas nuevas; lo eligió el usuario.
- **No:** guardar los cobros como JSON en `services`. No permite marcar uno sin reescribir los demás.
- **Sí:** "Desmarcar" con confirmación en la misma fila, y editar monto y costo. Corrige un pago marcado por error o un monto mal cargado; lo eligió el usuario.
- **No:** corregir el periodo o la fecha de pago. El periodo identifica el cobro y la fecha la fija "Marcar pagado"; lo eligió el usuario.
- **Sí:** "Registrar renovación" y "Deshacer" se guardan. "Deshacer" escribe la fecha anterior con otra llamada, como el cambio de estado de tickets; lo eligió el usuario.
- **Sí:** el servidor calcula la nueva renovación sobre lo guardado. El navegador puede tener una fecha vieja.
- **Sí:** historial en `service_activity` con alta, edición, estado, renovaciones y cobros. Lo eligió el usuario.
- **Sí:** entradas impersonales sin autor, con `action` como código y `text` armado. Mismo criterio que proyectos; lo eligió el usuario.
- **No:** autor en las entradas, como en tickets. Sin sesión real, siempre sería Martín Vidal.
- **Sí:** tarjeta "Historial" en la columna lateral de la edición. No hay plantilla; es el mismo lugar que el historial de clientes y proyectos; lo eligió el usuario.
- **Sí:** el seed crea "Servicio creado" para los 11 y la cancelación de "Hosting compartido antiguo". El historial de ejemplo coincide con su estado.
- **Sí:** contacto y tipo editables, como en el alta. Cambia una regla del SPEC 06; lo eligió el usuario.
- **Sí:** un servicio sin contacto se puede guardar sin elegir uno. No obliga a reasignar un servicio para cambiar otra cosa; lo eligió el usuario.
- **Sí:** cambiar a un contacto de otra empresa deja el proyecto en "Sin proyecto". Un proyecto de otra empresa no tiene sentido; lo eligió el usuario.
- **Sí:** selectores con solo no archivados, más el guardado, y comprobación en el servidor. Mismo criterio que tickets; lo eligió el usuario.
- **Sí:** el servidor comprueba que el proyecto sea de la empresa del contacto. Tickets no lo hace, pero aquí el usuario lo pidió.
- **Sí:** la empresa del proyecto solo se comprueba si cambió el proyecto o el contacto. Si la empresa de un contacto cambia después, un guardado sin tocarlos no debe fallar.
- **Sí:** nombre repetido en la misma empresa, sin contar los cancelados ni los servicios sin contacto. Una empresa puede tener varios servicios y otra empresa puede usar el mismo nombre; lo pidió el usuario.
- **Sí:** el servidor fuerza proveedor "Tú" y costo 0 en Mantención. Es la regla del formulario; lo eligió el usuario.
- **Sí:** nombre 100, proveedor 60, notas 1000, motivo 150 y montos hasta 99.999.999. Notas como clientes y proyectos, motivo como proyectos; lo eligió el usuario.
- **Sí:** `paid_at` DATE con la fecha del navegador. De noche en Chile la fecha UTC ya es el día siguiente; lo eligió el usuario.
- **No:** `paid_at` como `now()` del servidor. Mostraría el día equivocado de noche.
- **Sí:** conservar los nombres de las columnas existentes y pasar solo `expiration_days` a `SmallInt`. Mismo criterio que `state` y `deadline` en proyectos; lo eligió el usuario.
- **Sí:** "Guardar servicio" redirige a la edición con `?created=1` y "Guardar y agregar otro" se queda. Mismo patrón que clientes, proyectos y tickets; lo eligió el usuario.
- **Sí:** el seed convierte los desfases en fechas al ejecutarse. Mismo criterio que proyectos y tickets.
- **Sí:** eliminar `features/projects/sample-utils.ts`. Solo lo usaba servicios.
- **No:** paneles de servicios en clientes y proyectos en este spec. El usuario los dejó fuera.
- **No:** retirar `data/services.ts`, `data/clients.ts` o `data/projects.ts`. Los usa el seed.
- **Sí:** lectura dinámica con `Suspense` y `connection()`, sin `"use cache"`. Mismo motivo que el SPEC 12.
- **Sí:** solo local y preview, sin comprobar sesión. Mismo criterio que el SPEC 12.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Las Server Actions aceptan llamadas de cualquiera, incluido `deleteService` con cualquier UUID. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. |
| `services` tiene filas en alguna rama y las columnas `NOT NULL` o el cambio de `expiration_days` fallan. | El paso 1 cuenta las filas antes de migrar, en ensayo y antes del `migrate deploy` en la principal. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| Sembrar de noche en Chile desplaza las fechas un día y las cifras no cuadran con los SPEC 06 y 19. | Sembrar de día, como indica `CLAUDE.md`. |
| "Deshacer" pisa una renovación hecha en otra pestaña entre medias. | Se acepta: gana el último guardado, como en ajustes. |
| Un texto de `updated` con muchos campos y valores supera 255 caracteres. | Se corta a 254 con "…"; el criterio de pausa y notas comprueba el armado. |
| Las fechas del texto del historial se escriben en el servidor y difieren un día de las del navegador. | Son fechas DATE formateadas en UTC, como las demás fechas DATE. |
| Cambiar el contacto deja proyecto o nombre en conflicto con la nueva empresa. | El formulario vacía el proyecto y el servidor comprueba proyecto y nombre al cambiar el contacto. |
| Cambiar las utilidades del dashboard altera sus cifras. | Los criterios comparan con los del SPEC 19 justo después del seed. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer; compilar sin `DATABASE_URL` al cerrar los pasos 5 y 6. |
| Repetir el seed borra los cambios hechos desde la app a los 11 servicios de ejemplo, a sus cobros y a su historial. | Es el comportamiento buscado para tener un estado conocido; lo dicen este spec y `CLAUDE.md`. |

## Qué **no** está en este spec

- Crear o borrar cobros desde la app, y corregir su periodo o su fecha de pago.
- Autor de las entradas del historial, y editarlas o borrarlas.
- Paneles de servicios en clientes y proyectos, y alta desde ellos.
- Avisos reales de renovación y cobros o renovaciones automáticos.
- Cambios en `deleteClient`, `deleteProject` o `deleteUser`.
- Autenticación real y comprobación de sesión en las acciones.
- Retirar los datos de ejemplo de `data/`.
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
