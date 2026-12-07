# SPEC 27 — Endurecer las contraseñas

> **Estado:** Implementado
> **Depende de:** SPEC 12, SPEC 21, SPEC 22, SPEC 24, SPEC 25, SPEC 26
> **Fecha:** 2026-12-07
> **Objetivo:** Que la contraseña propia solo se cambie desde "Mi cuenta", que una contraseña temporal obligue a cambiarla antes de entrar, que cambiar la contraseña anule los dispositivos de confianza y que scrypt use los parámetros recomendados.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-05 (`security/auditoria-seguridad-2026-12-05.md`) encontró cuatro problemas con las contraseñas:

- **Hallazgo 5 (media):** `updateUser` acepta `temporaryPassword` también en la cuenta propia. Quien tenga una sesión robada cambia la contraseña del dueño sin pedir la actual ni cerrar sesiones, saltándose `/account`.
- **Hallazgo 6 (media):** `password_temporary` solo es un aviso. El login no la mira, así que una contraseña temporal sirve para siempre. Además, cuando un administrador pone una contraseña temporal a otro usuario, las sesiones abiertas de ese usuario siguen activas.
- **Hallazgo 8 (baja):** `crm_trusted` se salta la 2FA 30 días y solo se anula con `two_factor_reset_at`. Cambiar la contraseña no la anula: quien copió la cookie y consigue la contraseña nueva entra sin 2FA.
- **Hallazgo 9 (baja):** scrypt usa N = 2^14. OWASP recomienda N = 2^17 con r = 8 y p = 1.

Es el tercero de los cuatro specs de la auditoría (SPEC 25: permisos; SPEC 26: login; SPEC 28: cabeceras y dependencias).

## Alcance

**Incluye:**

- `updateUser` rechaza `temporaryPassword` en la cuenta propia. En `/users/[id]` de la cuenta propia, "Definir contraseña temporal" está `disabled` y se lee "Para cambiar tu contraseña, ve a Mi cuenta.", con "Mi cuenta" enlazado a `/account`.
- Contraseña temporal de otro usuario (`updateUser`): en una transacción guarda el hash, borra todas sus sesiones y anula sus dispositivos de confianza.
- Paso obligatorio del login `/login/change-password`: tras la contraseña y la 2FA (o el dispositivo de confianza), si `password_temporary` es `true`, pide una contraseña nueva. La sesión solo se crea después de cambiarla.
- Columna nueva `users.trust_reset_at` (migración `18_trust_reset_at`) que anula toda confianza concedida antes. La escriben `changePassword` (`/account`) y la contraseña temporal de `updateUser`.
- scrypt con N = 2^17 (r = 8, p = 1). Los hashes antiguos se siguen verificando y se rehacen con los parámetros nuevos al acertar la contraseña en el login.
- Actualizar `CLAUDE.md`.

**Fuera de alcance:**

- Los hallazgos 7, 11 y 12 (SPEC 28).
- Guardar los dispositivos de confianza en la base, listarlos o revocarlos uno a uno.
- "Enviar enlace de restablecimiento" de `/users/[id]`: sigue siendo solo un aviso de ejemplo, también en la cuenta propia.
- Recuperar la contraseña por correo.
- Caducidad de contraseñas o historial de contraseñas usadas.
- Revisar las contraseñas ya guardadas contra el largo mínimo de la política.
- Cambiar `createUser`: la casilla "pedir cambio en el primer inicio" (`forcePasswordChange`) se mantiene y sigue decidiendo `password_temporary`.
- Cambios en "Restablecer 2FA" y "Cambiar de teléfono": siguen escribiendo `two_factor_reset_at`.
- Despliegue en producción.

## Modelo de datos

### Columna nueva `users.trust_reset_at` (migración `18_trust_reset_at`)

```prisma
model users {
  // …
  trust_reset_at DateTime? @db.Timestamp(6) // último cambio de contraseña que anula los dispositivos de confianza (SPEC 27)
}
```

- `NULL` si nunca se anuló. Solo añade la columna: no hay `UPDATE` de datos.
- El seed no la toca, como las columnas de la 2FA.
- `two_factor_reset_at` no cambia de significado: la escriben "Restablecer 2FA" y "Cambiar de teléfono".

