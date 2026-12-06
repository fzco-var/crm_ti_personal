# SPEC 25 — Permisos por rol

> **Estado:** Implementado
> **Depende de:** SPEC 12, SPEC 13, SPEC 14, SPEC 21, SPEC 23
> **Fecha:** 2026-12-06
> **Objetivo:** Que cada pantalla, cada Server Action y el menú del CRM apliquen los permisos del rol del usuario de la sesión, sin que nadie pueda dar ni usar permisos que no tiene.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-05 (`security/auditoria-seguridad-2026-12-05.md`, hallazgo 1, severidad alta) detectó que los permisos de los roles no se aplican.
Los roles guardan hasta 30 permisos en `rol_permission`, y `/roles` los muestra como si limitaran algo, pero ninguna acción los consulta.
Las acciones solo llaman a `requireActionSession()`.

Consecuencia: un usuario "Solo lectura", o quien le robe la sesión, puede ponerle una contraseña temporal a un administrador (`updateUser`), restablecer su 2FA (`resetTwoFactor`), entrar con su cuenta y quedársela.
También puede crear administradores, desactivar a los demás y quitar "Exigir 2FA" (`updateSettings`).

Este es el primero de cuatro specs que salen de la auditoría:

- SPEC 25 (este): permisos por rol (hallazgo 1).
- SPEC 26: login (bloqueo atómico, límite por IP, enumeración de cuentas e IP fiable; hallazgos 2, 3, 4 y 10).
- SPEC 27: contraseñas (contraseña propia en `updateUser`, temporal obligatoria, dispositivos de confianza y scrypt; hallazgos 5, 6, 8 y 9).
- SPEC 28: cabeceras de seguridad y dependencias (hallazgos 7, 11 y 12).

## Alcance

**Incluye:**

- Leer los permisos del rol del usuario de la sesión en cada petición (`features/auth/permissions.ts`).
- Comprobar el permiso en cada Server Action de clientes, proyectos, tickets, servicios, usuarios, roles y ajustes.
- Regla contra la escalada en usuarios y roles: solo se actúa sobre usuarios y roles cuyos permisos están incluidos en los propios, y no se edita el rol propio.
- Página de aviso "No tienes permiso para ver esta sección." en las rutas sin el permiso necesario.
- Menú lateral filtrado por permisos, dentro de `<Suspense>`.
- Ocultar los botones de crear, editar y eliminar sin su permiso, y dejar de solo lectura las ediciones sin `editar`.
- `/dashboard` para todos, con cada bloque solo si se tiene el `ver` de su módulo.
- Paneles de otro módulo ocultos sin su `ver`, y enlaces a otro módulo como texto sin su `ver`.
- `/settings` para todos: Apariencia siempre; Regional y Seguridad con `usuarios.ver` (ver) y `usuarios.editar` (guardar).
- Aviso en la matriz de permisos: "Exportar y Reportes todavía no tienen funciones en el CRM.".
- Actualizar `CLAUDE.md`.

**Fuera de alcance:**

- Los hallazgos 2 a 12 de la auditoría: SPEC 26, 27 y 28.
- Rechazar `temporaryPassword` en la cuenta propia de `updateUser` (hallazgo 5): SPEC 27.
- Editar los datos propios (nombre, apellido, usuario, correo) en `/account`. Sin `usuarios.editar`, los cambia otro usuario.
- Un módulo nuevo "ajustes" en la matriz.
- Quitar "exportar" o "reportes" de la matriz.
- Funciones de exportar o de reportes.
- Permisos por registro (por ejemplo, "solo los tickets asignados" de Soporte externo).
- Usar `forbidden()` de Next.js (`experimental.authInterrupts`).
- Registrar en la base los intentos sin permiso.
- Cambios en el login, en `/account` y en `proxy.ts`.
- Despliegue en producción.

## Modelo de datos

Este spec no cambia la base ni el seed. Usa `rol_permission` (SPEC 13) tal como está: una fila `(id_rol, permission)` por permiso `"módulo.acción"`.

### `features/auth/permissions.ts` (nuevo)

Con `server-only`; importa `lib/db`, `getSession` de `features/auth/session` y el tipo `PermissionKey` de `features/roles/types/role`.

