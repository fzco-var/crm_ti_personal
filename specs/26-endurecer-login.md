# SPEC 26 — Endurecer el login

> **Estado:** Implementado
> **Depende de:** SPEC 11, SPEC 21, SPEC 22, SPEC 24
> **Fecha:** 2026-12-07
> **Objetivo:** Que el login no se pueda forzar con peticiones en paralelo ni desde una misma IP, no revele qué correos tienen cuenta y use una IP que el navegador no pueda falsear.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-05 (`security/auditoria-seguridad-2026-12-05.md`) encontró cuatro problemas en el login:

- **Hallazgo 2 (media):** el bloqueo se salta con peticiones en paralelo. Cada acción lee `locked_until`, compara y solo después suma el fallo con `registerFailure`. Además, al bloquear, el contador vuelve a 0: cada 15 minutos hay 5 intentos nuevos.
- **Hallazgo 3 (media):** cualquiera que sepa un correo puede bloquear esa cuenta 15 minutos, una y otra vez. No hay límite por IP.
- **Hallazgo 4 (media):** el paso 1 responde distinto si el correo no existe ("No encontramos una cuenta con ese correo.") o si la cuenta está desactivada. El paso 2 muestra además el nombre ("Buenos días, Martín Vidal.") y si la cuenta tiene 2FA ("Después te pediremos el código de tu app autenticadora.").
- **Hallazgo 10 (baja):** la IP de las sesiones sale del primer valor de `x-forwarded-for`, que puede escribir el navegador. Este spec la usa para el límite por IP, así que tiene que ser fiable.

Es el segundo de los cuatro specs de la auditoría (SPEC 25: permisos; SPEC 27: contraseñas; SPEC 28: cabeceras y dependencias).

## Alcance

**Incluye:**

- Reserva atómica del intento antes de comparar la contraseña o el código, en el login y en `/account`.
- Espera creciente por cuenta: tras 5 fallos seguidos, cada fallo bloquea 1, 2, 4, 8 y luego 15 minutos como máximo. El contador solo vuelve a 0 al acertar.
- Límite por IP: 30 peticiones cada 15 minutos entre `startLogin`, `submitPassword`, `confirmTwoFactorSetup` y `submitCode`.
- Respuesta uniforme en el paso 1: siempre se pasa al paso 2, exista o no el correo y esté o no activa la cuenta.
- Paso 2 sin datos de la cuenta: saludo sin nombre, el correo escrito y un texto que no depende de la 2FA.
- Un único error tras la contraseña: "El correo o la contraseña no son correctos.". También vale para las cuentas desactivadas.
- Correos sin cuenta con el mismo bloqueo que una cuenta real, para que el aviso de bloqueo no revele nada.
- Comparación contra un hash ficticio cuando el correo no tiene cuenta, para igualar el tiempo de respuesta.
- IP del cliente solo desde `x-real-ip`, para las sesiones y para el límite.
- Tabla `login_rate_limit` en Neon (migración `17_login_rate_limit`).
- Actualizar `CLAUDE.md`.

**Fuera de alcance:**

- Los hallazgos 5, 6, 8 y 9 (SPEC 27) y 7, 11 y 12 (SPEC 28).
- Redis u otro almacén fuera de Neon.
- Avisar por correo cuando una cuenta se bloquea.
- CAPTCHA, BotID o reglas del firewall de Vercel.
- Límite por IP en las acciones de `/account`: ya exigen sesión.
- Un límite diario de intentos de código aparte de la espera creciente.
- Una pantalla para ver o desbloquear cuentas o IP.
- Cambios en `proxy.ts`.
- Despliegue en producción.

## Modelo de datos

### Tabla nueva `login_rate_limit` (migración `17_login_rate_limit`)

Una fila por clave. Las filas de IP usan `window_start` y `count`. Las de correo sin cuenta usan `failed_login_count` y `locked_until`, igual que `users`.