### `PendingLogin.step` (`features/auth/types/auth.ts`)

```ts
step: "password" | "code" | "setup" | "change"; // "change": contraseña temporal pendiente de cambiar
```

`crm_login` con `step: "change"` siempre lleva `userId`.

### Confianza vigente (`features/auth/utils.ts`)

```ts
// getNextLoginStep recibe también trustResetAt.
user: {
  id: string;
  twoFactorActive: boolean;
  twoFactorResetAt: string | null;
  trustResetAt: string | null;
}
```

`hasValidTrust` exige que la confianza se concediera (vencimiento − `TRUST_DEVICE_DAYS`) después de `two_factor_reset_at` **y** de `trust_reset_at`.

### scrypt (`lib/password.ts`)

```ts
const COST = 131072;                 // N = 2^17 (antes 16384)
const MAX_MEMORY = 256 * 1024 * 1024; // maxmem para hashear y verificar (N = 2^17 necesita ~128 MB)
// true si el hash no es scrypt$… o sus N, r o p no son los actuales.
export function needsRehash(stored: string): boolean;
```

`lib/password.ts` sigue importando solo de `node:crypto`.

### Acción nueva (`features/auth/actions.ts`)

```ts
// Paso /login/change-password. No llama a requireActionSession: no hay sesión todavía.
export async function changeTemporaryPassword(input: {
  newPassword: unknown;
}): Promise<LoginActionResult>;
```

## Comportamiento

### Contraseña propia en `updateUser` (hallazgo 5)

- Tras las comprobaciones de permiso y escalada, si `id === session.userId` y llega `temporaryPassword`, responde `{ ok: false, formError: "No puedes cambiar tu propia contraseña aquí." }` sin escribir nada.
- Sin `temporaryPassword`, la cuenta propia se sigue editando como ahora (nombre, apellido, usuario y correo; el rol no).
- En `UserEditForm` con `account.id === sessionUserId`: "Definir contraseña temporal" está `disabled` y, bajo los botones, "Para cambiar tu contraseña, ve a Mi cuenta." con "Mi cuenta" enlazado a `/account`, igual que el aviso de "Restablecer 2FA".

### Contraseña temporal de otro usuario (hallazgo 6)

`updateUser` con `temporaryPassword` sobre otro usuario escribe en una transacción:

1. `password` (hash nuevo), `password_temporary = true`, `password_changed_at = now()` y `trust_reset_at = now()`, junto con los demás campos.
2. `deleteUserSessions(tx, id)`: todas sus sesiones.

Sin `temporaryPassword`, `updateUser` no cambia: no borra sesiones ni toca `trust_reset_at`. El navegador del usuario afectado va a `/login` en su siguiente petición.

### Paso obligatorio `/login/change-password` (hallazgo 6)

El paso va después de la 2FA, para que la contraseña temporal sola no permita cambiar la contraseña. Cada acción que hoy crea la sesión, si `password_temporary` es `true`, en su lugar escribe `crm_login` con `step: "change"` (mismo `userId`, `email` y `next`) y lleva a `/login/change-password`:

| Acción | Hoy | Con contraseña temporal |
|---|---|---|
| `submitPassword` con paso `"session"` (dispositivo de confianza) | `resetFailures`, `createSession`, `redirect(next)` | `resetFailures`, `crm_login` con `"change"`, devuelve `{ ok: true, step: "change" }` y `PasswordStep` navega a `/login/change-password` |
| `submitCode` | `resetFailures`, `trustDevice` si se pidió, `createSession`, `redirect(next)` | `resetFailures`, `trustDevice` si se pidió, `crm_login` con `"change"`, `redirect("/login/change-password")` |
| `confirmTwoFactorSetup` | activa la 2FA, `createSession`, devuelve `{ backupCodes, next }` | activa la 2FA, `resetFailures`, `crm_login` con `"change"`, sin sesión; devuelve `{ backupCodes, next: "/login/change-password" }` |
| `skipTwoFactorSetup` | `createSession`, `redirect(next)` | `crm_login` con `"change"`, `redirect("/login/change-password")` |

