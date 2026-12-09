# SPEC 31 — Códigos 2FA por cuenta, IPv6 por prefijo y caducidad de la contraseña temporal

> **Estado:** Implementado
> **Depende de:** SPEC 22, SPEC 26, SPEC 27, SPEC 30
> **Fecha:** 2026-12-08
> **Objetivo:** Cerrar los hallazgos 1, 2 y 3 de la auditoría del 2026-12-08. Quien tenga la contraseña no podrá repartir entre muchas IP las pruebas del código 2FA, un bloque IPv6 contará como una sola conexión y una contraseña temporal sin usar dejará de servir a las 72 horas.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-08 (`security/auditoria-seguridad-2026-12-08.md`) dejó tres hallazgos nuevos:

- **Hallazgo 1 (media):** el SPEC 30 pasó la espera creciente a cada par cuenta + IP y dejó como único límite por cuenta un tope global de 50 fallos seguidos, que vuelve a 0 al bloquear. Los fallos de código 2FA usan esos mismos contadores. Con IP suficientes, quien tenga la contraseña puede probar unos 4.800 códigos al día por cuenta. Con un TOTP de 6 dígitos y ventana de ±1 intervalo, eso da ~1,4 % de acertar al día y ~35 % en un mes. Antes del SPEC 30 eran ~100 pruebas al día.
- **Hallazgo 2 (baja):** el límite por IP (`ip:<ip>`) y el par (`pair:<hmac>`) usan la dirección completa de `x-real-ip`. Un cliente IPv6 suele tener un bloque `/64` entero, así que puede estrenar una dirección en cada petición y saltarse los dos.
- **Hallazgo 3 (baja):** `password_temporary` obliga a cambiar la contraseña al entrar, pero no tiene plazo. Con la 2FA "Pendiente", la contraseña temporal es el único factor de la cuenta: quien la use primero configura la 2FA en su teléfono. Además, suele enviarse por correo o chat, donde queda guardada.

Los tres tocan el login (`features/auth/actions.ts` y `features/auth/verification.ts`) y ninguno necesita migración. Por eso van juntos.

## Alcance

**Incluye:**

- **Hallazgo 1.** Un contador de fallos de **código** por cuenta, sin IP, con la espera creciente de `getLockMinutes` (4 fallos libres y luego 1, 2, 4, 8 y 15 minutos), que no vuelve a 0 al bloquear. Va en una fila `code:<hmac>` de `login_rate_limit` y se suma al par y al tope global en `submitCode`, `confirmTwoFactorSetup` y, en `/account`, `startTwoFactorChange` y `confirmTwoFactorChange`. Solo un código correcto lo pone a 0.
- **Hallazgo 2.** Antes de usarla como clave, la IP se reduce a su prefijo: IPv4 tal cual, IPv6 a su `/64` y una IPv4 escrita como IPv6 (`::ffff:a.b.c.d`) a su IPv4. Vale para el límite por IP y para el par. La sesión sigue guardando la IP completa.
- **Hallazgo 3.** Una contraseña temporal caduca 72 horas después de ponerla (`password_changed_at`). Caducada, `submitPassword` responde el error único de credenciales. `/users` y `/users/[id]` la muestran como "Temporal, vencida".
- Actualizar `CLAUDE.md` y el estado de los hallazgos en el informe de la auditoría.

**Fuera de alcance:**

- Marcar en `/users/[id]` las cuentas con muchos códigos erróneos seguidos (la sugerencia opcional del hallazgo 1). Puede ir en un spec posterior.
- La caducidad de una contraseña definida al crear un usuario sin "Pedir que la cambie en su primer inicio de sesión": no es temporal.
- Rotar la contraseña de ejemplo en la base principal (hallazgo 4): es una tarea operativa con `prisma/rotate-demo-passwords.ts`.
- Los hallazgos 5 (dispositivos de confianza), 6 (CSP) y 7 (`effect`).
- Cambiar el límite por IP, la espera creciente del par o el tope global.
- Migraciones: ninguna.
- Despliegue en producción.

## Modelo de datos

Sin migración.