```ts
// Permisos del rol del usuario de la sesión. [] sin sesión, sin rol o con un rol sin permisos.
// Una consulta por petición (cache de React); ignora las claves desconocidas de la base.
export const getSessionPermissions: () => Promise<PermissionKey[]>;

// true si el usuario de la sesión tiene el permiso.
export async function hasPermission(key: PermissionKey): Promise<boolean>;

// Permisos de un rol guardado ([] si no existe), para la regla contra la escalada.
export async function getRolePermissions(roleId: string | null): Promise<PermissionKey[]>;
```

### Funciones puras (`features/auth/utils.ts`)

```ts
// Para los componentes: ¿la lista incluye el permiso?
export function can(permissions: PermissionKey[], key: PermissionKey): boolean;

// ¿Están todos los permisos de `target` en `mine`? (regla de subconjunto)
export function includesAll(mine: PermissionKey[], target: PermissionKey[]): boolean;
```

### Constantes (`features/auth/constants.ts`)

```ts
export const FORBIDDEN_ERROR = "No tienes permiso para hacer esto.";
export const ESCALATION_USER_ERROR =
  "No puedes cambiar a un usuario con permisos que tú no tienes.";
export const ESCALATION_ROLE_ASSIGN_ERROR =
  "No puedes asignar un rol con permisos que tú no tienes.";
export const ESCALATION_ROLE_ERROR =
  "No puedes dar ni cambiar permisos que tú no tienes.";
export const OWN_ROLE_ERROR = "No puedes cambiar tu propio rol.";
```

### Tipos que cambian

- `SettingsFormError` (`features/settings/types/settings.ts`) gana `"forbidden"`, que el formulario traduce a `FORBIDDEN_ERROR`.
- Los demás resultados ya tienen `formError?: string`: reciben el texto directamente.
- Los componentes de nivel superior de cada pantalla reciben `permissions: PermissionKey[]` (los del usuario de la sesión) y deciden con `can`.

### `components/forbidden-notice.tsx` (nuevo)

`ForbiddenNotice`: tarjeta con "No tienes permiso para ver esta sección.", "Pídele a un administrador que revise tu rol." y el enlace "Ir al dashboard". No importa de `features/`.

## Comportamiento

### Lectura de permisos

- `getSessionPermissions()` lee `users.id_rol` del usuario de la sesión y sus filas de `rol_permission`. No guarda nada entre peticiones: un cambio de rol o de permisos vale desde la siguiente petición del usuario afectado.
- Un usuario "Sin rol" no tiene permisos: solo ve `/dashboard` (el saludo), `/settings` (Apariencia) y `/account`.
- `/account`, `/login…` y `/logout` no piden permisos.

### Permiso de cada Server Action

Cada acción exportada empieza con `await requireActionSession()` y, justo después y fuera de cualquier `try`, comprueba su permiso con `hasPermission`. Sin él, responde `{ ok: false, formError: FORBIDDEN_ERROR }` (`"forbidden"` en `updateSettings`) sin validar ni escribir. Las que redirigen (`createClient`, `createProject`, `createTicket`, `createService`, `createRole`) comprueban el permiso antes de redirigir.

| Permiso | Acciones |
|---|---|
| `clientes.crear` | `createClient` |
| `clientes.editar` | `updateClient`, `archiveClient`, `unarchiveClient` |
| `clientes.eliminar` | `deleteClient` |
| `proyectos.crear` | `createProject` |
| `proyectos.editar` | `updateProject`, `archiveProject`, `unarchiveProject` |
| `proyectos.eliminar` | `deleteProject` |
| `tickets.crear` | `createTicket` |
| `tickets.editar` | `updateTicket`, `updateTicketStatus` (también "Deshacer"), `addTicketNote` |
| `tickets.eliminar` | `deleteTicket` |
| `servicios.crear` | `createService` |
| `servicios.editar` | `updateService`, `renewService`, `setServiceRenewal`, `markChargePaid`, `unmarkChargePaid`, `updateCharge` |
| `servicios.eliminar` | `deleteService` |
| `usuarios.crear` | `createUser`, `createRole`, `duplicateRole` |
| `usuarios.editar` | `updateUser`, `setUserActive`, `resetTwoFactor`, `revokeUserSession`, `revokeUserSessions`, `updateRole`, `updateSettings` |
| `usuarios.eliminar` | `deleteUser`, `deleteRole`, `restoreRole` ("Deshacer" de eliminar) |