- En `/login/setup`, "Entrar al CRM" (tras guardar los códigos) hace `router.replace(next)`, así que lleva al paso nuevo.
- `app/login/setup/page.tsx` se vuelve a pintar en la respuesta de `confirmTwoFactorSetup`: con `crm_login` en `step: "change"` pinta `SetupStep` con `setup={null}` (como hoy con sesión y sin `crm_login`), en vez de redirigir, para que se vean los códigos.

**Página** `app/login/change-password/page.tsx` (comparte `app/login/layout.tsx`):

- Dentro de `<Suspense>` tras `connection()`, lee `getPendingLoginUser()` y `getSecurityPolicy()`. Sin progreso, o con otro paso, redirige como las demás páginas del login.
- Pinta `ChangePasswordStep` (`features/auth/components/change-password-step.tsx`) con el nombre del usuario y `minPasswordLength`.
- Marca el paso "Contraseña" de `LOGIN_STEPS`.
- Saludo con nombre, como el paso 3 ("Buenos días, Martín Vidal."). Título "Elige una contraseña nueva". Texto "Tu contraseña es temporal. Elige una nueva para entrar al CRM.".
- Un `PasswordField` ("Contraseña nueva", `Mínimo N caracteres`, con el medidor de fuerza y el generador que ya tiene) y el botón "Guardar y entrar", deshabilitado mientras envía. El navegador valida con `getPasswordError(password, minLength)` antes de enviar.
- La página se reinicia al entrar por un enlace con `useRouter().bfcacheId` como `key`, como los demás pasos.

**`changeTemporaryPassword({ newPassword })`:**

1. Valida el tipo y el largo máximo antes de tocar la base. Exige `AUTH_SECRET` (`missingSecret()`).
2. Límite por IP (`ipLimited()`), como las otras acciones del login.
3. Lee `crm_login`. Sin él, o con un paso distinto de `"change"`, responde `LOGIN_EXPIRED`.
4. Lee el usuario (`active`, `password`, `password_temporary`). Si no existe o `password_temporary` ya es `false`, `LOGIN_EXPIRED`. Si está desactivado, borra `crm_login` y responde "Esta cuenta está desactivada…" (`INACTIVE_ERROR`).
5. Relee el mínimo con `getSecurityPolicy()` y valida con `getPasswordSchema(minLength)`. Si no cumple, responde el error de `getPasswordError` ("Usa al menos N caracteres.", u otro del esquema).
6. Si `verifyPassword(newPassword, password)` coincide, responde "Elige una contraseña distinta de la temporal.". No cuenta como fallo: el usuario ya demostró la contraseña y la 2FA.
7. En una transacción, un `updateMany` condicionado a `id_user`, `password_temporary = true` y `password` igual al hash leído escribe el hash nuevo, `password_temporary = false` y `password_changed_at = now()`. Si no actualizó ninguna fila (otra pestaña se adelantó), `LOGIN_EXPIRED`. En la misma transacción, `deleteUserSessions(tx, userId)`.
8. `createSession`, `clearPendingLogin` y, fuera del `try`, `redirect(next)`.

- No escribe `trust_reset_at`: el administrador ya lo escribió al poner la temporal, y una confianza concedida en este mismo login (`submitCode`) es legítima.
- No reserva intentos (`reserveUserAttempt`): no compara ningún secreto que no se haya demostrado ya.
- Registra `[auth] changeTemporaryPassword falló: <detalle>` sin la contraseña. Un fallo de la base responde "No pudimos iniciar sesión. Inténtalo de nuevo.".

**`proxy.ts`:** `/login/change-password` exige `crm_login` con `step: "change"`. Con otro paso lleva al de su progreso, y `crm_login` con `step: "change"` lleva desde `/login/password`, `/login/verify` y `/login/setup` a `/login/change-password`. Con sesión, lleva a `/dashboard`, como los demás pasos.

### Dispositivos de confianza (hallazgo 8)

- `submitPassword` lee `trust_reset_at` y lo pasa a `getNextLoginStep`.
- Escriben `trust_reset_at = now()`:
  - `changePassword` (`/account`), en su transacción. Anula también la confianza del navegador actual: el próximo login en él pide el código.
  - `updateUser` con `temporaryPassword` sobre otro usuario.