### `login_rate_limit`

Una fila nueva, con las columnas que ya usan `pair:` y `email:`:

| Clave | Columnas que usa | Para qué |
|---|---|---|
| `ip:<prefijo>` o `ip:unknown` | `window_start`, `count`, `updated_at` | Límite por IP. Cambia la clave: ahora es el prefijo (hallazgo 2). |
| `pair:<hmac hex>` | `failed_login_count`, `locked_until`, `updated_at` | Espera creciente de un par cuenta (o correo sin cuenta) + prefijo de IP. |
| `email:<hmac hex>` | `failed_login_count`, `locked_until`, `updated_at` | Tope global de un correo sin cuenta (no cambia). |
| `code:<hmac hex>` (nueva) | `failed_login_count`, `locked_until`, `updated_at` | Espera creciente de los códigos 2FA de una cuenta, desde cualquier IP. |

- `code:` + 64 caracteres hexadecimales = 69 caracteres, dentro de `VarChar(80)`.
- La clave del par se calcula sobre el prefijo, no sobre la IP completa.
- `ip:` + un prefijo IPv6 (como `2001:db8:85a3:8d3::/64`) cabe en `VarChar(80)`: el más largo, `ffff:ffff:ffff:ffff::/64`, da 27 caracteres.
- La limpieza de `cleanupRateLimits` cubre también las filas `code:` (borra las que llevan 7 días sin cambios y no tienen un bloqueo vigente).

### `users`

Sin cambios. La caducidad se calcula con `password_temporary` y `password_changed_at`, que ya escriben `createUser` (el valor por defecto `now()`), `updateUser` con contraseña temporal (`updateWithTemporaryPassword`), `prisma/rotate-demo-passwords.ts` y el seed.

### Constantes

```ts
// features/users/constants.ts
// Una contraseña temporal sin cambiar deja de servir a las 72 horas.
export const TEMPORARY_PASSWORD_MAX_AGE_HOURS = 72;
```

`MAX_FAILED_LOGINS`, `LOCK_BASE_MINUTES`, `LOCK_MAX_MINUTES`, `MAX_FAILED_COUNT`, `GLOBAL_MAX_FAILED_LOGINS`, `GLOBAL_LOCK_MINUTES`, `IP_LIMIT` e `IP_WINDOW_MINUTES` no cambian. El contador de códigos usa `getLockMinutes`, igual que el par.

### Firmas (`features/auth/session.ts`)

```ts
type HmacPurpose = "login" | "trusted" | "email" | "pair" | "code";

/** HMAC con propósito "code" del id de usuario, en hexadecimal: la clave `code:<hmac>`. */
export function hashCodeCounterKey(userId: string): string;
```

Pasa por `authHmac`, como las demás: sigue siendo el único `createHmac` con `AUTH_SECRET`.

### Prefijo de IP (`lib/ip.ts`, nuevo)

```ts
/**
 * La parte de la IP que identifica una conexión, para el límite por IP y el
 * par: IPv4 tal cual; IPv6 con sus 4 primeros grupos, en minúsculas y sin
 * ceros a la izquierda, más "::/64"; "::ffff:a.b.c.d" como "a.b.c.d"; una
 * cadena que no es IP, tal cual. null con null.
 */
export function getIpPrefix(ip: string | null): string | null;
```

- Solo importa de `node:net` (`isIP`), como `lib/password.ts` y `lib/totp.ts` solo importan de `node:crypto`.
- Expande `::` antes de cortar: `2001:db8::1` da `2001:db8:0:0::/64`, y `2001:0DB8:0000:0000:1:2:3:4` da lo mismo.
- Solo la importa `features/auth/verification.ts`.

### Reservas (`features/auth/verification.ts`)

```ts
/** Qué se comprueba: la contraseña o un código 2FA (TOTP o de respaldo). */
export type AttemptFactor = "password" | "code";

export async function reserveAttempt(subject: AttemptSubject, ip: string | null, now: Date, factor: AttemptFactor): Promise<Reservation>;
export async function undoReservation(subject: AttemptSubject, ip: string | null, reservation: Reservation & { ok: true }): Promise<void>;
export async function getAttemptLock(subject: AttemptSubject, ip: string | null, now: Date): Promise<Date | null>;
export async function resetFailures(userId: string, ip: string | null, factor: AttemptFactor): Promise<void>;
```

