# SPEC 21 — Autenticación en el servidor

> **Estado:** Implementado
> **Depende de:** SPEC 11, SPEC 12, SPEC 14, SPEC 15
> **Fecha:** 2026-12-04
> **Objetivo:** Que el inicio de sesión compruebe cuenta, contraseña y código en el servidor contra Neon y cree una sesión guardada en la tabla `session`, y que sin esa sesión no se pueda abrir ninguna pantalla del CRM, leer sus datos ni llamar a sus Server Actions.

## Por qué existe este spec

El login del SPEC 11 es simulado: comprueba la contraseña contra `data/users.ts` en el navegador y guarda la sesión en `localStorage`.
Esa sesión no protege nada: cualquiera que escriba `/dashboard` o `/clients/<id>` en la barra de direcciones ve el CRM.

Las Server Actions de los siete dominios con backend son endpoints POST públicos.
`CLAUDE.md` y los SPEC 12 a 20 prohíben desplegar en un dominio público "hasta el spec de autenticación". Este es ese spec.

La contraseña cifrada ya existe: `users.password` guarda `scrypt$…` (`lib/password.ts`) y el seed cifra `crm-demo-2026`.
El login todavía no la usa.

El trabajo se dividió en dos specs:

- **SPEC 21 (este):** login contra la base, sesión en el servidor, protección de rutas, consultas y acciones, bloqueo por intentos, inactividad en el servidor y último acceso.
- **SPEC 23:** el usuario de la sesión sustituye a `CURRENT_USER_ID` (tarjeta del menú, saludo, cuenta propia y autor de tickets) y el panel de sesiones de `/users/[id]`.

El SPEC 22 pasó a ser la 2FA real (`specs/22-autenticacion-2fa.md`), y el trabajo del usuario de la sesión, el SPEC 23.

En este spec, la sesión protege pero no identifica en pantalla: la tarjeta del menú y `CURRENT_USER_ID` siguen siendo de Martín Vidal aunque entre otro usuario. La tarjeta del menú y el saludo pasaron al usuario de la sesión con `AccountCard`, y el resto (cuenta propia, autor de tickets y panel de sesiones), con el SPEC 23 (`specs/23-usuario-de-la-sesion.md`), que quitó `CURRENT_USER_ID`.

## Alcance

**Incluye:**

- Migración `13_auth_sessions`: tabla `session` (con `ip` y `user_agent`) y columnas `failed_login_count` y `locked_until` en `users`.
- Los tres pasos del login comprueban en el servidor, con Server Actions de `features/auth/actions.ts`, contra la tabla `users` y `verifyPassword`.
- Progreso entre pasos en una cookie `httpOnly` firmada con HMAC (`AUTH_SECRET`), de 10 minutos.
- Sesión: token aleatorio en la cookie `httpOnly` `crm_session`; la tabla `session` guarda su hash SHA-256, el usuario, la IP, el user agent y las fechas.
- Vencimiento absoluto a los 7 días y cierre por inactividad comprobado en el servidor con `last_seen_at` y el plazo de `/settings`.
- `proxy.ts`: sin sesión válida, toda ruta del CRM redirige a `/login?next=<ruta>`; con sesión, `/login` y sus pasos redirigen a `/dashboard`; los pasos 2 y 3 no se abren sin el paso anterior.
- Cada función exportada de los `queries.ts` de los siete dominios comprueba la sesión antes de leer, salvo `getSecurityPolicy`.
- Cada Server Action de los siete archivos de acciones comprueba la sesión antes de validar o escribir; sin ella, redirige a `/login?reason=expired&next=<ruta>`.
- Bloqueo por intentos: 5 fallos de contraseña o código seguidos bloquean la cuenta 15 minutos.
- `last_access_at` se escribe al crear cada sesión.
- `setUserActive(false)` y `deleteUser` borran las sesiones del usuario.
- `/logout` borra la sesión en el servidor.
- Dispositivo de confianza en la cookie `httpOnly` firmada `crm_trusted`, en vez de `localStorage`.
- Quitar la passkey simulada.
- `features/auth` deja de importar `data/users.ts`.
- El seed deja `failed_login_count = 0` y `locked_until = NULL` en los 6 usuarios de ejemplo.
- Actualizar `CLAUDE.md`.

