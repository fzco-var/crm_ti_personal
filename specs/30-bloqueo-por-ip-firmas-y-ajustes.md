# SPEC 30 — Bloqueo por cuenta e IP, firmas con propósito y política de seguridad

> **Estado:** Implementado
> **Depende de:** SPEC 25, SPEC 26, SPEC 27, SPEC 29
> **Fecha:** 2026-12-08
> **Objetivo:** Cerrar los hallazgos 3, 4, 7, 8 y 9 de la auditoría del 2026-12-07: que nadie pueda mantener bloqueada una cuenta ajena desde una sola IP, que solo un rol con los 30 permisos cambie Seguridad, que cada HMAC con `AUTH_SECRET` valga solo para su uso, que `login_rate_limit` se limpie sola y que no queden comentarios engañosos sobre la sesión.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-07 (`security/auditoria-seguridad-2026-12-07.md`) dejó, además de los hallazgos 1 y 2 (SPEC 29), estos:

- **Hallazgo 3 (baja):** desde el noveno fallo, cada fallo bloquea la cuenta 15 minutos. Quien sepa un correo lo mantiene bloqueado con una contraseña errónea cada 15 minutos (unas 96 peticiones al día), muy por debajo del límite por IP.
- **Hallazgo 4 (baja):** `updateSettings` solo pide `usuarios.editar`. Un rol personalizado con ese permiso puede desactivar "Exigir 2FA", bajar el largo mínimo o alargar el cierre por inactividad, y eso afecta también a los administradores.
- **Hallazgo 7 (informativo):** `crm_login` y `crm_trusted` se firman con la misma clave y el mismo formato, sin indicar para qué cookie es cada firma.
- **Hallazgo 8 (informativo):** las filas de `login_rate_limit` solo se borran cuando alguien crea una sesión.
- **Hallazgo 9 (informativo):** los siete archivos de acciones de dominio dicen que no comprueban la sesión, y hoy todos la comprueban.

Los hallazgos 6 (CSP con `'unsafe-inline'`) y 10 (`effect`) están aceptados. El 5 (lista y revocación de dispositivos de confianza) va en su propio spec.

## Alcance

**Incluye:**

- **Hallazgo 3.** La espera creciente (5 fallos libres y luego 1, 2, 4, 8 y 15 minutos) pasa a contarse por par cuenta + IP, en filas `pair:<hmac>` de `login_rate_limit`. `users.failed_login_count` y `locked_until` pasan a ser un tope global por cuenta: el fallo número 50 seguido bloquea 15 minutos y reinicia el contador. Lo mismo para los correos sin cuenta, con su fila `email:<hmac>` como tope global. Vale para el login y para `/account`.
- **Hallazgo 4.** Cambiar Seguridad en `updateSettings` exige los 30 permisos (`includesAll(mine, ALL_PERMISSIONS)`). Regional sigue con `usuarios.editar`. En `/settings`, sin los 30, Seguridad va en solo lectura con su aviso.
- **Hallazgo 7.** Cada HMAC con `AUTH_SECRET` lleva su propósito: `login` (`crm_login`), `trusted` (`crm_trusted`), `email` (`hashLoginEmail`) y `pair` (la clave nueva del par). Sin transición.
- **Hallazgo 8.** `consumeIpAttempt` borra las filas viejas de `login_rate_limit`, como mucho una vez cada 10 minutos por proceso. `createSession` deja de hacerlo.
- **Hallazgo 9.** Sustituir el comentario obsoleto de los siete archivos de acciones de dominio.
- Actualizar `CLAUDE.md` y el estado de los hallazgos en el informe de la auditoría.

**Fuera de alcance:**

- El hallazgo 5 (tabla de dispositivos de confianza, lista y revocación en `/account`): va en su propio spec.
- Los hallazgos 6 y 10, ya aceptados.
- Programar la limpieza con Vercel Schedules (un route handler protegido con un secreto): va con el spec de despliegue.
- Avisar por correo al bloquear una cuenta: el proyecto no envía correos.
- Cambiar el límite por IP (30 peticiones cada 15 minutos) o la espera creciente.
- Migraciones: ninguna.
- Despliegue en producción.

## Modelo de datos

Sin migración.