```prisma
// Límite por IP y bloqueo de correos sin cuenta (SPEC 26).
model login_rate_limit {
  id_rate_limit      String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  key                String    @unique @db.VarChar(80) // "ip:<ip>", "ip:unknown" o "email:<HMAC-SHA256 hex>"
  window_start       DateTime  @default(now()) @db.Timestamp(6) // inicio de la ventana de 15 min (IP)
  count              Int       @default(0) // peticiones en la ventana (IP)
  failed_login_count Int       @default(0) @db.SmallInt // fallos seguidos (correo sin cuenta)
  locked_until       DateTime? @db.Timestamp(6) // NULL sin bloqueo (correo sin cuenta)
  updated_at         DateTime  @default(now()) @db.Timestamp(6)

  @@index([updated_at])
}
```

- Sin relaciones. El correo nunca se guarda en claro: la clave lleva `HMAC-SHA256(AUTH_SECRET, correo en minúsculas y sin espacios)`.
- `users` no cambia: sigue usando `failed_login_count` y `locked_until`.
- `createSession` borra en su transacción las filas con `updated_at` de hace más de 7 días y sin bloqueo vigente.
- El seed no toca esta tabla.

### `PendingLogin` (`features/auth/types/auth.ts`)

```ts
export interface PendingLogin {
  userId: string | null; // null si el correo no tiene cuenta (solo con step "password")
  email: string;         // el correo escrito en el paso 1, recortado; lo muestra el paso 2
  step: "password" | "code" | "setup";
  next: string;
  expiresAt: string;
}
```

Una cookie `crm_login` sin `email` (de antes de este spec) cuenta como ausente.

### Constantes (`features/auth/constants.ts`)

```ts
export const MAX_FAILED_LOGINS = 5;       // ya existe
export const LOCK_BASE_MINUTES = 1;       // reemplaza a LOCK_MINUTES
export const LOCK_MAX_MINUTES = 15;
export const IP_LIMIT = 30;
export const IP_WINDOW_MINUTES = 15;
export const MAX_FAILED_COUNT = 1000;     // tope del contador, por debajo del SmallInt
```

### Funciones

`features/auth/utils.ts` (pura):

```ts
// 0 con menos de 5 fallos; si no, min(15, 1 · 2^(fallos − 5)) minutos: 1, 2, 4, 8, 15, 15…
export function getLockMinutes(failedCount: number): number;
```

`features/auth/session.ts`:

```ts
// Solo x-real-ip, cortada a 45; null si no está. Reemplaza al getClientIp actual.
export async function getRequestIp(): Promise<string | null>;
// HMAC-SHA256 con AUTH_SECRET del correo normalizado, en hexadecimal.
export function hashLoginEmail(email: string): string;
```

`features/auth/verification.ts` (sigue con `server-only` e importando `lib/db`):

```ts
type Reservation =
  | { ok: true; count: number; previousLockedUntil: Date | null }
  | { ok: false; lockedUntil: Date | null }; // null: otra petición se adelantó

// Cuenta el intento como fallo ANTES de comparar (compare-and-swap sobre failed_login_count).
export async function reserveUserAttempt(userId: string, now: Date): Promise<Reservation>;
// Lo mismo sobre la fila "email:<hmac>" de login_rate_limit (la crea si no existe).
export async function reserveUnknownEmailAttempt(emailHash: string, now: Date): Promise<Reservation>;
// Deshace la reserva de una contraseña correcta que lleva al paso 3 o a /login/setup.
export async function undoUserReservation(userId: string, reservation: { count: number; previousLockedUntil: Date | null }): Promise<void>;
// Suma 1 a la IP; devuelve null si se permite o la hora en que acaba la ventana.
export async function consumeIpAttempt(ip: string | null, now: Date): Promise<Date | null>;
// El hash scrypt de una contraseña aleatoria, calculado una vez por proceso.
export async function getDummyPasswordHash(): Promise<string>;
// Siguen: lockedError, resetFailures, acceptTotpCode, spendBackupCode.
// Desaparecen: registerFailure e isLocked (si nada más lo usa).
```

## Comportamiento

### Reserva atómica y espera creciente (hallazgos 2 y 3)

`reserveUserAttempt(userId, now)`:

1. Lee `failed_login_count` (`n`) y `locked_until`. Si `locked_until` es posterior a `now`, devuelve `{ ok: false, lockedUntil }` sin escribir.
2. Hace un `updateMany` condicionado a `failed_login_count = n` y a que `locked_until` sea nulo o no posterior a `now`. Escribe `failed_login_count = min(n + 1, MAX_FAILED_COUNT)` y, si `getLockMinutes(n + 1) > 0`, `locked_until = now + getLockMinutes(n + 1)` minutos.
3. Si actualizó una fila, devuelve `{ ok: true, count: n + 1, previousLockedUntil }`. Si no, otra petición se adelantó: relee y devuelve `{ ok: false, lockedUntil }` (bloqueada) o `{ ok: false, lockedUntil: null }`.