Las acciones de `features/auth/actions.ts` y `features/account/actions.ts` no cambian.

### Regla contra la escalada (usuarios y roles)

"Mis permisos" son los de `getSessionPermissions()`. La regla se comprueba en el servidor, dentro de la acción y después del permiso de la tabla:

**Usuarios** (`features/users/actions.ts`):

- `createUser`: los permisos del rol elegido deben estar en los míos. Si no, `ESCALATION_ROLE_ASSIGN_ERROR`.
- `updateUser`: los permisos del rol guardado del usuario deben estar en los míos (si no, `ESCALATION_USER_ERROR`), y también los del rol nuevo (si no, `ESCALATION_ROLE_ASSIGN_ERROR`). Aplica también al cambiar solo la contraseña temporal.
- `setUserActive`, `resetTwoFactor`, `deleteUser`, `revokeUserSession` y `revokeUserSessions` sobre otro usuario: los permisos de su rol deben estar en los míos. Si no, `ESCALATION_USER_ERROR`.
- Un usuario "Sin rol" (sin permisos) lo puede gestionar cualquiera con el permiso de la tabla.
- Las protecciones de la cuenta propia del SPEC 23 siguen igual.

**Roles** (`features/roles/actions.ts`):

- `createRole`: los permisos enviados deben estar en los míos.
- `updateRole`: los permisos guardados y los enviados deben estar en los míos. Si el rol es el mío, `OWN_ROLE_ERROR`, aunque solo cambie el nombre o la descripción.
- `duplicateRole`, `deleteRole` y `restoreRole`: los permisos del rol deben estar en los míos.
- Si no se cumple, `ESCALATION_ROLE_ERROR` (salvo `OWN_ROLE_ERROR`).
- Las reglas del SPEC 13 siguen igual: Administrador conserva los 30 permisos, un rol del sistema no se renombra ni se elimina, y un rol con usuarios no se elimina.

Quien tiene los 30 permisos puede hacerlo todo, salvo las protecciones de la cuenta propia y del rol propio.

### Páginas

Cada página comprueba su permiso dentro del componente asíncrono que ya lee los datos tras `await connection()`, dentro de `<Suspense>`. Sin permiso, pinta `<ForbiddenNotice />` en lugar del contenido y no lee los datos del módulo.

| Ruta | Permiso |
|---|---|
| `/clients`, `/clients/[id]` | `clientes.ver` |
| `/clients/new` | `clientes.crear` |
| `/projects`, `/projects/[id]` | `proyectos.ver` |
| `/projects/new` | `proyectos.crear` |
| `/tickets`, `/tickets/[id]` | `tickets.ver` |
| `/tickets/new` | `tickets.crear` |
| `/services`, `/services/[id]` | `servicios.ver` |
| `/services/new` | `servicios.crear` |
| `/users`, `/users/[id]`, `/roles`, `/roles/[id]` | `usuarios.ver` |
| `/users/new`, `/roles/new` | `usuarios.crear` |
| `/dashboard`, `/settings`, `/account` | ninguno |

- Las consultas de `queries.ts` siguen empezando solo con `await requireSession()`: el permiso lo comprueba la página, porque una misma consulta la usan pantallas de varios módulos.
- Las pantallas siguen leyendo los contactos y proyectos que necesitan sus selectores y textos (por ejemplo, `listClients()` en `/tickets`) aunque el usuario no tenga `clientes.ver` ni `proyectos.ver`.

### Interfaz sin permiso