### `login_rate_limit`

Tres tipos de fila, con la misma tabla:

| Clave | Columnas que usa | Para qué |
|---|---|---|
| `ip:<ip>` o `ip:unknown` | `window_start`, `count`, `updated_at` | Límite por IP (no cambia). |
| `email:<hmac hex>` | `failed_login_count`, `locked_until`, `updated_at` | Tope global de un correo sin cuenta (cambia de significado: ahora es el tope de 50, no la espera creciente). |
| `pair:<hmac hex>` (nueva) | `failed_login_count`, `locked_until`, `updated_at` | Espera creciente de un par cuenta (o correo sin cuenta) + IP. |

- `pair:` + 64 caracteres hexadecimales = 69 caracteres, dentro de `VarChar(80)`.
- La clave del par es `pair:` + `hashAttemptPair(subjectKey, ip)`, donde `subjectKey` es `user:<id_user>` o `email:<hashLoginEmail(correo)>` e `ip` es la de `getRequestIp()` (o `unknown`).
- La fila del par nunca guarda el correo, el `id_user` ni la IP en claro.

### `users`

- `failed_login_count`: fallos seguidos de la cuenta desde cualquier IP; vuelve a 0 al acertar y al llegar a 50.
- `locked_until`: el bloqueo global (15 minutos al llegar a 50).

### Constantes (`features/auth/constants.ts`)

```ts
// Tope global por cuenta: el fallo número 50 seguido, desde cualquier IP,
// bloquea 15 minutos y reinicia el contador (SPEC 30).
export const GLOBAL_MAX_FAILED_LOGINS = 50;
export const GLOBAL_LOCK_MINUTES = 15;
// Limpieza de login_rate_limit: filas sin cambios en 7 días y sin bloqueo
// vigente, como mucho una vez cada 10 minutos por proceso.
export const RATE_LIMIT_RETENTION_DAYS = 7; // se mueve desde session.ts
export const RATE_LIMIT_CLEANUP_INTERVAL_MS = 10 * 60_000;
// Aviso de /settings para quien edita Regional pero no Seguridad.
export const SECURITY_ADMIN_TEXT =
  "Solo un rol con todos los permisos puede cambiar Seguridad.";
```

`MAX_FAILED_LOGINS`, `LOCK_BASE_MINUTES`, `LOCK_MAX_MINUTES`, `MAX_FAILED_COUNT`, `IP_LIMIT` e `IP_WINDOW_MINUTES` no cambian; la espera creciente (`getLockMinutes`) pasa a aplicarse al par.

### Firmas (`features/auth/session.ts`)

```ts
type HmacPurpose = "login" | "trusted" | "email" | "pair";

// Internas: HMAC-SHA256 con AUTH_SECRET de `${purpose}.${data}`.
function sign(purpose: "login" | "trusted", value: unknown): string;
function unsign(purpose: "login" | "trusted", raw: string | undefined): unknown;

// Exportadas
export function hashLoginEmail(email: string): string; // propósito "email"
export function hashAttemptPair(subjectKey: string, ip: string | null): string; // propósito "pair", hex
```

- Todas las HMAC con `AUTH_SECRET` pasan por una única función interna que antepone `"<propósito>."` a lo firmado. Ningún archivo llama a `createHmac` con `AUTH_SECRET` fuera de ella.
- El formato de las cookies no cambia (`base64url(JSON).HMAC`): solo cambia lo que se firma.
- `hashAttemptPair` firma `` `${subjectKey}|${ip ?? "unknown"}` `` y devuelve hexadecimal.

### Reservas (`features/auth/verification.ts`)

```ts
/** De quién es el intento: una cuenta o un correo sin cuenta. */
export type AttemptSubject =
  | { kind: "user"; userId: string }
  | { kind: "email"; emailHash: string };

/**
 * ok: true trae el bloqueo que dejó puesto esta reserva (el del par, el global
 * o el más tardío de los dos; null si ninguno) y lo necesario para deshacerla.
 * ok: false con lockedUntil es un bloqueo vigente; con null, otra petición se
 * adelantó.
 */
export type Reservation =
  | { ok: true; lockedUntil: Date | null; /* datos para deshacer */ }
  | { ok: false; lockedUntil: Date | null };

export async function reserveAttempt(subject: AttemptSubject, ip: string | null, now: Date): Promise<Reservation>;
export async function undoReservation(subject: AttemptSubject, ip: string | null, reservation: Reservation & { ok: true }): Promise<void>;
export async function getAttemptLock(subject: AttemptSubject, ip: string | null, now: Date): Promise<Date | null>;
export async function resetFailures(userId: string, ip: string | null): Promise<void>;
```