- `Reservation` con `ok: true` guarda también el snapshot del contador de códigos (o `null` si `factor` es `"password"`), para deshacerlo.
- `factor: "code"` solo se usa con `{ kind: "user" }`: un correo sin cuenta nunca llega a un código.

### Utilidades de usuarios (`features/users/utils.ts`)

```ts
/** true si la contraseña es temporal y se puso hace TEMPORARY_PASSWORD_MAX_AGE_HOURS o más. */
export function isTemporaryPasswordExpired(
  passwordTemporary: boolean,
  passwordChangedAt: string | Date,
  now: Date,
): boolean;
```

La usan `submitPassword` (en el servidor, con la fila de `users`) y los componentes de `/users` (en el navegador, con `useNow`). `features/auth` ya importa de `features/users/utils`.

## Comportamiento

### Contador de códigos por cuenta (hallazgo 1)

**`reserveAttempt(subject, ip, now, factor)`**, antes de comparar:

1. **Códigos** (solo con `factor: "code"`). Sobre la fila `code:<hashCodeCounterKey(userId)>`, la misma reserva que el par: si no existe, la crea con el contador a 1; si tiene un bloqueo vigente, responde `{ ok: false, lockedUntil }` sin escribir nada más; si no, un `updateMany` condicionado al contador leído y a no tener bloqueo vigente escribe el contador + 1 (tope `MAX_FAILED_COUNT`), `updated_at` y, si `getLockMinutes(contador + 1) > 0`, `locked_until`. No vuelve a 0 al bloquear. Si otra petición se adelantó (o `P2002` al crear), `{ ok: false, lockedUntil: null }`.
2. **Par**, como hoy, sobre el prefijo de la IP. Si lo rechaza, deshace el paso 1.
3. **Global**, como hoy. Si lo rechaza, deshace los pasos 2 y 1.
4. Responde `{ ok: true, lockedUntil }`, con el bloqueo más tardío de los tres, o `null`.

Con `factor: "password"` se saltan el paso 1 y su deshacer: los fallos de contraseña no tocan la fila `code:`.

**`undoReservation`** deshace también el contador de códigos si la reserva lo tocó. Hoy solo se llama con `factor: "password"` (contraseña correcta que lleva al paso 3 o a `/login/setup`), así que en la práctica no lo toca.

**`resetFailures(userId, ip, factor)`** (al acertar): como hoy, pone a 0 el global y borra la fila del par de ese prefijo. Con `factor: "code"`, además, borra la fila `code:` de la cuenta. Con `"password"`, no la toca: acertar la contraseña no demuestra el segundo factor.

**`getAttemptLock(subject, ip, now)`**: el bloqueo vigente más tardío del par, del global y, con `{ kind: "user" }`, de la fila `code:`. `skipTwoFactorSetup` lo sigue usando: con códigos erróneos en `/login/setup`, "Ahora no" también espera.

**Quién reserva y quién reinicia:**

| Acción | `reserveAttempt` | `resetFailures` al acertar |
|---|---|---|
| `submitPassword` (con o sin cuenta) | `"password"` | `"password"` (con `"session"`, por un dispositivo de confianza) |
| `confirmTwoFactorSetup` | `"code"` | `"code"` |
| `skipTwoFactorSetup` | (no reserva; `getAttemptLock`) | `"password"` |
| `submitCode` (TOTP y respaldo) | `"code"` | `"code"` |
| `/account` `changePassword` | `"password"` | `"password"` |
| `/account` `startTwoFactorChange` (código actual) | `"code"` | `"code"` |
| `/account` `confirmTwoFactorChange` (código del teléfono nuevo) | `"code"` | `"code"` |

Los mensajes no cambian. Con el bloqueo de la reserva, "Demasiados intentos fallidos. Vuelve a intentarlo en N minutos." (`lockedError`; en `/account`, su `lockedText`); si no, el error de la acción.