Después de reservar:

- **Acierto que crea la sesión** (o acierto en `/account`): `resetFailures` (contador a 0 y `locked_until` nulo), como ahora.
- **Contraseña correcta que lleva al paso 3 o a `/login/setup`:** `undoUserReservation`, con un `updateMany` condicionado a `failed_login_count = count`, que vuelve a `count − 1` y a `previousLockedUntil`. Si otra petición cambió el contador, no deshace nada. Así el contador se conserva, como en el SPEC 21.
- **Fallo:** no escribe nada más; el fallo ya está contado y, si tocaba, el bloqueo ya está puesto.
- **`{ ok: false, lockedUntil }`:** responde `lockedError(lockedUntil, now)` sin comparar.
- **`{ ok: false, lockedUntil: null }`:** responde el error genérico de la acción sin comparar ("No pudimos iniciar sesión. Inténtalo de nuevo." en el login, "No pudimos guardar los cambios. Inténtalo de nuevo." en `/account`).

Resultado: con 200 peticiones a la vez, como mucho una por valor del contador llega a comparar, y la quinta ya deja la cuenta bloqueada antes de comparar.

Espera por fallos seguidos:

| Fallos seguidos | Bloqueo tras el fallo |
|---|---|
| 1 a 4 | ninguno |
| 5 | 1 min |
| 6 | 2 min |
| 7 | 4 min |
| 8 | 8 min |
| 9 o más | 15 min |

Acciones que usan la reserva:

- Login: `submitPassword`, `confirmTwoFactorSetup` y `submitCode`. `skipTwoFactorSetup` sigue rechazando una cuenta bloqueada sin reservar.
- `/account`: `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange`. En `changePassword`, con la contraseña actual correcta, `resetFailures` va antes de comprobar que la nueva sea distinta.

### Límite por IP (hallazgo 3)

- `startLogin`, `submitPassword`, `confirmTwoFactorSetup` y `submitCode` llaman a `consumeIpAttempt(await getRequestIp(), now)` tras validar el formato de sus campos y antes de leer `crm_login` o la base.
- Cada llamada suma 1, acierte o no. Con más de 30 en la ventana de 15 minutos, la acción responde "Demasiados intentos desde tu conexión. Vuelve a intentarlo en N minutos." (N redondeado hacia arriba, mínimo 1; "minuto" en singular) sin consultar la cuenta.
- La ventana es fija: empieza con la primera petición y, al vencer, la siguiente la reinicia con `count = 1`.
- Sin `x-real-ip` (desarrollo local), la clave es `"ip:unknown"`, compartida.
- Si dos peticiones crean la misma fila a la vez (`P2002`), se reintenta una vez.

### Respuesta uniforme (hallazgo 4)

**Paso 1 (`startLogin`):**

- Valida el formato como ahora ("Escribe tu correo." y "Escribe un correo válido…").
- Busca la cuenta. Exista o no, esté o no activa, escribe `crm_login` con `step: "password"`, `email` (el escrito) y `userId` (el de la cuenta, o `null`), y devuelve `{ ok: true }`.
- Desaparecen "No encontramos una cuenta con ese correo." y el aviso de cuenta desactivada del paso 1.

**Paso 2 (`/login/password`):**

- La página solo lee `crm_login` (sin consultar la base). Sin progreso válido, redirige a `/login`, como ahora.
- `PasswordStep` recibe solo `email`. El saludo es "Buenos días." sin nombre, y el texto bajo el título es siempre "Si tu cuenta usa verificación en dos pasos, después te pediremos un código.". Desaparecen la prop `name`, la prop `nextStep` y `NEXT_STEP_TEXT`.

**`submitPassword`:**

1. Límite por IP.
2. Lee `crm_login`. Si `userId` es `null` o la cuenta ya no existe, sigue como **correo sin cuenta**:
   - `reserveUnknownEmailAttempt(hashLoginEmail(email), now)`. Bloqueada, `lockedError`.
   - Compara con `getDummyPasswordHash()` (mismo coste que una cuenta real) y responde "El correo o la contraseña no son correctos.".