- Sustituyen a `reserveUserAttempt`, `reserveUnknownEmailAttempt`, `undoUserReservation` y `getReservedLock`, que desaparecen.
- `isLocked`, `lockedError`, `ipLimitError`, `consumeIpAttempt`, `getDummyPasswordHash`, `acceptTotpCode` y `spendBackupCode` siguen.

## Comportamiento

### Bloqueo por cuenta e IP (hallazgo 3)

**`reserveAttempt(subject, ip, now)`**, antes de comparar la contraseña o el código:

1. **Par.** Sobre la fila `pair:<hashAttemptPair(subjectKey, ip)>`, la misma reserva que hoy hace `reserveUnknownEmailAttempt`: si no existe, la crea con el contador a 1; si existe y tiene un bloqueo vigente, responde `{ ok: false, lockedUntil }` sin escribir; si no, un `updateMany` condicionado al contador leído y a no tener bloqueo vigente (compare-and-swap) escribe el contador + 1 (tope `MAX_FAILED_COUNT`), `updated_at` y, si `getLockMinutes(contador + 1) > 0`, `locked_until`. El contador del par no vuelve a 0 al bloquear. Si otra petición se adelantó (o `P2002` al crear), `{ ok: false, lockedUntil: null }`.
2. **Global.** Sobre `users` (cuenta) o la fila `email:<emailHash>` (correo sin cuenta; se crea si no existe): si tiene un bloqueo vigente, deshace el paso 1 y responde `{ ok: false, lockedUntil }`. Si no, un `updateMany` condicionado al contador leído y a no tener bloqueo vigente escribe:
   - con contador + 1 menor que 50, el contador + 1;
   - con contador + 1 igual a 50, el contador a 0 y `locked_until = now + 15 min`.

   Si otra petición se adelantó, o la cuenta ya no existe, deshace el paso 1 y responde `{ ok: false, lockedUntil: null }`.
3. Responde `{ ok: true, lockedUntil }`, con el bloqueo más tardío que dejaron puesto los pasos 1 y 2, o `null`.

**Tras un fallo:** con `lockedUntil`, la acción responde `lockedError(lockedUntil, now)` ("Demasiados intentos fallidos. Vuelve a intentarlo en N minutos."); si no, su error de siempre. Una reserva rechazada no compara: con `lockedUntil`, `lockedError`; sin él, el error genérico de la acción.

**`undoReservation`** (contraseña correcta que lleva al paso 3 o a `/login/setup`): vuelve el par y el global a su contador y su bloqueo de antes, cada uno con un `updateMany` condicionado a lo que escribió la reserva. Si otra petición los cambió, no toca ese contador.

**`resetFailures(userId, ip)`** (al acertar): pone `users.failed_login_count = 0` y `locked_until = NULL`, y borra la fila del par de esa cuenta con esa IP. Las filas de par de otras IP se quedan: un acierto de la víctima no desbloquea al atacante.

**`getAttemptLock(subject, ip, now)`**: el bloqueo vigente más tardío del par y del global, o `null`, sin escribir. Lo usa `skipTwoFactorSetup` en vez de `isLocked(user.locked_until, now)`.

**Quién reserva:**

| Acción | Sujeto | IP |
|---|---|---|
| `submitPassword` con cuenta | `{ kind: "user", userId }` | `getRequestIp()` |
| `submitPassword` sin cuenta | `{ kind: "email", emailHash: hashLoginEmail(pending.email) }` | `getRequestIp()` |
| `confirmTwoFactorSetup`, `submitCode` | `{ kind: "user", userId }` | `getRequestIp()` |
| `/account`: `changePassword`, `startTwoFactorChange`, `confirmTwoFactorChange` | `{ kind: "user", userId: session.userId }` | `getRequestIp()` |