**Fuera de alcance:**

- Sustituir `CURRENT_USER_ID` por el usuario de la sesión, en cualquier pantalla o acción (SPEC 23).
- Panel de sesiones en `/users/[id]` y "Cerrar todas las sesiones" (SPEC 23). En este spec sigue `disabled`.
- Permisos por rol: cualquier usuario activo con sesión puede hacer todo.
- 2FA real (secreto TOTP, QR, códigos de respaldo de un solo uso): el paso 3 sigue aceptando `123456` y los códigos de ejemplo, ahora comprobados en el servidor.
- WebAuthn y passkeys reales.
- Recuperación de contraseña por correo y obligar a cambiar una contraseña temporal.
- Desbloquear una cuenta desde `/users` o mostrar el bloqueo allí.
- Cerrar sesiones al cambiar la contraseña o el rol de un usuario.
- Registro de actividad de inicio de sesión.
- Limitar intentos por IP o detectar bots.
- Aplicar Regional (zona y formato de fecha) fuera de `/settings`.
- Despliegue en producción.

## Modelo de datos

### Migración `13_auth_sessions`

```prisma
model users {
  // … campos actuales sin cambios …
  failed_login_count Int       @default(0) @db.SmallInt // nuevo; fallos seguidos
  locked_until       DateTime? @db.Timestamp(6) // nuevo; NULL es sin bloqueo
  session            session[]
}

// Una sesión iniciada por fila.
model session {
  id_session   String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_user      String   @db.Uuid
  token_hash   String   @unique @db.Char(64) // SHA-256 en hexadecimal del token de la cookie
  ip           String?  @db.VarChar(45) // IPv4 o IPv6; NULL si no se conoce
  user_agent   String?  @db.VarChar(255) // cortado a 255
  created_at   DateTime @default(now()) @db.Timestamp(6)
  last_seen_at DateTime @default(now()) @db.Timestamp(6)
  expires_at   DateTime @db.Timestamp(6) // created_at + 7 días
  users        users    @relation(fields: [id_user], references: [id_user], onDelete: NoAction, onUpdate: NoAction)

  @@index([id_user])
}
```

- El token no se guarda: solo su hash. Quien lea la tabla no puede usar una sesión.
- La relación es `NoAction`, como las demás: `deleteUser` borra las sesiones antes que el usuario.
- La migración solo añade: no necesita tablas vacías.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/13_auth_sessions/migration.sql`.

### Cookies

| Cookie | Valor | Duración | Uso |
|---|---|---|---|
| `crm_session` | token aleatorio de 32 bytes en base64url | hasta `expires_at` | La sesión. |
| `crm_login` | `PendingLogin` firmado | 10 minutos | Progreso entre los pasos. |
| `crm_trusted` | `TrustedDevices` firmado | 30 días desde la última confianza | Dispositivos de confianza. |

- Las tres son `httpOnly`, `sameSite: "lax"`, `path: "/"`, y `secure` en producción (`NODE_ENV === "production"`).
- "Firmado" es `base64url(JSON) + "." + HMAC-SHA256(AUTH_SECRET)` en base64url, comparado con `timingSafeEqual`. Una firma inválida, un JSON roto o una fecha vencida se tratan como cookie ausente.

```ts
// features/auth/types/auth.ts
export interface PendingLogin {
  userId: string; // UUID de users
  step: "password" | "code"; // el paso al que puede entrar
  next: string; // ruta interna a la que volver; "/dashboard" por defecto
  expiresAt: string; // ISO 8601; ahora + 10 min
}

// userId → fecha ISO de vencimiento.
export type TrustedDevices = Record<string, string>;