**Ritmo resultante:** desde cualquier número de IP, una cuenta admite unos 9 códigos erróneos en los primeros 15 minutos y luego 1 cada 15 minutos: unos 100 al día (~0,03 % de acertar al día), como antes del SPEC 30.

**Riesgo aceptado:** quien tenga la contraseña puede mantener bloqueado el paso del código de la víctima (como mucho 15 minutos entre intentos). Solo llega al paso 3 quien ya conoce la contraseña, y eso ya es un incidente: es preferible a dejarle adivinar el código. Un dispositivo de confianza vigente no pasa por el paso 3, así que la víctima entra desde él.

### IPv6 por prefijo (hallazgo 2)

- `consumeIpAttempt(ip, now)` usa la clave `ip:<getIpPrefix(ip) ?? "unknown">`.
- La clave del par usa `hashAttemptPair(subjectKey, getIpPrefix(ip))`, en `reserveAttempt`, `undoReservation`, `getAttemptLock` y `resetFailures`. Las acciones siguen pasando la IP de `getRequestIp()`: la reducción se hace dentro de `features/auth/verification.ts`.
- `getRequestIp()` no cambia, y `createSession` sigue guardando la IP completa en `session.ip`, que solo se muestra en los paneles de sesiones.
- Dos dispositivos de la misma casa u oficina con IPv6 suelen compartir `/64`, y por tanto límite y par. Es lo mismo que ya pasa con IPv4 detrás de un NAT.
- Las filas `ip:` y `pair:` creadas antes de este cambio con una IPv6 completa quedan huérfanas, y la limpieza las borra en 7 días. No hay despliegue, así que no afecta a nadie.
- Sin `x-real-ip` (en local) todo sigue siendo `ip:unknown`.

### Caducidad de la contraseña temporal (hallazgo 3)

**`submitPassword`:**

1. Como hoy, reserva el intento (`"password"`) y compara la contraseña.
2. Si coincide, la cuenta está activa y `isTemporaryPasswordExpired(user.password_temporary, user.password_changed_at, now)` es `true`, la trata como incorrecta: responde `failedAttempt(reservation.lockedUntil, now, WRONG_CREDENTIALS_ERROR)` ("El correo o la contraseña no son correctos."). El intento queda contado como fallo y no rehace el hash.
3. Si no, sigue como hoy (paso 3, `/login/setup`, dispositivo de confianza o cambio obligatorio).

- La caducidad se comprueba solo en `submitPassword`. Una vez pasada la contraseña, los pasos siguientes (`/login/verify`, `/login/setup` y `/login/change-password`) se completan aunque las 72 horas venzan entretanto: `crm_login` dura como mucho 10 minutos.
- `select` de `submitPassword` añade `password_changed_at`.
- Una contraseña temporal caducada no cambia la base: sigue con `password_temporary = true`. Para que el usuario pueda volver a entrar, un administrador le define otra contraseña temporal en `/users/[id]` ("Definir contraseña temporal"), que vuelve a escribir `password_changed_at` y da otras 72 horas.
- Una contraseña definida al crear un usuario **sin** "Pedir que la cambie en su primer inicio de sesión" no es temporal y no caduca.
- Las contraseñas temporales que da `prisma/rotate-demo-passwords.ts --apply` caducan igual: hay que repartirlas en 72 horas, y las que nadie use dejan de servir solas.

**`/users` (listado):**

- La fila de un usuario con la contraseña temporal caducada dice "Temporal, vencida" (en `text-danger`) en vez de "Temporal, aún sin cambiar" (`text-warning`).
- Hasta que `useNow` tenga la hora del navegador, muestra "Temporal, aún sin cambiar", como hoy.
- El resumen ("1 con contraseña temporal") no cambia.

**`/users/[id]` (tarjeta Contraseña):**

- Caducada: "Temporal, vencida. Define otra contraseña temporal para que pueda entrar.". Sin caducar: "Temporal, aún sin cambiar.", como hoy.
- En la cuenta propia no puede pasar: quien tiene sesión ya cambió su contraseña temporal.