Un correo sin cuenta pasa por los mismos dos pasos, con los mismos números, que una cuenta real: la respuesta sigue sin revelar qué correos tienen cuenta.

**Escenario de la auditoría tras el cambio:** el atacante, desde la IP A, envía una contraseña errónea cada 15 minutos. Solo bloquea el par (cuenta, A). La víctima, desde la IP B, entra sin esperar; su acierto pone el contador global a 0. Si la víctima no entra en unas 12 horas, el atacante llega a 50 fallos seguidos: la cuenta queda bloqueada 15 minutos y el contador vuelve a 0, así que necesita otros 50.

**Sin `x-real-ip`** (en local, o fuera de Vercel sin un proxy que la fije) todas las peticiones comparten la IP `unknown`: el par se comporta como el bloqueo por cuenta de hoy.

### Firmas con propósito (hallazgo 7)

- `writePendingLogin`, `readPendingLogin` y `parsePendingLogin` firman y comprueban con `"login"`; `trustDevice` y `readTrustedDevices`, con `"trusted"`.
- Un `crm_login` firmado con `"trusted"` (o al revés), o firmado antes de este spec, cuenta como ausente.
- Al desplegar este cambio: los `crm_login` abiertos vuelven a `/login`, los `crm_trusted` existentes dejan de valer (el siguiente login pide el código una vez) y las filas `email:` anteriores quedan huérfanas hasta la limpieza. No hay despliegue, así que no afecta a nadie.

### Limpieza de `login_rate_limit` (hallazgo 8)

- `consumeIpAttempt`, tras contar la petición, llama a `cleanupRateLimits(now)` (interna de `features/auth/verification.ts`).
- `cleanupRateLimits` no hace nada si en este proceso pasaron menos de `RATE_LIMIT_CLEANUP_INTERVAL_MS` desde la última limpieza (variable de módulo, que se escribe antes de borrar). Si no, borra las filas con `updated_at` de hace más de `RATE_LIMIT_RETENTION_DAYS` y sin bloqueo vigente (`locked_until` nulo o no posterior a `now`).
- Si el borrado falla, registra `[auth] limpieza de login_rate_limit falló: <detalle>` (código de Prisma o nombre del error) y la acción sigue: la limpieza nunca hace fallar el login.
- `createSession` deja de borrar filas de `login_rate_limit`.
- Las filas de par actualizan `updated_at` en cada reserva, para que la limpieza no borre un par con actividad reciente.

### Política de Seguridad (hallazgo 4)

**`updateSettings`** (`features/settings/actions.ts`):

1. `requireActionSession()` y `hasPermission("usuarios.editar")`, como hoy.
2. `safeParse`, como hoy.
3. Lee lo guardado con `readSettings()` (ahora exportada de `features/settings/queries.ts`; sin fila, `DEFAULT_SETTINGS`; los valores inválidos, sustituidos como en `getSettings`). Si la lectura falla, `{ ok: false, formError: "server" }`.
4. Si `requireTwoFactor`, `minPasswordLength` o `idleTimeoutMinutes` difieren de lo guardado y `includesAll(await getSessionPermissions(), ALL_PERMISSIONS)` es `false`, responde `{ ok: false, formError: "forbidden" }` sin escribir.
5. Si no, `upsert` y `revalidatePath("/", "layout")`, como hoy.

- `ALL_PERMISSIONS` sale de `features/roles/utils`, `includesAll` de `features/auth/utils` y `getSessionPermissions` de `features/auth/permissions`.
- Cambiar solo Regional sigue pidiendo solo `usuarios.editar`.

**`/settings`:**

- `app/settings/page.tsx` pasa a `SettingsForm` la prop nueva `canEditSecurity = includesAll(permissions, ALL_PERMISSIONS)`.
- `SettingsForm` envuelve `SecuritySection` en un `<fieldset disabled={!canEditSecurity}>`, dentro del `<fieldset>` actual.
- Con `usuarios.editar` y sin los 30 permisos, encima de `SecuritySection` se pinta `<Alert variant="neutral">{SECURITY_ADMIN_TEXT}</Alert>`. Sin `usuarios.editar`, solo el aviso de siempre (`READ_ONLY_TEXT`), no los dos.
- `features/settings/components` no importa de `features/roles`: recibe `canEditSecurity` como `boolean`.