// La sesión validada que devuelven getSession y requireSession.
export interface ServerSession {
  sessionId: string;
  userId: string;
  expiresAt: string; // ISO 8601
}
```

- `AuthSession`, `LoginMethod` y las claves `crm:session:v1`, `crm:login-pending:v1` y `crm:trusted-devices:v1` desaparecen.
- `crm:remembered-email:v1` y `crm:last-activity:v1` siguen en `localStorage`: no son secretos.

### Variable de entorno

- `AUTH_SECRET`: al menos 32 caracteres aleatorios, en `.env`, `.env.ensayo` y `.env.principal`. Se genera con `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
- Sin `AUTH_SECRET`, los pasos del login devuelven el error genérico y registran `[auth] AUTH_SECRET no está definida`. `crm_login` y `crm_trusted` se tratan como ausentes. `npm run build` no la necesita.

### Constantes

En `features/auth/constants.ts`:

- `SESSION_COOKIE = "crm_session"`, `LOGIN_COOKIE = "crm_login"`, `TRUSTED_COOKIE = "crm_trusted"`.
- `SESSION_MAX_AGE_DAYS = 7`, `LOGIN_MAX_AGE_MINUTES = 10`, `TRUST_DEVICE_DAYS = 30` (ya existe).
- `MAX_FAILED_LOGINS = 5`, `LOCK_MINUTES = 15`.
- `SESSION_TOUCH_INTERVAL_MS = 60_000`: como mucho, una escritura de `last_seen_at` por minuto.
- `DEMO_PASSWORD`, `DEMO_TOTP_CODE`, `DEMO_BACKUP_CODES` y `DEMO_HINT` se quedan. `PASSKEY_USER_IDS` desaparece.

### Módulo de sesión

`features/auth/session.ts` es el único archivo de `features/auth` que importa `lib/db`, junto con `features/auth/actions.ts`.
No importa `server-only`, porque lo importa `proxy.ts` (ver Riesgos).
Exporta:

| Función | Qué hace |
|---|---|
| `createSession(userId)` | Genera el token, inserta la fila con IP y user agent de `headers()`, escribe `last_access_at`, borra las sesiones vencidas del usuario y pone `crm_session`. |
| `validateSessionToken(token, now)` | Busca por hash. Devuelve `{ ok: true, session }` o `{ ok: false, reason }`, con `reason` `"missing"`, `"expired"`, `"idle"` o `"inactive"`. Borra la fila si no es válida. Lee `getSecurityPolicy()` para el plazo de inactividad. |
| `getSession()` | Lee `crm_session` con `cookies()` y la valida. Envuelta en `cache` de React: una consulta por petición. |
| `requireSession()` | `getSession()`; si no hay sesión, `redirect("/login")`. La usan las consultas. |
| `requireActionSession()` | `getSession()`; si no hay sesión, `redirect("/login?reason=expired&next=<ruta>")`, con la ruta del `Referer`. La usan las acciones. |
| `deleteSession()` | Borra la fila de la cookie actual y la cookie. |
| `deleteUserSessions(tx, userId)` | Borra todas las sesiones del usuario dentro de la transacción recibida. |
| `readPendingLogin()`, `writePendingLogin(value)`, `clearPendingLogin()` | Leen y escriben `crm_login`. |
| `readTrustedDevices()`, `trustDevice(userId)` | Leen y escriben `crm_trusted`. |
| `getSafeNext(value)` | Devuelve `value` si empieza por `/`, no por `//` ni `/\`, y no es `/login` ni `/logout`. Si no, `"/dashboard"`. |

Una sesión es válida si:

1. existe una fila con `token_hash = sha256(token)`,
2. `expires_at` es posterior a ahora,
3. desde `last_seen_at` pasaron menos minutos que `idleTimeoutMinutes`,
4. y su usuario existe y tiene `active = true`.

La IP es el primer valor de `x-forwarded-for`, si no `x-real-ip`, y si no `NULL`; se corta a 45 caracteres.

## Comportamiento

### Paso 1 — Cuenta (`/login`)

- "Continuar" llama a `startLogin({ email, next })`, que valida el formato y busca la cuenta en `users` sin distinguir mayúsculas.
- Los errores son los del SPEC 11: "Escribe tu correo.", "Escribe un correo válido, como nombre@empresa.cl.", "No encontramos una cuenta con ese correo." y "Esta cuenta está desactivada. Pide a un administrador que la reactive.".
- Si la cuenta existe y está activa, escribe `crm_login` con `step: "password"` y `next`, y el formulario va a `/login/password`.
- "Recordar mi correo en este dispositivo" sigue en `localStorage`.
- `/login` lee `next` de la URL y lo pasa a `startLogin`. `getSafeNext` lo limpia.
- `/login?reason=expired` muestra sobre el formulario "Tu sesión expiró. Vuelve a iniciar sesión.", junto al aviso de inactividad del SPEC 15.
- Desaparece "¿Tienes una passkey?" con "Entrar sin contraseña".

### Paso 2 — Contraseña (`/login/password`)

- La página lee `crm_login` dentro de `<Suspense>` tras `await connection()`. Si no hay progreso válido, redirige a `/login`. Muestra el nombre del usuario de la base en "Buenos días, <nombre>.".
- "Continuar" llama a `submitPassword({ password })`, que relee `crm_login` y el usuario.
- Si la cuenta está bloqueada (`locked_until` posterior a ahora), responde "Demasiados intentos fallidos. Vuelve a intentarlo en N minutos.", con N redondeado hacia arriba. No compara la contraseña.
- Compara con `verifyPassword`. Si falla, suma un fallo y responde el error del SPEC 11 ("La contraseña no coincide. Revisa si tienes Bloq Mayús activado."). Al quinto fallo, bloquea y responde el aviso de bloqueo.
- Si acierta y se salta el paso 3, pone `failed_login_count = 0` y `locked_until = NULL`. Si lleva al paso 3, conserva el contador: lo reinicia el código correcto.
- Decide el paso 3 con `shouldSkipCodeStep(user, trustedDevices, now, requireTwoFactor)`, con los dispositivos de `crm_trusted` y la política de `getSecurityPolicy()`.
- Si se salta, crea la sesión, borra `crm_login` y redirige a `next`. Si no, escribe `crm_login` con `step: "code"` y el formulario va a `/login/verify`.
- Desaparece "Usar passkey". "Olvidé mi contraseña" sigue con el aviso del SPEC 11.

### Paso 3 — Código (`/login/verify`)

- La página exige `crm_login` con `step: "code"`. Con `step: "password"`, redirige a `/login/password`; sin progreso, a `/login`.
- "Verificar" llama a `submitCode({ mode, code, trustDevice })`. El servidor comprueba el bloqueo y luego `DEMO_TOTP_CODE` o `DEMO_BACKUP_CODES` con las reglas del SPEC 11.
- Un código erróneo suma un fallo, con el mismo bloqueo que la contraseña. Sus errores son los del SPEC 11.
- Si acierta, reinicia los fallos. Con "Confiar en este dispositivo" marcado, añade el usuario a `crm_trusted` con vencimiento en 30 días. Crea la sesión, borra `crm_login` y redirige a `next`.

### Errores comunes del login

- Los errores de formato se comprueban también en el navegador, sin llamar al servidor, como hoy.
- Mientras espera, el botón queda `disabled` con el texto de carga del SPEC 11. `AUTH_DELAY_MS` desaparece: la espera es la de la acción.
- Si `crm_login` venció entre pasos, la acción responde "Tu inicio de sesión caducó. Empieza de nuevo." y el formulario enlaza a `/login`.
- Un fallo de la base responde "No pudimos iniciar sesión. Inténtalo de nuevo." y registra `[auth] <acción> falló: Prisma <código>`, sin el correo ni la contraseña.
- `useLoginGate` solo espera al reloj ("Cargando inicio de sesión…"): las redirecciones las hacen el proxy y las páginas.

### Proxy

`proxy.ts`, en la raíz, con un `matcher` que excluye `_next/static`, `_next/image`, `favicon.ico` y los archivos con extensión.

| Petición | Sin sesión válida | Con sesión válida |
|---|---|---|
| `/login` | Pasa | Redirige a `/dashboard` |
| `/login/password` | Pasa si `crm_login` es válida; si no, `/login` | Redirige a `/dashboard` |
| `/login/verify` | Pasa si `crm_login` tiene `step: "code"`; con `step: "password"`, `/login/password`; si no, `/login` | Redirige a `/dashboard` |
| `/logout` | Pasa | Pasa |
| Cualquier otra ruta | Redirige a `/login?next=<ruta y query>`, con `reason=idle` o `reason=expired` si ese fue el motivo | Pasa |

- Valida la sesión contra la base con `validateSessionToken`, no solo la presencia de la cookie.
- Si la cookie no es válida, la borra en la respuesta.
- Deja pasar sin comprobar las peticiones de Server Actions (cabecera `Next-Action`): las comprueba cada acción.
- No escribe `last_seen_at`.

### Consultas

- Cada función exportada de `features/{users,roles,settings,clients,projects,tickets,services}/queries.ts` empieza con `await requireSession()`.
- `getSecurityPolicy` no la llama: la usan el proxy y los pasos del login, sin sesión.
- Así, una página abierta con una cookie falsa o recién revocada no recibe datos, aunque el proxy la haya dejado pasar.

### Server Actions

- Cada acción exportada de los siete archivos de acciones empieza con `await requireActionSession()`, antes de `safeParse`.
- Sin sesión, no escribe y redirige a `/login?reason=expired&next=<ruta>`. Lo escrito en el formulario se pierde.
- Las acciones de `features/auth/actions.ts` no la llaman, salvo `touchSession`.

### Inactividad

- `IdleLogout` sigue escribiendo la última actividad en `localStorage` para todas las pestañas.
- Además, al registrar actividad, llama a `touchSession()` como mucho una vez por minuto. `touchSession` pone `last_seen_at = now()` si la sesión es válida.
- Al vencer el plazo en el navegador, llama a `signOut()` y hace `router.replace("/login?reason=idle")`.
- Si el navegador no lo detecta (pestaña cerrada, reloj cambiado), el servidor rechaza la sesión en la siguiente petición y el proxy redirige con `reason=idle`.
- `IdleLogout` decide si hay sesión con la prop `hasSession` de `IdleGuard`, que la lee con `getSession()`, no con `localStorage`.

### Cierre de sesión

- `/logout` muestra "Cerrando sesión…", llama a `signOut()` (borra la fila, `crm_session` y `crm_login`) y hace `router.replace("/login")`.
- No borra el correo recordado ni `crm_trusted`.

### Revocación desde `/users`

- `setUserActive` con `active = false` borra las sesiones del usuario en la misma transacción.
- `deleteUser` borra sus sesiones antes de borrar el usuario.
- La protección de la cuenta propia con `CURRENT_USER_ID` no cambia (el SPEC 23 la pasa al usuario de la sesión).

### Seed

- El `upsert` de los 6 usuarios pone `failed_login_count = 0` y `locked_until = NULL`.
- No crea ni borra sesiones.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de `proxy.md`, autenticación (`02-guides/authentication.md`), seguridad de datos, `cookies`, `headers`, `redirect` en Server Actions y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** `session`, `failed_login_count` y `locked_until` en `prisma/schema.prisma`, `13_auth_sessions/migration.sql`, `migrate deploy` en ensayo y `npx prisma generate`. El seed pone los contadores a cero.
2. **Crear el módulo de sesión.** `AUTH_SECRET` en los `.env`, constantes, tipos y `features/auth/session.ts` con tokens, hash, firma, cookies, IP y `getSafeNext`. Nada lo usa todavía.
3. **Conectar el paso 1.** `features/auth/actions.ts` con `"use server"` y `startLogin`; `account-step.tsx` la llama, y `/login` pasa `next` y muestra `reason=expired`.
4. **Conectar el paso 2.** `submitPassword` con `verifyPassword`, `createSession` y `last_access_at`; `/login/password` lee `crm_login` en el servidor. Un usuario sin 2FA exigida ya entra con sesión real.
5. **Conectar el paso 3.** `submitCode`, `crm_trusted` y `/login/verify` con su redirección por paso.
6. **Quitar lo simulado.** Passkey (`use-passkey-login.ts`, botones, `PASSKEY_USER_IDS`), las claves de sesión, progreso y confianza de `storage.ts`, `AUTH_DELAY_MS` y `use-auth-delay.ts`, y los `import` de `data/users.ts` en `features/auth`.
7. **Añadir el bloqueo.** Contador y `locked_until` en `submitPassword` y `submitCode`, con su aviso.
8. **Conectar el cierre.** `signOut` en `/logout`, `touchSession`, y `IdleGuard` e `IdleLogout` con `hasSession` y la sesión del servidor.
9. **Crear el proxy.** `proxy.ts` con la tabla de redirecciones. Desde aquí, sin sesión no se abre el CRM.
10. **Proteger las consultas.** `requireSession()` al inicio de cada función de los siete `queries.ts`, salvo `getSecurityPolicy`.
11. **Proteger las acciones.** `requireActionSession()` al inicio de cada acción de los siete archivos de acciones.
12. **Revocar sesiones.** `deleteUserSessions` en `setUserActive` y `deleteUser`.
13. **Actualizar `CLAUDE.md`.** Login real, `proxy.ts`, `session.ts`, cookies, `AUTH_SECRET`, `13_auth_sessions`, excepción de `lib/db` y `"use server"` para `features/auth`, consultas y acciones protegidas, y quitar los avisos de "no comprueban la sesión". Es un archivo local, sin rastrear en git.

Los pasos 10 y 11 tocan muchos archivos con una línea cada uno; se aceptan así para no dejar dominios a medias.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` y `AUTH_SECRET` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `13_auth_sessions` está aplicada en la rama de ensayo de Neon.
- [x] Ningún archivo de `features/auth` importa `data/`. Solo `prisma/seed.ts` importa `data/users.ts`.
- [x] `features/auth` no contiene `passkey` ni las claves `crm:session:v1`, `crm:login-pending:v1` y `crm:trusted-devices:v1`.
- [x] Cada función exportada de los siete `queries.ts`, salvo `getSecurityPolicy`, llama a `requireSession()` antes de consultar.
- [x] Cada acción exportada de los siete archivos de acciones llama a `requireActionSession()` antes de `safeParse`.
- [x] Sin sesión, abrir `/dashboard`, `/clients`, `/users/<uuid>` o `/settings` escribiendo la URL redirige a `/login?next=<ruta>` sin mostrar datos.
- [x] Con una cookie `crm_session` inventada, `/dashboard` redirige a `/login` y la cookie desaparece.
- [x] Sin sesión, `/login/password` y `/login/verify` redirigen a `/login`. Tras el paso 1, `/login/verify` redirige a `/login/password`.
- [x] Con sesión, `/login`, `/login/password` y `/login/verify` redirigen a `/dashboard`.
- [x] `martin.vidal@example.com` con `crm-demo-2026` y `123456` entra en `/dashboard`. `session` tiene una fila suya con `ip`, `user_agent`, y `expires_at` 7 días después de `created_at`, y `users.last_access_at` es de ese momento.
- [x] La cookie `crm_session` es `HttpOnly` y su valor no coincide con ningún `token_hash`.
- [x] Abrir `/clients/<uuid>` sin sesión, entrar, y terminar el paso 3 lleva a `/clients/<uuid>`.
- [x] `/login?next=https://ejemplo.com` y `/login?next=//ejemplo.com` llevan a `/dashboard` tras entrar.
- [x] Un usuario creado en `/users/new` con contraseña entra con ella.
- [x] Un usuario desactivado ve "Esta cuenta está desactivada…" en el paso 1.
- [x] Desactivar en `/users` a un usuario con sesión abierta en otro navegador borra sus filas de `session`, y su siguiente navegación lo lleva a `/login`.
- [x] Eliminar un usuario con sesiones lo borra sin error y sin dejar filas en `session`.
- [x] Con "Exigir 2FA" desactivada en `/settings`, `valentina.soto@example.com` entra tras la contraseña.
- [x] Con "Confiar en este dispositivo" marcado, cerrar sesión y volver a entrar con la misma cuenta salta el paso 3. La cookie `crm_trusted` es `HttpOnly`.
- [x] Cinco contraseñas erróneas seguidas muestran "Demasiados intentos fallidos. Vuelve a intentarlo en 15 minutos.", y la contraseña correcta sigue rechazada con ese aviso hasta `locked_until`.
- [x] Tres contraseñas erróneas, una correcta y el código correcto dejan `failed_login_count` en 0.
- [x] Cuatro contraseñas erróneas y un código erróneo bloquean la cuenta.
- [x] Con el cierre por inactividad en 15 minutos y `last_seen_at` retrasado 16 minutos a mano en la base, la siguiente navegación lleva a `/login?reason=idle` con "Cerramos tu sesión por inactividad.".
- [x] Con `expires_at` en el pasado a mano, la siguiente navegación lleva a `/login?reason=expired` con "Tu sesión expiró. Vuelve a iniciar sesión.".
- [x] Con la sesión borrada a mano en la base y un formulario de cliente abierto, "Guardar cambios" no escribe y lleva a `/login?reason=expired&next=/clients/<uuid>`.
- [x] Llamar a `deleteClient` desde DevTools sin cookie de sesión no borra nada.
- [x] Usar la app sin parar durante más que el plazo de inactividad no cierra la sesión: `last_seen_at` avanza como mucho una vez por minuto.
- [x] "Cerrar sesión" borra la fila de `session` y la cookie, lleva a `/login` y conserva el correo recordado.
- [x] Repetir el paso 2 con una `crm_login` vencida muestra "Tu inicio de sesión caducó. Empieza de nuevo.".
- [x] Con `DATABASE_URL` apuntando a un host inexistente, el paso 1 muestra "No pudimos iniciar sesión. Inténtalo de nuevo." sin la URL.
- [x] Con Playwright, `/login`, `/login/password`, `/login/verify` y `/dashboard` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px.
- [x] Tras las pruebas, `npx prisma db seed` deja los contadores a cero y `DELETE FROM session` en ensayo no rompe nada.