- **Listados:** sin `crear`, no se muestra "Nuevo …". Sin `editar`, no se muestran los controles que escriben en la fila (estado de un ticket, "Registrar renovación", "Marcar como pagado", archivar y restaurar, activar y desactivar). Sin `eliminar`, no se muestra "Eliminar".
- **Ediciones** (`/clients/[id]`, `/projects/[id]`, `/tickets/[id]`, `/services/[id]`, `/users/[id]`, `/roles/[id]`): sin `editar`, los campos van dentro de un `<fieldset disabled>`. No se muestran "Guardar cambios" ni "Descartar", y arriba aparece el aviso `neutral` "Solo lectura: tu rol no permite editar.". Sin `eliminar`, no se muestra la zona de eliminar. Notas, cobros y renovaciones siguen la regla de `editar`.
- **Paneles de otro módulo:** sin `tickets.ver`, `/clients/[id]` y `/projects/[id]` no muestran su panel de tickets ni leen `listTicketsByClient` o `listTicketsByProject`, y sus confirmaciones de eliminación no dicen cuántos tickets se desvinculan. "Nuevo ticket" desde un contacto exige `tickets.crear`.
- **Enlaces a otro módulo:** sin el `ver` del módulo de destino, el enlace (contacto, proyecto, ticket, servicio) se pinta como texto con el mismo contenido.
- **Usuarios:**
  - En `/users/[id]` de un usuario cuyo rol tiene permisos que yo no tengo, la pantalla es de solo lectura con el aviso "Este usuario tiene permisos que tú no tienes: no puedes cambiarlo.". Tampoco se muestran "Restablecer 2FA", "Cerrar" sesiones, desactivar ni eliminar.
  - En `/users` no se muestran los controles de esas filas.
  - El selector de rol de `/users/new` y `/users/[id]` solo ofrece los roles con permisos incluidos en los míos. En la edición, el rol guardado aparece aunque no lo esté, como en `/users/[id]` ya de solo lectura.
- **Roles:**
  - `/roles/[id]` de mi propio rol es de solo lectura, con el aviso "Es tu rol: no puedes cambiarlo.".
  - Un rol con permisos que no tengo es de solo lectura, con "Este rol tiene permisos que tú no tienes: no puedes cambiarlo.".
  - En la matriz de `/roles/new` y `/roles/[id]`, las casillas de permisos que no tengo están `disabled`, y los atajos (`PERMISSION_PRESETS`) que los incluyen también. En `/roles` no se muestran "Duplicar" ni "Eliminar" en esos roles.
- **Ajustes:** `/settings` se abre siempre y Apariencia se puede cambiar siempre. Regional y Seguridad aparecen con `usuarios.ver`, y la página solo llama a `getSettings()` en ese caso. Sin `usuarios.editar`, esas dos secciones van en `<fieldset disabled>` con "Solo lectura: tu rol no permite editar.". "Guardar cambios" con solo Apariencia cambiada sigue sin llamar al servidor.
- Si una acción responde `FORBIDDEN_ERROR` (por ejemplo, porque el rol cambió con la pantalla abierta), el formulario lo muestra como su error general, sin cambiar nada.

### Matriz de permisos

Bajo la matriz de `PermissionMatrix` (alta y edición de roles) aparece "Exportar y Reportes todavía no tienen funciones en el CRM." en texto secundario.

### Menú lateral

- `AppShell` (`components/app-shell.tsx`) recibe una prop `nav` (`ReactNode`) en lugar de pintar la lista estática. Exporta `NavMenu({ active, allowed })`, que pinta solo los elementos de `allowed` (`NavItemId[]`) y oculta el título de un grupo sin elementos.
- `app/app-nav.tsx` (nuevo, como `app/account-card.tsx`): `AppNav({ active })` pinta `<Suspense fallback={<NavMenu active={active} allowed={["dashboard"]} />}>` y, dentro, tras `await connection()`, calcula `allowed` con `getSessionPermissions()`.
- Los 9 layouts con `AppShell` le pasan `nav={<AppNav active="…" />}`.

| Elemento | Visible con |
|---|---|
| Dashboard, Ajustes | siempre |
| Clientes | `clientes.ver` |
| Servicios | `servicios.ver` |
| Tickets | `tickets.ver` |
| Proyectos | `proyectos.ver` |
| Usuarios, Roles y permisos | `usuarios.ver` |

### Dashboard