### Comentarios obsoletos (hallazgo 9)

En `features/users/actions.ts`, `features/roles/actions.ts`, `features/settings/actions.ts`, `features/clients/actions.ts`, `features/projects/actions.ts`, `features/tickets/actions.ts` y `features/services/actions/index.ts`, el comentario "Endpoint(s) POST público(s): hasta el spec de autenticación no comprueba(n) la sesión…" se sustituye por:

```ts
// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy
// (regla de CLAUDE.md).
```

### Arquitectura

- `features/settings/actions.ts` pasa a importar `ALL_PERMISSIONS` de `features/roles/utils`, `includesAll` de `features/auth/utils` y `getSessionPermissions` de `features/auth/permissions`. Es la única excepción nueva a "`features/settings` solo usa de otro dominio…".
- `app/settings/page.tsx` importa `ALL_PERMISSIONS` e `includesAll`.
- `features/auth/verification.ts` importa `hashAttemptPair` de `features/auth/session`.
- `RATE_LIMIT_RETENTION_DAYS` se mueve de `features/auth/session.ts` a `features/auth/constants.ts`.

## Plan de implementación

Implementar después del SPEC 29, que toca `submitPassword`, `confirmTwoFactorSetup` y `skipTwoFactorSetup`.
Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions, `cookies()` y `headers()`.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Si las pruebas agotan el límite por IP, borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo.

1. **Comentarios.** Sustituir el comentario obsoleto de los siete archivos de acciones (hallazgo 9).
2. **Firmas con propósito.** Función interna de HMAC con propósito, `sign`/`unsign` con `"login"` y `"trusted"`, `hashLoginEmail` con `"email"` y `hashAttemptPair` con `"pair"` (todavía sin uso). Comprobar que el login completo y "Recordar este dispositivo" siguen funcionando.
3. **Limpieza.** Constantes, `cleanupRateLimits` en `consumeIpAttempt` y quitar el borrado de `createSession`.
4. **Reservas nuevas.** `AttemptSubject`, `reserveAttempt`, `undoReservation`, `getAttemptLock` y `resetFailures(userId, ip)` en `features/auth/verification.ts`, con las constantes del tope global. Todavía conviven con las funciones viejas.
5. **Reservas en el login.** `submitPassword`, `confirmTwoFactorSetup`, `submitCode` y `skipTwoFactorSetup` usan las funciones nuevas; `failedAttempt` y `rejectedAttempt` reciben el `lockedUntil` de la reserva.
6. **Reservas en `/account`.** `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange` usan las funciones nuevas. Borrar `reserveUserAttempt`, `reserveUnknownEmailAttempt`, `undoUserReservation` y `getReservedLock`.
7. **Seguridad en `updateSettings`.** Exportar `readSettings`, comparar Seguridad y exigir los 30 permisos.
8. **Seguridad en `/settings`.** `canEditSecurity`, el `<fieldset>` anidado y `SECURITY_ADMIN_TEXT`.
9. **Actualizar `CLAUDE.md`.** Bloqueo por par y tope global (sustituye "Tras 5 fallos seguidos… el contador ya no vuelve a 0 al bloquear"), filas `pair:` y el nuevo significado de `email:`, firmas con propósito, limpieza en `consumeIpAttempt` (y ya no en `createSession`), `updateSettings` con los 30 permisos para Seguridad, `canEditSecurity` y la excepción de imports de `features/settings`. Marcar los hallazgos 3, 4, 7, 8 y 9 como resueltos en `security/auditoria-seguridad-2026-12-07.md`.

## Criterios de aceptación

**General**

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] Ningún archivo de `features/` contiene "hasta el spec de autenticación".
- [x] `createHmac` con `AUTH_SECRET` solo aparece en la función interna de `features/auth/session.ts`.

**Bloqueo por cuenta e IP** (con Playwright, cada contexto con su cabecera `x-real-ip`, por ejemplo `203.0.113.1` y `203.0.113.2`)