**Seed:** Valentina Soto se siembra con la contraseña temporal puesta hace 3 días (72 horas), así que aparece vencida y no puede entrar. Es el caso de prueba de la caducidad; `data/users.ts` no cambia. Para probar su primer acceso, definirle otra contraseña temporal desde `/users/[id]`.

### Arquitectura

- `lib/ip.ts` es nuevo y solo importa de `node:net`. Lo importa solo `features/auth/verification.ts`.
- `features/auth/verification.ts` importa además `hashCodeCounterKey` de `features/auth/session`.
- `features/auth/actions.ts` importa `isTemporaryPasswordExpired` de `features/users/utils`, que ya era su única dependencia de `features/users` (junto con `PasswordField`).
- `features/users/utils.ts` importa `TEMPORARY_PASSWORD_MAX_AGE_HOURS` de `features/users/constants.ts`.
- `features/account/actions.ts` pasa `factor` a `reserveAttempt` y a `resetFailures`, sin imports nuevos.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions y `headers()`.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Si las pruebas agotan el límite por IP, borrar la fila `ip:unknown` (o la del prefijo usado) de `login_rate_limit` en la rama de ensayo.

1. **Prefijo de IP.** `lib/ip.ts` con `getIpPrefix`. Comprobarlo con un script de `tsx` en el scratchpad (IPv4, IPv6 comprimida y expandida, mayúsculas, `::ffff:a.b.c.d`, `::1`, cadena inválida y `null`).
2. **IPv6 en las claves.** `consumeIpAttempt` y la clave del par usan `getIpPrefix`.
3. **Firma `code`.** `"code"` en `HmacPurpose` y `hashCodeCounterKey`.
4. **Contador de códigos.** `AttemptFactor`, el paso 1 de `reserveAttempt`, su snapshot en `Reservation`, `undoReservation`, `getAttemptLock` y `resetFailures(userId, ip, factor)`.
5. **Login.** `submitPassword`, `confirmTwoFactorSetup`, `skipTwoFactorSetup` y `submitCode` pasan `factor` según la tabla.
6. **`/account`.** `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange` pasan `factor` según la tabla.
7. **Caducidad.** `TEMPORARY_PASSWORD_MAX_AGE_HOURS`, `isTemporaryPasswordExpired` y la comprobación en `submitPassword`.
8. **Interfaz de `/users`.** "Temporal, vencida" en el listado y en `/users/[id]`, con `useNow`.
9. **Actualizar `CLAUDE.md`.** Fila `code:` y propósito `"code"`, `factor` en `reserveAttempt` y `resetFailures`, `lib/ip.ts` y el prefijo en las claves `ip:` y `pair:`, la caducidad de 72 horas, "Temporal, vencida" y el caso de Valentina Soto en el seed. Marcar los hallazgos 1, 2 y 3 como resueltos en `security/auditoria-seguridad-2026-12-08.md`.

## Criterios de aceptación

**General**

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `createHmac` con `AUTH_SECRET` solo aparece en `authHmac` (`features/auth/session.ts`).
- [x] `lib/ip.ts` solo importa de `node:net`, y solo lo importa `features/auth/verification.ts`.

**Contador de códigos** (con Playwright, cada contexto con su `x-real-ip`; la contraseña correcta de un usuario con la 2FA activa)