## Decisiones

- **Sí:** autenticación propia con tabla `session` y cookie con token aleatorio. Permite revocar sesiones y mostrarlas en el SPEC 23; lo eligió el usuario.
- **No:** cookie firmada (JWT) como sesión. No se puede revocar antes de que venza.
- **No:** Better Auth o Auth.js. Imponen su esquema y chocan con el flujo de 3 pasos del SPEC 11.
- **Sí:** columnas `ip` y `user_agent` en `session`. El usuario pidió la IP; el user agent permitirá mostrar el dispositivo en el SPEC 23.
- **Sí:** guardar solo el hash SHA-256 del token. Un volcado de la tabla no sirve para entrar.
- **Sí:** progreso entre pasos en una cookie firmada con `AUTH_SECRET`. No escribe en la base por cada correo escrito; lo eligió el usuario.
- **No:** fila de `session` con estado pendiente. Cada correo válido escrito crearía una fila.
- **Sí:** vencimiento absoluto de 7 días, además de la inactividad. Lo eligió el usuario.
- **Sí:** proxy, consultas y acciones comprueban la sesión. El usuario pidió que no se entre por la URL y defensa en las páginas; la guía de Next pide comprobar en cada Server Action.
- **Sí:** el proxy valida contra la base, no solo la presencia de la cookie. Una cookie inventada no llega a renderizar nada. Cuesta una consulta por petición; con este volumen se acepta.
- **Sí:** la comprobación de las páginas va en las consultas, no en los layouts. Con `cacheComponents`, un layout no impide que el `Suspense` de la página transmita sus datos.
- **No:** comprobar en cada layout con `AppShell`. Llega tarde por lo anterior.
- **Sí:** una acción sin sesión redirige a `/login?reason=expired&next=<ruta>`. Lo eligió el usuario, aunque se pierda lo escrito.
- **Sí:** bloqueo con `failed_login_count` y `locked_until` en `users`; contraseña y código cuentan juntos. Lo eligió el usuario.
- **Sí:** el contador se reinicia solo al crear la sesión: una contraseña correcta que lleva al paso 3 lo conserva. Si no, cuatro contraseñas erróneas y una correcta darían cinco intentos más de código. Lo eligió el usuario.
- **Sí:** al bloquear, el contador vuelve a 0: tras `locked_until` hay otros 5 intentos.
- **No:** tabla de intentos por IP. Más filas y reglas para un CRM personal.
- **Sí:** cerrar sesiones al desactivar y al eliminar. Lo eligió el usuario.
- **No:** cerrar sesiones al cambiar la contraseña o el rol. El usuario no lo pidió.
- **Sí:** inactividad en el servidor con `last_seen_at`, renovado por `touchSession` como mucho una vez por minuto. El navegador ya no es la única garantía; lo eligió el usuario.
- **No:** renovar `last_seen_at` en el proxy. Los prefetch automáticos contarían como actividad.
- **Sí:** quitar la passkey simulada. Sin WebAuthn real crearía una sesión de administrador sin contraseña; lo eligió el usuario.
- **Sí:** dispositivo de confianza en una cookie `httpOnly` firmada. En `localStorage` cualquiera podría saltarse el paso 3; lo eligió el usuario.
- **Sí:** 2FA real en otro spec; el paso 3 sigue con los códigos de ejemplo, comprobados en el servidor. Lo eligió el usuario.
- **Sí:** `CURRENT_USER_ID` y el panel de sesiones en el SPEC 23. Mantiene este spec en un solo dominio; lo eligió el usuario.
- **Sí:** `getSafeNext` solo acepta rutas internas. Evita redirecciones abiertas a otros dominios.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| `proxy.ts` importa `features/auth/session.ts` y `server-only` rompe fuera de `react-server`. | `session.ts` no importa `server-only`; importa `lib/db`, que falla si llega al navegador. |
| Un `matcher` mal escrito deja una ruta sin proxy. | Las consultas y las acciones comprueban la sesión por su cuenta; los criterios abren rutas sin sesión. |
| Una consulta nueva olvida `requireSession()`. | Criterio que revisa cada función exportada; `CLAUDE.md` lo pide. |
| `AUTH_SECRET` falta o cambia y las cookies firmadas dejan de valer. | Se tratan como ausentes: se pide el login o el código de nuevo. Nada falla. |
| Bloquear la cuenta de Martín Vidal deja el CRM sin administrador 15 minutos. | Se acepta; desbloquear desde `/users` va en otro spec. En ensayo, `npx prisma db seed` lo restablece. |
| El bloqueo por cuenta permite que alguien bloquee a otro a propósito. | Se acepta en un CRM personal; los intentos por IP quedan fuera. |
| `x-forwarded-for` se puede falsificar fuera de Vercel. | La IP es informativa; no decide nada. |
| El proxy y `getSession` consultan la base en cada petición. | Una consulta por índice único; `getSession` usa `cache` de React. |
| Probar contra la base principal deja sesiones o bloqueos reales. | Usar `.env.ensayo`, comprobando su host. |
| La migración se aplica por error a la rama principal. | Comprobar el host de `DIRECT_URL` antes de `migrate deploy`. |
| Las sesiones vencidas se acumulan en la tabla. | Se borran al validarlas y al crear otra sesión del mismo usuario. |

## Qué **no** está en este spec

- El usuario de la sesión en la tarjeta del menú, el saludo, la cuenta propia y el autor de tickets (SPEC 23).
- Panel de sesiones en `/users/[id]` y "Cerrar todas las sesiones" (SPEC 23).
- Permisos por rol.
- 2FA real, passkeys reales y recuperación de contraseña.
- Obligar a cambiar una contraseña temporal.
- Desbloquear cuentas desde `/users` y limitar intentos por IP.
- Cerrar sesiones al cambiar contraseña o rol.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