- [x] Cinco contraseñas erróneas desde la IP A bloquean el par: la sexta, desde A, responde "Demasiados intentos fallidos. Vuelve a intentarlo en 1 minuto.".
- [x] Con el par de A bloqueado, la contraseña correcta desde la IP B entra (o pasa al paso 3) sin aviso de bloqueo.
- [x] Tras entrar desde B, `users.failed_login_count` es 0 y la fila `pair:` de A sigue con su bloqueo.
- [x] Con `users.failed_login_count = 49` (puesto a mano en ensayo), una contraseña errónea desde una IP nueva deja `failed_login_count = 0` y `locked_until` a 15 minutos, y la contraseña correcta desde otra IP responde "Demasiados intentos fallidos. Vuelve a intentarlo en 15 minutos.".
- [x] Una contraseña correcta que lleva al paso 3 deja `users.failed_login_count` y el contador de su fila `pair:` con los valores que tenían antes de enviarla.
- [x] Con 20 llamadas simultáneas a `submitPassword` con una contraseña errónea desde una misma IP sobre una cuenta con los contadores a 0, el contador del par queda como mucho en 5 y el par queda bloqueado.
- [x] Un correo sin cuenta se bloquea con los mismos mensajes y los mismos números que una cuenta real, en sus filas `pair:` y `email:`.
- [x] Tres contraseñas actuales erróneas en `/account` suman 3 al par de esa IP y al contador global; la correcta los pone a 0 (borra la fila del par) sin cerrar la sesión.
- [x] Con el par bloqueado, "Ahora no" de `/login/setup` (sin "Exigir 2FA") responde el aviso de bloqueo sin crear la sesión.
- [x] Ninguna fila de `login_rate_limit` contiene un correo, un `id_user` ni una IP en claro, salvo las `ip:` de siempre.

**Firmas**

- [x] Un `crm_trusted` creado antes de este cambio deja de valer: el siguiente login pide el código.
- [x] Copiar el valor de `crm_login` en `crm_trusted` (y al revés) hace que cuente como ausente.
- [x] "Recordar este dispositivo" sigue saltándose el código en el siguiente login.

**Limpieza**

- [x] Una fila de `login_rate_limit` con `updated_at` de hace 8 días y sin bloqueo desaparece tras la siguiente llamada a `startLogin` (en un proceso que no haya limpiado en los últimos 10 minutos).
- [x] Una fila con `updated_at` de hace 8 días y `locked_until` futuro no se borra.
- [x] `createSession` ya no borra filas de `login_rate_limit`.

**Política de Seguridad** (con un rol de prueba que tenga `usuarios.ver` y `usuarios.editar` pero no los 30)