- `app/dashboard/page.tsx` siempre pinta el saludo. Solo lee `listProjects()`, `listServices()` y `listTickets()` con el `ver` de su módulo; sin permiso, pasa `[]`. Lee `listClients()` (para los nombres de empresa) si lee alguna de las otras.
- `DashboardView` recibe `permissions` y oculta los bloques sin su `ver`:
  - Con `proyectos.ver`: el KPI de proyectos y "Proyectos activos".
  - Con `servicios.ver`: el KPI de servicios, los ingresos por empresa, los cobros pendientes y las renovaciones.
  - Con `tickets.ver`: el KPI de tickets, los estados de los tickets y los tickets recientes.
  - Los avisos de "atención" solo incluyen los de los módulos visibles.
- Sin `proyectos.ver`, `servicios.ver` ni `tickets.ver`, bajo el saludo aparece "Tu rol no tiene permisos para ver los datos del dashboard.".

### Arquitectura

- `features/auth/permissions.ts` es otro archivo de `features/auth` que importa `lib/db`.
- `features/auth` importa de `features/roles` solo el tipo `PermissionKey`.
- Los componentes de los dominios importan `can` de `features/auth/utils` y el tipo `PermissionKey` de `features/roles/types/role`. Es la única excepción a "ningún otro dominio importa de `features/roles`".
- Cada archivo de acciones importa `hasPermission` (y los de usuarios y roles, también `getSessionPermissions`, `getRolePermissions` e `includesAll`).

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de autenticación (capa de acceso a datos y autorización), Server Actions, `Suspense` con `cacheComponents` y layouts.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Para probar, hace falta la 2FA configurada en Camila (Técnico) y Valentina (Solo lectura), un usuario con el rol Soporte externo (Fernanda o Matías, cambiado desde la cuenta de Martín Vidal) y un rol de prueba con los 6 permisos `ver` más `usuarios.crear` y `usuarios.editar`, asignado a otro usuario.