- No la escriben `changeTemporaryPassword`, `createUser`, "Restablecer 2FA" ni "Cambiar de teléfono" (estos dos ya anulan con `two_factor_reset_at`).
- La cookie `crm_trusted` no cambia de formato ni se borra: la confianza anulada se ignora al leerla.

### scrypt (hallazgo 9)

- `hashPassword` usa N = 131072, r = 8, p = 1 y `maxmem = MAX_MEMORY`. `verifyPassword` pasa el mismo `maxmem` y sigue leyendo N, r y p del hash guardado, así que los hashes con N = 16384 siguen valiendo.
- En `submitPassword`, con la contraseña correcta y la cuenta activa, si `needsRehash(user.password)`, rehace el hash con un `updateMany` condicionado a `id_user` y al hash leído. No cambia `password_changed_at` ni `password_temporary`. Si falla, registra `[auth] rehash falló: <detalle>` y el login sigue.
- `getDummyPasswordHash()` usa `hashPassword`, así que el correo sin cuenta paga el mismo coste nuevo.
- El seed cifra `DEMO_PASSWORD` con los parámetros nuevos.

### Arquitectura

- `features/auth/components/change-password-step.tsx` importa `PasswordField` (`features/users/components/password-field.tsx`), como `features/account`. Es una excepción nueva a "`features/auth` solo importa de otro dominio `features/users/utils`".
- `getPasswordError` está en `features/users/utils.ts` (no en `schemas.ts`): `features/auth/utils.ts` lo usa en `getNewPasswordErrorText`, que comparten `ChangePasswordStep` y `changeTemporaryPassword`. Por eso `features/auth/actions.ts` no importa `getPasswordSchema` (lo usa `getPasswordError` por dentro); sí importa `deleteUserSessions` de `features/auth/session.ts`.
- Ningún archivo nuevo importa `lib/db`.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions, `redirect` y `cookies()`.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Si las pruebas agotan el límite por IP, borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo.