3. Con cuenta: `reserveUserAttempt`. Bloqueada, `lockedError`.
4. Compara con `verifyPassword`. Si no coincide, o si la cuenta está desactivada (coincida o no), responde "El correo o la contraseña no son correctos.". No borra `crm_login`.
5. Si coincide y está activa, sigue como ahora (`getNextLoginStep`), con `undoUserReservation` antes de pasar al paso 3 o a `/login/setup`, y `resetFailures` antes de crear la sesión.

Desaparece "La contraseña no coincide. Revisa si tienes Bloq Mayús activado.". El paso 3, `/login/setup` y su saludo con nombre no cambian: solo se llega con la contraseña correcta. Si la cuenta se desactiva entre pasos, siguen respondiendo "Esta cuenta está desactivada…".

### IP fiable (hallazgo 10)

- `getRequestIp()` lee solo `x-real-ip` (en Vercel la fija la plataforma) y nunca `x-forwarded-for`.
- `createSession` guarda esa IP en `session.ip`. En local queda `NULL`, y el panel de sesiones muestra "IP desconocida".
- El límite por IP usa la misma función.

### Arquitectura

- `features/auth/verification.ts` sigue siendo el único archivo de `features/auth`, junto con `session.ts`, `permissions.ts` y `actions.ts`, que importa `lib/db`. No hay archivos nuevos con `lib/db`.
- `features/account/actions.ts` importa `reserveUserAttempt` en lugar de `isLocked` y `registerFailure`.
- `app/login/password/page.tsx` deja de importar `getPendingLoginUser`, `readTrustedDevices` y `getNextLoginStep`.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions, `headers()` y `cookies()`.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Para probar el límite por IP en local, enviar `x-real-ip` a mano (por ejemplo, con `fetch` desde Playwright) o aceptar la clave compartida `"ip:unknown"`.