1. **Núcleo de permisos.** `features/auth/permissions.ts`, `can` e `includesAll` en `features/auth/utils.ts`, las constantes de error y `components/forbidden-notice.tsx`. Nada los usa todavía.
2. **Acciones de operación.** Comprobar el permiso en las acciones de clientes, proyectos, tickets y servicios. Con Martín Vidal (30 permisos) todo funciona igual.
3. **Acciones de configuración y regla contra la escalada.** Permisos en usuarios, roles y `updateSettings` (con `"forbidden"`), más las reglas de subconjunto y de rol propio.
4. **Páginas.** `ForbiddenNotice` en las rutas de la tabla y `permissions` en los componentes de nivel superior.
5. **Menú.** Prop `nav` y `NavMenu` en `AppShell`, `app/app-nav.tsx` y los 9 layouts.
6. **Interfaz de clientes y proyectos.** Botones, ediciones de solo lectura, panel de tickets y enlaces.
7. **Interfaz de tickets y servicios.** Botones, controles de fila, ediciones de solo lectura y enlaces.
8. **Interfaz de usuarios, roles y ajustes.** Solo lectura por subconjunto y por rol propio, selector de roles, matriz con casillas `disabled`, aviso de Exportar y Reportes, y secciones de `/settings`.
9. **Dashboard.** Lecturas condicionadas y bloques por módulo.
10. **Actualizar `CLAUDE.md`.** Quitar "Cualquier usuario activo con sesión puede hacerlo todo", añadir la regla del permiso a "Toda consulta y toda Server Action nueva…", `features/auth/permissions.ts`, la prop `nav`, `app/app-nav.tsx`, `ForbiddenNotice` y la excepción de `PermissionKey`.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] Cada acción exportada de los siete archivos de acciones de dominio llama a `hasPermission` justo después de `await requireActionSession()`, con el permiso de la tabla.
- [x] Con Martín Vidal (Administrador), el menú, las pantallas y las acciones funcionan igual que antes de este spec.
- [x] Con Valentina (Solo lectura), el menú muestra Dashboard, Clientes, Servicios, Tickets, Proyectos, Usuarios, Roles y permisos y Ajustes, y ninguna pantalla muestra "Nuevo …", "Guardar cambios" ni "Eliminar", salvo "Guardar cambios" en `/settings`, que solo guarda Apariencia.
- [x] Con Valentina, `/clients/new` muestra "No tienes permiso para ver esta sección." y "Ir al dashboard" lleva a `/dashboard`.
- [x] Con Valentina, `/clients/[id]` muestra los campos deshabilitados y "Solo lectura: tu rol no permite editar.".
- [x] Con Valentina, `updateUser` sobre Martín Vidal con `temporaryPassword`, llamado desde DevTools, responde "No tienes permiso para hacer esto." y `users.password` no cambia.
- [x] Con Valentina, `resetTwoFactor`, `createUser`, `deleteUser`, `updateRole` y `updateSettings` llamados desde DevTools no escriben nada.
- [x] Con Camila (Técnico), el menú no muestra Usuarios ni Roles y permisos, y `/users` muestra la página de aviso.
- [x] Con un usuario Soporte externo (sin `clientes.ver`), `/tickets/new` guarda un ticket con contacto, y `/tickets/[id]` muestra ese contacto como texto, sin enlace a `/clients/[id]`.
- [x] Con un rol sin `tickets.ver`, `/clients/[id]` no muestra el panel de tickets.
- [x] Con un rol de prueba con los 6 permisos `ver` más `usuarios.crear` y `usuarios.editar`, `/users/[id]` de Martín Vidal es de solo lectura con "Este usuario tiene permisos que tú no tienes: no puedes cambiarlo.", y `updateUser` desde DevTools responde `ESCALATION_USER_ERROR`.
- [x] Con ese rol, el selector de rol de `/users/new` ofrece Solo lectura y no ofrece Administrador ni Técnico, y `createUser` con su UUID desde DevTools responde `ESCALATION_ROLE_ASSIGN_ERROR`.
- [x] Con ese rol, `/roles/[id]` del propio rol es de solo lectura con "Es tu rol: no puedes cambiarlo.", y `updateRole` sobre él desde DevTools responde `OWN_ROLE_ERROR`.
- [x] Con ese rol, en `/roles/new` las casillas de los permisos que no tiene están `disabled`, y `createRole` con `clientes.eliminar` desde DevTools responde `ESCALATION_ROLE_ERROR`.
- [x] Con ese rol, `updateUser` sobre un usuario Solo lectura funciona.
- [x] Un usuario "Sin rol" ve en el menú solo Dashboard y Ajustes. En `/dashboard` lee "Tu rol no tiene permisos para ver los datos del dashboard." y en `/settings` solo ve Apariencia, que puede guardar.
- [x] Con Camila, `/dashboard` muestra los bloques de servicios, tickets y proyectos. Con el usuario Soporte externo (sin `proyectos.ver`), no muestra el KPI de proyectos ni "Proyectos activos".
- [x] Quitarle `clientes.ver` al rol Técnico en `/roles/[id]` oculta Clientes del menú de Camila en su siguiente carga completa, y `/clients` le muestra la página de aviso en la siguiente petición.
- [x] Mientras carga, el menú muestra solo Dashboard.
- [x] Bajo la matriz de permisos se lee "Exportar y Reportes todavía no tienen funciones en el CRM.".
- [x] Con Playwright, la página de aviso, una edición de solo lectura y el menú filtrado no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** aplicar permisos en todos los módulos a la vez. Hacerlo solo en la configuración dejaría Técnico y Solo lectura igual de engañosos; lo eligió el usuario.
- **Sí:** `/settings` (Regional y Seguridad) con `usuarios.editar`. La política de seguridad es control de acceso, y así no cambia la matriz de 30 permisos; lo eligió el usuario.
- **No:** un módulo "ajustes" en la matriz. Rompería las 5 acciones por módulo y obligaría a migrar los roles guardados.
- **No:** comprobar el rol `ADMIN_ROLE_KEY` en vez de un permiso. Mezclaría dos mecanismos.
- **Sí:** regla de subconjunto en usuarios y roles, y nada de editar el rol propio. Sin ella, `usuarios.editar` bastaría para quedarse con la cuenta de un administrador o darse los 30 permisos; lo eligió el usuario.
- **No:** proteger solo a los usuarios con rol Administrador. Un rol de 25 permisos podría tomar la cuenta de uno de 28.
- **Sí:** ocultar lo que no se puede usar, con página de aviso y ediciones de solo lectura. Lo eligió el usuario.
- **No:** botones deshabilitados con texto por todo el CRM, ni comprobar solo en el servidor.
- **Sí:** `/dashboard` para todos, con bloques por módulo. Nadie se queda sin portada tras el login; lo eligió el usuario.
- **No:** exigir `reportes.ver` para `/dashboard`. Obligaría a cambiar el destino por defecto del login.
- **Sí:** el permiso de la ruta basta para leer los nombres de contactos y proyectos de sus selectores. Si no, Soporte externo (sin `clientes.ver`) no podría crear tickets; lo eligió el usuario.
- **Sí:** paneles de otro módulo ocultos y enlaces como texto sin el `ver` de destino. Lo eligió el usuario.
- **Sí:** Apariencia de `/settings` para todos. Es personal de cada navegador (`localStorage`); lo eligió el usuario.
- **Sí:** dejar Exportar y Reportes en la matriz, con un aviso. No toca la base ni `PERMISSION_TOTAL`; lo eligió el usuario.
- **Sí:** en el menú, mientras carga, solo Dashboard. No enseña secciones que luego desaparecen; lo eligió el usuario.
- **Sí:** aceptar que sin `usuarios.editar` no se editan los datos propios. Evita una excepción en `updateUser` justo donde el SPEC 27 la endurece; lo eligió el usuario.
- **Sí:** permisos leídos en cada petición, sin caché entre peticiones. Un cambio de rol vale de inmediato.
- **Sí:** el permiso de las páginas se comprueba en la página, no en `queries.ts`. La misma consulta la usan pantallas de varios módulos.
- **No:** `forbidden()` de Next.js. Exige `experimental.authInterrupts`; `ForbiddenNotice` hace lo mismo sin una opción experimental.
- **Sí:** archivar, restaurar, notas, cambios de estado, cobros y renovaciones con `editar`. Cambian el registro sin crearlo ni borrarlo.
- **Sí:** `duplicateRole` con `usuarios.crear` y `restoreRole` con `usuarios.eliminar`. Duplicar crea un rol, y restaurar deshace una eliminación en el mismo flujo.
- **Sí:** cerrar sesiones de otro usuario con `usuarios.editar` y la regla de subconjunto. Echar a un administrador también es un ataque.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Una acción queda sin comprobar el permiso. | Un criterio revisa las siete listas de acciones contra la tabla. `CLAUDE.md` añade la regla para las acciones nuevas. |
| Un usuario con `usuarios.editar` sin los 30 permisos quita "Exigir 2FA" en `/settings`. | Se acepta: es la decisión de permisos para Ajustes. Un administrador decide a quién da `usuarios.editar`. |
| El menú queda desactualizado tras cambiar un rol, por la caché del router del navegador. | Las páginas y las acciones comprueban en el servidor en cada petición. El menú se corrige en la siguiente carga completa. |
| Se pierde el último usuario con los 30 permisos. | Nadie puede tocar a un usuario con más permisos que los suyos, la cuenta propia no se desactiva, elimina ni cambia de rol, y Administrador conserva los 30. |
| Un componente oculta un botón, pero la acción sigue accesible desde DevTools. | La comprobación decisiva es la de la acción; los criterios la prueban desde DevTools. |
| La consulta de permisos añade latencia a cada petición. | Una sola consulta por petición con `cache`, por `id_rol`, que ya tiene clave primaria. |
| Probar contra la base principal cambia roles reales. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- Bloqueo atómico, límite por IP y enumeración de cuentas (SPEC 26).
- Contraseña propia en `updateUser`, temporal obligatoria, dispositivos de confianza y scrypt (SPEC 27).
- Cabeceras de seguridad y dependencias (SPEC 28).
- Editar los datos propios en `/account`.
- Módulo "ajustes" en la matriz, o quitar Exportar y Reportes.
- Funciones de exportar y de reportes.
- Permisos por registro.
- `forbidden()` de Next.js.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