1. **Columna.** `trust_reset_at` en `prisma/schema.prisma`, `npx prisma generate` y la migración `18_trust_reset_at` con `migrate diff` (sin BOM), aplicada con `migrate deploy` en la rama de ensayo. Nada la usa todavía.
2. **Confianza anulada.** `getNextLoginStep` y `hasValidTrust` con `trustResetAt`; `submitPassword` la lee; `changePassword` escribe `trust_reset_at = now()` en su transacción.
3. **scrypt.** `COST`, `MAX_MEMORY` y `needsRehash` en `lib/password.ts`, y el rehash en `submitPassword`. Medir con un script `tsx` cuánto tarda un hash.
4. **`updateUser`.** Rechazo de `temporaryPassword` en la cuenta propia, transacción con `deleteUserSessions` y `trust_reset_at` para otro usuario, y el botón `disabled` con el aviso en `UserEditForm`.
5. **Paso nuevo.** `step: "change"` en `PendingLogin`, `proxy.ts`, `changeTemporaryPassword`, `app/login/change-password/page.tsx` y `ChangePasswordStep`. Nada lleva todavía a él.
6. **Conectar el paso.** `submitPassword`, `submitCode`, `confirmTwoFactorSetup` y `skipTwoFactorSetup` llevan a `/login/change-password` con contraseña temporal; `PasswordStep` navega con `step: "change"`; `/login/setup` pinta los códigos con `crm_login` en `step: "change"`.
7. **Actualizar `CLAUDE.md`.** `updateUser` y la cuenta propia, el paso `/login/change-password` y `changeTemporaryPassword`, `step: "change"` en `crm_login` y en `proxy.ts`, `trust_reset_at` y quién la escribe, los parámetros de scrypt y el rehash, la migración `18_trust_reset_at` (aplicada en ensayo; en la principal con `migrate deploy` tras el merge) y la excepción de importaciones de `features/auth`.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `18_trust_reset_at` está aplicada en la rama de ensayo.
- [x] En `/users/[id]` de la cuenta propia, "Definir contraseña temporal" está `disabled` y se lee "Para cambiar tu contraseña, ve a Mi cuenta." con un enlace a `/account`.
- [x] Llamar a `updateUser` con el `id` de la sesión y `temporaryPassword` responde "No puedes cambiar tu propia contraseña aquí." y no cambia `users.password`.
- [x] Al definir una contraseña temporal a otro usuario con sesión abierta en otro navegador, `session` queda sin filas de ese usuario, su `trust_reset_at` tiene la hora del cambio y ese navegador va a `/login` en su siguiente petición.
- [x] Un usuario con contraseña temporal y 2FA activa, tras la contraseña y el código, llega a `/login/change-password` sin fila en `session`.
- [x] Un usuario con contraseña temporal y dispositivo de confianza vigente llega a `/login/change-password` justo tras la contraseña.
- [x] Un usuario con contraseña temporal y 2FA "Pendiente" configura la 2FA, ve sus 10 códigos de respaldo y "Entrar al CRM" lo lleva a `/login/change-password`.
- [x] Con "Exigir 2FA" desactivada, "Ahora no" en `/login/setup` lleva a `/login/change-password` a un usuario con contraseña temporal.
- [x] `/login/change-password` muestra el saludo con nombre, "Elige una contraseña nueva", "Tu contraseña es temporal. Elige una nueva para entrar al CRM." y marca el paso "Contraseña".
- [x] En `/login/change-password`, la contraseña temporal responde "Elige una contraseña distinta de la temporal." y no cambia `failed_login_count`.
- [x] Una contraseña más corta que el mínimo de la política se rechaza en el navegador y también en `changeTemporaryPassword`.
- [x] Una contraseña nueva válida crea la sesión, lleva a `next` (o a `/dashboard`) y deja `password_temporary = false` y `password_changed_at` con la hora del cambio.
- [x] Sin `crm_login`, o con `crm_login` en otro paso, abrir `/login/change-password` lleva a `/login` o al paso de su progreso.
- [x] Con `crm_login` en `step: "change"`, abrir `/login/password`, `/login/verify` o `/login/setup` lleva a `/login/change-password`.
- [x] Un usuario sin contraseña temporal entra como antes, sin pasar por `/login/change-password`.
- [x] Tras cambiar la contraseña en `/account`, `trust_reset_at` tiene la hora del cambio y el siguiente login en un navegador de confianza pide el código.
- [x] Un dispositivo marcado como de confianza en `submitCode` durante el cambio obligatorio sigue siendo de confianza en el siguiente login.
- [x] Un hash nuevo de `hashPassword` empieza por `scrypt$131072$8$1$`.
- [x] Un usuario con un hash `scrypt$16384$…` entra con su contraseña, y después su `users.password` empieza por `scrypt$131072$` sin que cambie `password_changed_at`.
- [x] En la máquina de desarrollo, `hashPassword` tarda menos de 1 segundo (script `tsx`).
- [x] `npx prisma db seed` termina sin errores y las 6 cuentas de ejemplo entran con `crm-demo-2026`.
- [x] Con Playwright, `/login/change-password` y `/users/[id]` de la cuenta propia no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** paso nuevo del login antes de crear la sesión; lo eligió el usuario. Ninguna pantalla ni acción del CRM es alcanzable con la contraseña temporal, sin tocar `requireSession` ni `requireActionSession`.
- **No:** crear la sesión y limitarla mientras la contraseña sea temporal. Obligaría a que `proxy.ts`, `requireSession` y `requireActionSession` miraran `password_temporary`, y cualquier olvido dejaría un hueco.
- **Sí:** el cambio va después de la 2FA. Con solo la contraseña temporal, un tercero no puede fijar una contraseña propia.
- **Sí:** ruta `/login/change-password`; lo eligió el usuario. Sigue los segmentos en inglés del proyecto.
- **Sí:** el paso nuevo marca "Contraseña" en `LOGIN_STEPS`, sin añadir un cuarto paso visible. La mayoría de usuarios no pasan por él.
- **Sí:** `changeTemporaryPassword` no reserva intentos ni cuenta fallos. No compara un secreto nuevo: la contraseña y la 2FA ya se demostraron.
- **Sí:** `changeTemporaryPassword` usa el límite por IP. Es una acción del login sin sesión, como las otras cuatro.
- **Sí:** `changeTemporaryPassword` no escribe `trust_reset_at`. El administrador ya lo hizo al poner la temporal, y la confianza concedida en el mismo login es del usuario legítimo.
- **Sí:** al poner una contraseña temporal a otro usuario se borran sus sesiones y se anula su confianza; lo eligió el usuario. Si se puso por sospecha de robo, nada del atacante sobrevive.
- **Sí:** la casilla `forcePasswordChange` de `/users/new` se mantiene; lo eligió el usuario. El administrador decide si la primera contraseña es temporal.
- **Sí:** columna nueva `trust_reset_at`; lo eligió el usuario. Separa "anular confianza por contraseña" de "restablecer la 2FA".
- **No:** reutilizar `two_factor_reset_at`. Evita la migración, pero el nombre dejaría de describir lo que hace.
- **No:** tabla `trusted_device` con listado y revocación en `/account`. Es la solución completa, pero amplía mucho el spec; puede ir en uno propio.
- **Sí:** cambiar la contraseña en `/account` anula también la confianza del navegador actual; lo eligió el usuario. Una regla sin excepciones, a cambio de pedir el código una vez.
- **Sí:** en `/users/[id]` de la cuenta propia, "Definir contraseña temporal" `disabled` con enlace a "Mi cuenta"; lo eligió el usuario. Es el mismo patrón que "Restablecer 2FA".
- **No:** ocultar la tarjeta "Contraseña" en la cuenta propia. Se perdería la información de cuándo se cambió.
- **Sí:** scrypt con N = 2^17, r = 8 y p = 1, como OWASP; lo eligió el usuario.
- **No:** N = 2^16. Gasta la mitad de memoria, pero queda por debajo de la recomendación.
- **Sí:** rehacer el hash al acertar en el login; lo eligió el usuario. Las cuentas activas pasan a los parámetros nuevos sin pedir nada.
- **Sí:** el rehash no bloquea el login si falla. Es una mejora oportunista; el hash viejo sigue siendo válido.
- **No:** rehacer en `/account` o en `/login/change-password`. Allí ya se escribe un hash nuevo con los parámetros nuevos.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| N = 2^17 usa ~128 MB por cálculo. Varios logins a la vez en una función serverless pueden agotar la memoria. | El límite por IP y la reserva de intentos frenan las ráfagas. Se mide el tiempo en el paso 3; si en producción falla, bajar `COST` es un cambio de una línea y los hashes guardan su N. |
| El login tarda más (scrypt corre también para correos sin cuenta y en el rehash). | Criterio de menos de 1 segundo por hash en desarrollo. El rehash solo ocurre una vez por cuenta. |
| Next vuelve a pintar `/login/setup` tras `confirmTwoFactorSetup`, y con `step: "change"` la página redirigiría y se perderían los códigos de respaldo. | La página pinta `SetupStep` con `setup={null}` también con `step: "change"`. Hay un criterio de aceptación. |
| `crm_login` dura 10 minutos: si el usuario tarda más en el paso nuevo, vuelve a empezar desde `/login`. | Se acepta, como en los demás pasos. |
| Cambiar la contraseña en `/account` hace que el navegador de confianza pida el código. | Se acepta; lo eligió el usuario. |
| Un usuario con contraseña temporal sin 2FA configurada y con "Exigir 2FA" desactivada pasa por "Ahora no" con solo la contraseña temporal, y llega al cambio. | Se acepta: es la política que eligió el administrador. |
| Probar contra la base principal cambia contraseñas y contadores reales. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- Cabeceras de seguridad, `matcher` del proxy y dependencias (SPEC 28).
- Dispositivos de confianza guardados en la base, con listado y revocación uno a uno.
- "Enviar enlace de restablecimiento" real y recuperación de contraseña por correo.
- Caducidad e historial de contraseñas.
- Revisar las contraseñas guardadas contra el mínimo de la política.
- Cambios en `createUser`, "Restablecer 2FA" o "Cambiar de teléfono".
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