- [x] Cinco códigos erróneos en `/login/verify`, cada uno desde una IP distinta (`203.0.113.1` a `203.0.113.5`), bloquean los códigos: el sexto, desde `203.0.113.6`, responde "Demasiados intentos fallidos. Vuelve a intentarlo en 1 minuto." sin comparar.
- [x] Tras ese bloqueo, la fila `code:` de la cuenta tiene `failed_login_count = 5` y `locked_until` a 1 minuto, y ninguna fila `pair:` llega a 5.
- [x] Cinco contraseñas erróneas desde la IP A no crean ni cambian la fila `code:`; la contraseña y el código correctos desde la IP B entran.
- [x] Un código correcto borra la fila `code:` de la cuenta y pone a 0 `users.failed_login_count`.
- [x] Un código de respaldo erróneo cuenta en la fila `code:` igual que un TOTP erróneo.
- [x] Con la fila `code:` bloqueada, entrar desde un navegador con un dispositivo de confianza vigente no pide código y no responde el aviso de bloqueo.
- [x] Con 20 llamadas simultáneas a `submitCode` con un código erróneo sobre una cuenta con los contadores a 0, el contador de la fila `code:` queda como mucho en 5.
- [x] En `/login/setup`, cinco códigos erróneos desde IP distintas bloquean los códigos, y "Ahora no" (sin "Exigir 2FA") responde el aviso de bloqueo sin crear la sesión.
- [x] En `/account`, tres códigos actuales erróneos en "Cambiar de teléfono" suman 3 a la fila `code:`. El correcto la borra sin cerrar la sesión.
- [x] En `/account`, tres contraseñas actuales erróneas no crean ni cambian la fila `code:`.
- [x] Ninguna fila `code:` contiene el `id_user` en claro.

**IPv6 por prefijo**

- [x] `getIpPrefix` devuelve `203.0.113.7` para `203.0.113.7`, `2001:db8:0:0::/64` para `2001:db8::1` y para `2001:0DB8:0000:0000:1:2:3:4`, `203.0.113.7` para `::ffff:203.0.113.7`, `0:0:0:0::/64` para `::1`, `abc` para `abc` y `null` para `null`.
- [x] 31 llamadas a `startLogin`, cada una con una dirección distinta de `2001:db8:1:2::/64` en `x-real-ip`, hacen que la 31.ª responda "Demasiados intentos desde tu conexión. Vuelve a intentarlo en N minutos.", y solo existe la fila `ip:2001:db8:1:2::/64`.
- [x] Con 5 contraseñas erróneas desde direcciones distintas de un mismo `/64`, la sexta desde otra dirección de ese `/64` responde "Demasiados intentos fallidos. Vuelve a intentarlo en 1 minuto.".
- [x] Una contraseña correcta desde otra dirección del mismo `/64` borra esa fila `pair:` al acertar.
- [x] Con IPv4, el límite por IP y el par se comportan como antes (la clave `ip:` es la dirección).
- [x] `session.ip` y el panel de sesiones de `/users/[id]` y `/account` siguen mostrando la IP completa.

**Caducidad de la contraseña temporal**