- [x] En `/settings`, Regional se puede editar y Seguridad está deshabilitada con "Solo un rol con todos los permisos puede cambiar Seguridad.".
- [x] Cambiar solo Regional guarda y muestra "Ajustes guardados.".
- [x] Una llamada a `updateSettings` que cambia Seguridad (desde DevTools o Playwright) responde "No tienes permiso para hacer esto." y no cambia la fila.
- [x] Un usuario con el rol Administrador cambia Seguridad como antes.
- [x] Sin `usuarios.editar`, `/settings` muestra solo "Solo lectura: tu rol no permite editar.", sin el aviso de Seguridad.
- [x] Con Playwright, `/settings` no tiene errores en consola ni desborda en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** la espera creciente por par cuenta + IP; lo eligió el usuario. Un atacante desde una IP solo se bloquea a sí mismo, y la víctima entra desde la suya.
- **Sí:** un tope global de 50 fallos seguidos, que bloquea 15 minutos y reinicia el contador; lo eligió el usuario. Una sola IP tarda unas 12 horas en llegar a 50, así que solo puede bloquear la cuenta 15 minutos cada 12 horas. La fuerza bruta distribuida queda en 50 intentos cada 15 minutos por cuenta, con contraseñas de 12 caracteres o más y 2FA.
- **No:** un tope global por ventana de 1 hora. Frena más la fuerza bruta, pero necesita otra fila por cuenta y deja sin uso las columnas de `users`.
- **No:** un tope global sin reinicio (15 minutos por fallo desde el 50). Una sola IP volvería a mantener el bloqueo tras unas 12 horas.
- **No:** avisar por correo al bloquear. El proyecto no envía correos.
- **Sí:** las filas del par en `login_rate_limit`, con la clave como HMAC. Sin migración, y la tabla no guarda correos, usuarios ni IP en claro.
- **Sí:** reusar `users.failed_login_count` y `locked_until` como tope global. Sin migración, y el seed sigue poniéndolos a 0.
- **Sí:** el correo sin cuenta usa los mismos dos niveles. Si no, el bloqueo revelaría qué correos tienen cuenta.
- **Sí:** `/account` usa las mismas reservas. Comparte el contador con el login desde el SPEC 24.
- **Sí:** Seguridad exige los 30 permisos y Regional sigue con `usuarios.editar`; lo eligió el usuario. Es la misma regla que la de la escalada: quien no tiene todos los permisos no relaja la política de quien sí los tiene.
- **No:** exigir solo los 4 permisos de `usuarios`. Un rol personalizado con ellos seguiría pudiendo relajar la política de los administradores.
- **Sí:** el servidor compara Seguridad con lo guardado. "Guardar cambios" envía todo, y cambiar solo Regional no debe pedir más permisos.
- **Sí:** Seguridad en solo lectura con su aviso, no oculta; lo eligió el usuario. Quien edita Regional ve qué política aplica.
- **Sí:** `canEditSecurity` se calcula en la página. `features/settings/components` no importa de `features/roles`.
- **Sí:** el propósito en las cuatro HMAC con `AUTH_SECRET`, sin transición; lo eligió el usuario. No hay despliegue, así que nadie pierde nada.
- **No:** derivar una subclave por propósito. Anteponer el propósito basta y no añade criptografía nueva.
- **No:** aceptar durante 30 días la firma vieja de `crm_trusted`. Código extra para un caso que hoy no existe.
- **Sí:** la limpieza en `consumeIpAttempt`, como mucho cada 10 minutos por proceso; lo eligió el usuario. Corre aunque nadie inicie sesión con éxito y no necesita rutas ni secretos.
- **No:** Vercel Schedules ahora. Exige el primer route handler del proyecto y solo funciona desplegado: va con el spec de despliegue.
- **Sí:** quitar la limpieza de `createSession`. Toda creación de sesión pasa antes por `consumeIpAttempt`, y un solo lugar es más fácil de mantener.
- **Sí:** el hallazgo 5 en su propio spec. Necesita una tabla nueva, otro formato de `crm_trusted` y una tarjeta en `/account`.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Atacante y víctima comparten IP (la misma oficina o NAT): el atacante vuelve a poder bloquear a la víctima. | Se acepta: es el caso del bloqueo actual, limitado a esa red. |
| Sin `x-real-ip` (fuera de Vercel) todas las peticiones comparten `unknown` y el par se comporta como el bloqueo por cuenta de hoy. | Documentado en `CLAUDE.md`: al desplegar fuera de Vercel, el proxy tiene que fijar `x-real-ip`. |
| Un atacante con muchas IP prueba 50 contraseñas cada 15 minutos por cuenta. | Contraseñas de 12 caracteres o más, scrypt con N = 2^17 y 2FA, que también cuenta para el bloqueo. |
| Dos actualizaciones por intento (par y global) dejan una ventana en la que una se escribe y la otra no. | Cada paso es un compare-and-swap; si el global falla, se deshace el par. Una carrera puede dejar un fallo de más en el par, nunca uno de menos. |
| La limpieza corre en cada proceso y, con varios, varias veces cada 10 minutos. | El borrado es idempotente y usa el índice de `updated_at`. |
| Un fallo de la limpieza rompe el login. | Se captura y registra; la acción sigue. |
| Los `crm_trusted` actuales dejan de valer al desplegar. | No hay despliegue; en local, el siguiente login pide el código una vez. |
| `features/settings/actions.ts` importa de `features/roles`. | Se documenta como excepción en `CLAUDE.md`; solo la acción, no los componentes. |
| Probar contra la base principal cambia contadores reales. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- El hallazgo 5 (dispositivos de confianza en una tabla, con lista y revocación).
- Los hallazgos 6 y 10, aceptados.
- Vercel Schedules para la limpieza de `login_rate_limit`.
- Avisos por correo al bloquear una cuenta.
- Cambios en el límite por IP o en la espera creciente.
- Migraciones.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