1. **Tabla.** Modelo `login_rate_limit` en `prisma/schema.prisma`, `npx prisma generate` y la migración `17_login_rate_limit` con `migrate diff` (sin BOM), aplicada con `migrate deploy` en la rama de ensayo. Nada la usa todavía.
2. **IP fiable.** `getRequestIp()` en `features/auth/session.ts`, solo con `x-real-ip`; `createSession` la usa. Desaparece `getClientIp`.
3. **Núcleo.** Constantes, `getLockMinutes`, `hashLoginEmail`, `reserveUserAttempt`, `undoUserReservation`, `reserveUnknownEmailAttempt`, `consumeIpAttempt`, `getDummyPasswordHash` y la limpieza de filas viejas en `createSession`. Nada más las usa todavía.
4. **Reserva en el login.** `submitPassword`, `confirmTwoFactorSetup` y `submitCode` reservan antes de comparar, con `undoUserReservation` donde toca. Se quita `registerFailure` del login. Los mensajes no cambian todavía.
5. **Reserva en `/account`.** `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange` reservan antes de comparar. Se quitan `registerFailure` e `isLocked` si ya nada los usa, y `LOCK_MINUTES`.
6. **Límite por IP.** `consumeIpAttempt` en `startLogin`, `submitPassword`, `confirmTwoFactorSetup` y `submitCode`.
7. **Respuesta uniforme.** `PendingLogin` con `email` y `userId` nulo, `startLogin` sin errores de cuenta, `submitPassword` con el camino del correo sin cuenta y el error único, y `/login/password` sin nombre ni texto de 2FA.
8. **Actualizar `CLAUDE.md`.** La sección del login (paso 1 uniforme, error único, `crm_login` con `email`, bloqueo con espera creciente y reserva atómica, límite por IP, `x-real-ip`), la tabla `login_rate_limit`, la migración `17_login_rate_limit` (aplicada en ensayo; en la principal con `migrate deploy` tras el merge) y las funciones nuevas de `verification.ts` y `session.ts`.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `17_login_rate_limit` está aplicada en la rama de ensayo.
- [x] En `/login`, un correo sin cuenta, el de una cuenta desactivada y el de una cuenta activa llevan los tres a `/login/password`, que muestra el correo escrito, "Buenos días." (o la variante de la hora) sin nombre y "Si tu cuenta usa verificación en dos pasos, después te pediremos un código.".
- [x] En `/login/password`, una contraseña errónea, cualquier contraseña de un correo sin cuenta y la contraseña correcta de una cuenta desactivada responden "El correo o la contraseña no son correctos.".
- [x] Con la contraseña correcta de una cuenta activa, el login sigue al paso 3, a `/login/setup` o al CRM, como antes.
- [x] Ningún archivo de `features/auth` ni de `app/login` contiene "No encontramos una cuenta con ese correo." ni "La contraseña no coincide.".
- [x] Con 5 contraseñas erróneas seguidas a una cuenta activa, la quinta responde "Demasiados intentos fallidos. Vuelve a intentarlo en 1 minuto.". Pasado el minuto, otra errónea responde "… en 2 minutos.".
- [x] Con 5 contraseñas a un correo sin cuenta, la quinta responde el mismo "Demasiados intentos fallidos. Vuelve a intentarlo en 1 minuto.", y `login_rate_limit` tiene una fila `email:<hmac>` sin el correo en claro.
- [x] Tras entrar con éxito, `users.failed_login_count` es 0 y `locked_until` es nulo.
- [x] Una contraseña correcta que lleva al paso 3 deja `failed_login_count` con el mismo valor que tenía antes de enviarla.
- [x] Con 20 llamadas simultáneas a `submitPassword` con una contraseña errónea sobre una cuenta con el contador a 0 (`Promise.all` desde DevTools o Playwright), `failed_login_count` queda como mucho en 5 y la cuenta queda bloqueada.
- [x] Con 20 llamadas simultáneas a `submitCode` con códigos erróneos, `failed_login_count` queda como mucho en 5.
- [x] En `/account`, 5 contraseñas actuales erróneas en "Cambiar contraseña" bloquean la cuenta 1 minuto sin cerrar la sesión actual.
- [x] Con la misma `x-real-ip`, la llamada 31 a las acciones del login en 15 minutos responde "Demasiados intentos desde tu conexión. Vuelve a intentarlo en N minutos." sin escribir en `users`. Con otra `x-real-ip`, el login funciona.
- [x] Una petición con `x-forwarded-for: 1.2.3.4` y sin `x-real-ip` crea una sesión con `ip` nula, y `/users/[id]` la muestra con "IP desconocida".
- [x] Ningún archivo del proyecto lee `x-forwarded-for`.
- [x] Una cookie `crm_login` de antes de este spec (sin `email`) lleva a `/login` al abrir `/login/password`.
- [x] Con Playwright, `/login` y `/login/password` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** respuesta uniforme en el paso 1 y error único tras la contraseña. Cierra la enumeración en vez de solo frenarla; lo eligió el usuario. Contradice el SPEC 11, que mostraba "No encontramos una cuenta…".
- **No:** mantener los mensajes del SPEC 11 y confiar solo en el límite por IP. Un atacante con varias IP seguiría enumerando.
- **Sí:** la contraseña correcta de una cuenta desactivada también da el error único. Si no, la contraseña revelaría el estado de la cuenta; lo eligió el usuario.
- **Sí:** quitar el nombre y el texto de la 2FA del paso 2. Revelaban la cuenta antes de la contraseña.
- **Sí:** comparar con un hash ficticio para los correos sin cuenta. Sin él, la respuesta sin scrypt sería más rápida y delataría el correo.
- **Sí:** bloquear también los correos sin cuenta, con el mismo contador y la misma espera. Si no, el aviso de bloqueo solo aparecería en cuentas reales; lo eligió el usuario.
- **No:** ocultar el bloqueo tras el error genérico. El usuario legítimo no sabría que está bloqueado.
- **Sí:** reservar el intento con un compare-and-swap sobre `failed_login_count` y poner el bloqueo antes de comparar. Es atómico sin SQL crudo, que el proyecto solo usa en el seed.
- **No:** `SELECT … FOR UPDATE` con `$queryRaw`. Rompería la regla de no usar SQL crudo fuera del seed.
- **Sí:** espera creciente (1, 2, 4, 8 y 15 minutos) y contador que solo vuelve a 0 al acertar. Un tercero bloquea poco tiempo al principio, y un atacante ya no recupera 5 intentos cada 15 minutos; lo eligió el usuario.
- **No:** bloqueo por par (cuenta, IP). Un atacante con muchas IP tendría 5 intentos por IP.
- **No:** un límite diario de códigos aparte. Con la espera creciente queda un intento cada 15 minutos (unos 96 al día).
- **Sí:** límite de 30 peticiones por IP cada 15 minutos, contando todas las llamadas a las 4 acciones. El paso 1 ya no falla, así que contar solo los fallos lo dejaría sin freno; lo eligió el usuario.
- **No:** límite por IP en `/account`. Sus acciones ya exigen sesión y comparten el bloqueo por cuenta; lo eligió el usuario.
- **Sí:** reserva atómica y espera creciente también en `/account`, compartiendo el contador con el login. Sus funciones están en `verification.ts`; lo eligió el usuario.
- **Sí:** contadores en una tabla de Neon. El volumen del CRM es bajo y no hace falta otro servicio; lo eligió el usuario.
- **No:** Redis (Upstash). Su TTL nativo y su velocidad no compensan un servicio, variables y una dependencia más. Conviene si el tráfico del login crece mucho o si ya se usa Redis para otra cosa.
- **No:** contadores en memoria. No sirven con varias instancias ni en serverless.
- **No:** GraphQL como almacén. Es un lenguaje de consulta para APIs, no una base de datos.
- **Sí:** una sola tabla `login_rate_limit` para IP y correos sin cuenta, con clave de texto única e `id_rate_limit` UUID, como los demás ID.
- **Sí:** el correo sin cuenta se guarda como HMAC con `AUTH_SECRET`. Un SHA-256 simple se revertiría con un diccionario de correos.
- **Sí:** IP solo desde `x-real-ip`; lo eligió el usuario. En Vercel la fija la plataforma.
- **No:** una variable de entorno para elegir la cabecera, ni `ipAddress()` de `@vercel/functions`. Añaden configuración o una dependencia para el mismo resultado.
- **Sí:** clave compartida `"ip:unknown"` sin `x-real-ip`. En local todo comparte un contador, pero nadie se libra del límite quitando la cabecera.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Fuera de Vercel, un proxy que no fije `x-real-ip` deja todas las peticiones en `"ip:unknown"`, y 30 peticiones bloquean el login de todos durante 15 minutos. | Se documenta en `CLAUDE.md`: al desplegar fuera de Vercel, revisar `getRequestIp()`. |
| En desarrollo local, las pruebas agotan las 30 peticiones de `"ip:unknown"`. | Borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo, o enviar `x-real-ip` distintas. |
| Un usuario legítimo no sabe si escribió mal el correo. | Se acepta: el paso 2 muestra el correo escrito con "Cambiar". |
| Un tercero sigue pudiendo bloquear una cuenta conocida, aunque menos tiempo. | La espera empieza en 1 minuto y el límite por IP frena a una sola IP. Con muchas IP, se acepta. |
| Dos peticiones legítimas a la vez (doble clic) dan "Inténtalo de nuevo" en una. | Los formularios se deshabilitan mientras envían. |
| Las filas de correos sin cuenta se borran a los 7 días sin uso, y los contadores de `users` no. Tras 7 días, un correo sin cuenta vuelve a empezar desde 0 y uno real no. | Se acepta: hace falta acumular fallos, esperar una semana y comparar, y el límite por IP lo frena. |
| La tabla crece durante un ataque con muchas IP o correos. | `@@index([updated_at])` y borrado de filas de más de 7 días en cada `createSession`. |
| La reserva deja el bloqueo puesto si la acción falla entre reservar y comparar (por ejemplo, la base). | El bloqueo dura como mucho lo que toca a ese fallo, y el siguiente acierto lo quita. |
| Probar contra la base principal cambia contadores reales. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- Contraseña propia en `updateUser`, temporal obligatoria, dispositivos de confianza y scrypt (SPEC 27).
- Cabeceras de seguridad, `matcher` del proxy y dependencias (SPEC 28).
- Redis u otro almacén fuera de Neon.
- Avisos por correo de bloqueo.
- CAPTCHA, BotID o reglas del firewall.
- Límite por IP en `/account`.
- Límite diario de códigos.
- Pantalla para ver o desbloquear cuentas o IP.
- Cambios en `proxy.ts`.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