- [x] Un usuario al que se define una contraseña temporal en `/users/[id]` entra con ella y pasa a `/login/change-password` (o a la 2FA antes, según su estado).
- [x] Con `password_changed_at` de hace 73 horas (puesto a mano en ensayo) y la contraseña temporal correcta, `submitPassword` responde "El correo o la contraseña no son correctos." y suma 1 al par y al global.
- [x] Con `password_changed_at` de hace 71 horas, la misma contraseña entra.
- [x] Con un dispositivo de confianza vigente y la contraseña temporal caducada, `submitPassword` responde el mismo error y no crea la sesión.
- [x] Un usuario creado sin "Pedir que la cambie en su primer inicio de sesión" entra con su contraseña aunque `password_changed_at` sea de hace 73 horas.
- [x] Valentina Soto, recién sembrada, aparece como "Temporal, vencida" en `/users` y no puede entrar con la contraseña de ejemplo. Tras definirle otra contraseña temporal, aparece "Temporal, aún sin cambiar" y entra.
- [x] En `/users/[id]` de un usuario con la contraseña temporal caducada se lee "Temporal, vencida. Define otra contraseña temporal para que pueda entrar.".
- [x] Con Playwright, `/users` y `/users/[id]` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** un contador de códigos por cuenta, sin IP, además del par y del global. El argumento del par (que un tercero no bloquee una cuenta ajena) no vale para el paso 3: solo llega quien ya conoce la contraseña.
- **Sí:** la espera creciente de `getLockMinutes`, sin volver a 0 al bloquear. Es la del par y la del bloqueo por cuenta anterior al SPEC 30: ~100 códigos al día por cuenta.
- **No:** bajar el tope global (50) para todos. También frenaría la fuerza bruta de códigos, pero devolvería a la contraseña el bloqueo de cuentas ajenas que resolvió el SPEC 30.
- **No:** una columna nueva en `users` para los fallos de código. La fila `code:` en `login_rate_limit` no necesita migración y reutiliza la reserva del par.
- **Sí:** la clave `code:` como HMAC con propósito propio. La tabla sigue sin guardar usuarios en claro, y la clave no coincide con la de ningún par.
- **Sí:** acertar la contraseña no reinicia el contador de códigos. Solo un código correcto lo pone a 0.
- **Sí:** `/account` usa el mismo contador de códigos. Comparte contadores con el login desde el SPEC 24.
- **No:** avisar a la víctima ni marcar la cuenta en `/users/[id]` tras muchos códigos erróneos. Es útil, pero amplía el alcance: va en un spec posterior si se quiere.
- **Sí:** IPv6 por `/64`. Es el bloque que se asigna a un cliente final, y cambiar de dirección dentro de él no cuesta nada.
- **No:** agrupar por `/48` o `/56`. Juntaría a clientes distintos de un mismo proveedor y los bloquearía entre sí.
- **Sí:** reducir la IP dentro de `features/auth/verification.ts` y dejar `getRequestIp()` igual. La sesión sigue mostrando la IP real, y las acciones no cambian.
- **Sí:** 72 horas para la contraseña temporal. Da tiempo a un fin de semana y deja poco margen a una contraseña olvidada en un chat.
- **No:** un plazo configurable en `/settings`. Añade una columna (migración) y una política más para un valor que no necesita cambiar.
- **Sí:** la contraseña temporal caducada da el error único de credenciales y cuenta como fallo, igual que la contraseña correcta de una cuenta desactivada (SPEC 26). No revela que la contraseña era correcta.
- **No:** un mensaje "Tu contraseña temporal venció". Confirmaría a quien la interceptó que era la correcta. El administrador ve "Temporal, vencida" en `/users`.
- **Sí:** comprobar la caducidad solo en `submitPassword`. Lo que viene después ya exige `crm_login`, que dura 10 minutos.
- **Sí:** no tocar `data/users.ts`. Que Valentina Soto aparezca vencida al sembrar sirve como caso de prueba.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Quien tenga la contraseña puede mantener bloqueado el paso del código de la víctima. | Se acepta: ya es un incidente, y la respuesta es cambiar la contraseña ("Definir contraseña temporal" en `/users/[id]` o `/account`). Un dispositivo de confianza vigente no pasa por el paso 3. |
| Tres contadores por intento de código (código, par y global) dejan una ventana en la que unos se escriben y otros no. | Cada paso es un compare-and-swap y, si uno rechaza, se deshacen los anteriores. Una carrera puede dejar un fallo de más, nunca uno de menos. |
| Varios dispositivos IPv6 de una misma red comparten `/64`, así que comparten límite y par. | Es lo mismo que con IPv4 detrás de un NAT: 30 peticiones cada 15 minutos sobra para una casa u oficina pequeña. |
| `x-real-ip` llega con un formato inesperado (con puerto o entre corchetes). | `getIpPrefix` devuelve tal cual lo que no es IP: se comporta como hoy. Al desplegar, comprobar el formato que fija la plataforma. |
| Un usuario no usa su contraseña temporal a tiempo y no puede entrar. | El administrador ve "Temporal, vencida" y le define otra desde `/users/[id]`. |
| Las contraseñas temporales de `rotate-demo-passwords.ts` caducan antes de repartirse. | Repartirlas en 72 horas, o definir otras desde `/users/[id]`. |
| Probar contra la base principal cambia contadores y contraseñas reales. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- El aviso en `/users/[id]` tras muchos códigos erróneos seguidos.
- La caducidad de contraseñas que no son temporales.
- La rotación de la contraseña de ejemplo en la base principal (hallazgo 4).
- Los hallazgos 5, 6 y 7 de la auditoría del 2026-12-08.
- Cambios en el límite por IP, la espera creciente del par o el tope global.
- Migraciones.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
