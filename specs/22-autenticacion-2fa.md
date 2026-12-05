# SPEC 22 — Autenticación en dos pasos real (TOTP)

> **Estado:** Implementado
> **Depende de:** SPEC 11, SPEC 12, SPEC 15, SPEC 21
> **Fecha:** 2026-12-04
> **Objetivo:** Que cada usuario configure en el login una app autenticadora con un secreto TOTP propio, cifrado en la base, y que el paso 3 compruebe ese código o un código de respaldo de un solo uso, en vez de `123456` y los códigos de ejemplo.

## Por qué existe este spec

El SPEC 21 dejó el paso 3 del login comprobado en el servidor, pero con códigos fijos: `123456` (`DEMO_TOTP_CODE`) y `ABCD-1234`, `EFGH-5678` y `JKLM-9012` (`DEMO_BACKUP_CODES`), que no se gastan.
Cualquiera que conozca la contraseña y lea el repositorio supera la 2FA.

`users` solo tiene `two_factor_active`: no hay secreto ni códigos de respaldo por usuario.
"Restablecer 2FA" en `/users/[id]` dice "Tendrá que configurarla de nuevo al entrar", pero no existe ninguna pantalla para configurarla.

El SPEC 21 reservó el número 22 para "el usuario de la sesión sustituye a `CURRENT_USER_ID` y el panel de sesiones".
Ese trabajo pasa a ser el **SPEC 23**. Este spec actualiza las menciones a "SPEC 22" en `CLAUDE.md` y en el SPEC 21.

## Alcance

**Incluye:**

- Migración `14_two_factor`: columnas `totp_secret`, `totp_last_step` y `two_factor_reset_at` en `users`, la tabla `user_backup_code`, y `two_factor_active = false` en todas las filas.
- `lib/totp.ts`: TOTP RFC 6238 propio con `node:crypto` (SHA-1, 6 dígitos, 30 s) y Base32.
- Secreto TOTP cifrado con AES-256-GCM y la variable nueva `TOTP_ENCRYPTION_KEY`.
- Nuevo paso `/login/setup` para un usuario con la 2FA "Pendiente": QR, clave manual, primer código y luego 10 códigos de respaldo.
- "Ahora no" en `/login/setup` solo si "Exigir 2FA" está desactivada en `/settings`.
- QR generado en el servidor con el paquete `qrcode`.
- El paso 3 comprueba el TOTP del usuario, con anti-reuso por `totp_last_step`, o un código de respaldo sin usar, que se gasta.
- Los códigos erróneos en `/login/setup` cuentan para el bloqueo del SPEC 21, como los del paso 3.
- "Restablecer 2FA" borra el secreto y los códigos, escribe `two_factor_reset_at`, borra las sesiones del usuario y anula sus dispositivos de confianza.
- `deleteUser` borra los códigos de respaldo antes del usuario.
- La tarjeta de seguridad de `/users/[id]` muestra "Quedan N de 10 códigos de respaldo" con la 2FA activa.
- El proxy y las páginas del login conocen el paso `setup`.
- Quitar `DEMO_TOTP_CODE`, `DEMO_BACKUP_CODES` y su parte de `DEMO_HINT`.
- El seed crea los usuarios con la 2FA "Pendiente" y, al actualizarlos, no toca su 2FA.
- Actualizar `CLAUDE.md` y renumerar a SPEC 23 las menciones a "SPEC 22".

**Fuera de alcance:**

- Pantalla "Mi cuenta" para activar, desactivar o reconfigurar la 2FA, o regenerar códigos de respaldo sin "Restablecer 2FA" (necesita el usuario de la sesión del SPEC 23; va en el SPEC 24).
- Sustituir `CURRENT_USER_ID` por el usuario de la sesión y el panel de sesiones de `/users/[id]` (SPEC 23).
- WebAuthn, passkeys, SMS o correo como segundo factor.
- Recuperación de cuenta sin códigos de respaldo: la resuelve un administrador con "Restablecer 2FA".
- "Confiar en este dispositivo" en `/login/setup`: sigue solo en `/login/verify`.
- Avisar al usuario cuando le quedan pocos códigos de respaldo en el login.
- Rotar `TOTP_ENCRYPTION_KEY` volviendo a cifrar los secretos.
- Cerrar sesiones al cambiar la contraseña o el rol, y permisos por rol.
- Despliegue en producción.

## Modelo de datos

### Migración `14_two_factor`

```prisma
model users {
  // … campos actuales sin cambios …
  totp_secret         String?            @db.VarChar(255) // secreto cifrado ("v1.<iv>.<tag>.<cifrado>"); NULL sin configurar
  totp_last_step      Int?                                // último intervalo TOTP aceptado; NULL si ninguno
  two_factor_reset_at DateTime?          @db.Timestamp(6) // último "Restablecer 2FA"; anula confianzas anteriores
  user_backup_code    user_backup_code[]
}

// Un código de respaldo por fila; 10 por usuario con la 2FA activa.
model user_backup_code {
  id_backup_code String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_user        String    @db.Uuid
  code_hash      String    @db.Char(64) // HMAC-SHA256 en hexadecimal del código normalizado
  used_at        DateTime? @db.Timestamp(6) // NULL si no se usó
  created_at     DateTime  @default(now()) @db.Timestamp(6)
  users          users     @relation(fields: [id_user], references: [id_user], onDelete: NoAction, onUpdate: NoAction)

  @@unique([id_user, code_hash])
  @@index([id_user])
}
```

- Un usuario con `totp_secret` y `two_factor_active = false` empezó la configuración pero no la confirmó: `/login/setup` reutiliza ese secreto.
- `two_factor_active = true` exige `totp_secret`.
- La migración añade a mano `UPDATE "users" SET "two_factor_active" = false;`: hoy ninguna cuenta tiene secreto, así que ninguna 2FA "Activa" es real.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/14_two_factor/migration.sql`.
- La relación es `NoAction`: `deleteUser` y "Restablecer 2FA" borran los códigos explícitamente.

### Variable de entorno

- `TOTP_ENCRYPTION_KEY`: 32 bytes aleatorios en base64url, en `.env`, `.env.ensayo` y `.env.principal`. Se genera con `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
- Es la clave de AES-256-GCM de `totp_secret` y la del HMAC de `code_hash`. Es distinta de `AUTH_SECRET`: cambiar una no invalida la otra.
- Si falta o no decodifica a 32 bytes, `submitPassword`, `confirmTwoFactorSetup` y `submitCode` devuelven "No pudimos iniciar sesión. Inténtalo de nuevo." y registran `[auth] TOTP_ENCRYPTION_KEY no está definida`. `npm run build` no la necesita.

### `lib/totp.ts`

Solo importa de `node:crypto`, como `lib/password.ts`. Exporta:

| Función | Qué hace |
|---|---|
| `generateTotpSecret()` | 20 bytes aleatorios en Base32 (32 caracteres, sin relleno). |
| `getTotpStep(now)` | `Math.floor(now / 30_000)`. |
| `generateTotp(secret, step)` | Código de 6 dígitos (HMAC-SHA1, truncado dinámico de RFC 4226). |
| `findTotpStep(secret, code, now)` | El intervalo de `step - 1`, `step` o `step + 1` cuyo código coincide, comparado con `timingSafeEqual`; si no, `null`. |
| `buildOtpauthUri(secret, email)` | `otpauth://totp/CRM%20TI:<email>?secret=<secret>&issuer=CRM%20TI&algorithm=SHA1&digits=6&period=30`. |

### `features/auth/two-factor.ts`

Con `server-only`. No importa `lib/db`. Exporta:

| Función | Qué hace |
|---|---|
| `isTotpKeyConfigured()` | `TOTP_ENCRYPTION_KEY` existe y mide 32 bytes. |
| `encryptTotpSecret(secret)` / `decryptTotpSecret(value)` | AES-256-GCM con IV de 12 bytes; formato `v1.<iv>.<tag>.<cifrado>` en base64url. Un valor que no descifra lanza. |
| `generateBackupCodes()` | 10 códigos `XXXX-XXXX` con el alfabeto `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (sin `I`, `O`, `0` ni `1`). |
| `normalizeBackupCode(code)` | Mayúsculas, sin guiones ni espacios. |
| `hashBackupCode(code)` | HMAC-SHA256 con `TOTP_ENCRYPTION_KEY` del código normalizado, en hexadecimal. |
| `getTotpQrDataUrl(uri)` | `QRCode.toDataURL(uri)` del paquete `qrcode`, con sus colores por defecto. |
| `formatManualKey(secret)` | La clave en grupos de 4 separados por espacios. |

### Tipos y constantes

```ts
// features/auth/types/auth.ts
export interface PendingLogin {
  userId: string;
  step: "password" | "code" | "setup"; // "setup" es nuevo
  next: string;
  expiresAt: string;
}

// Resultado de confirmTwoFactorSetup: la sesión ya está creada.
export type SetupActionResult =
  | { ok: true; backupCodes: string[]; next: string }
  | { ok: false; error: string; expired?: boolean };
```

En `features/auth/constants.ts`:

- `BACKUP_CODE_COUNT = 10`, `TOTP_ISSUER = "CRM TI"`.
- `DEMO_TOTP_CODE` y `DEMO_BACKUP_CODES` desaparecen.
- `DEMO_HINT` pasa a "Datos de ejemplo: contraseña crm-demo-2026".
- `LOGIN_STEPS` no cambia: `/login/setup` marca el paso "Código".

`features/users/types/user.ts`: `User` gana `backupCodesRemaining: number`, la cuenta de `user_backup_code` con `used_at` nulo.

## Comportamiento

### Paso 2 — Contraseña (cambia)

`shouldSkipCodeStep` se sustituye por `getNextLoginStep(user, trustedDevices, now)` en `features/auth/utils.ts`.
Recibe `{ id, twoFactorActive, twoFactorResetAt }` y devuelve `"session"`, `"code"` o `"setup"`:

| Usuario | Siguiente paso |
|---|---|
| 2FA activa y dispositivo de confianza vigente, concedido después de `two_factor_reset_at` | `"session"`: entra |
| 2FA activa, sin confianza válida | `"code"`: `/login/verify` |
| 2FA "Pendiente" | `"setup"`: `/login/setup` |

- La confianza se concedió en `vencimiento − TRUST_DEVICE_DAYS`. Una confianza concedida antes de `two_factor_reset_at` no sirve.
- "Exigir 2FA" ya no decide el paso: solo decide si `/login/setup` ofrece "Ahora no".
- Con `"setup"`, si el usuario no tiene `totp_secret`, `submitPassword` genera uno, lo cifra y lo guarda con `two_factor_active = false`. Luego escribe `crm_login` con `step: "setup"`.
- El contador de fallos se conserva hasta crear la sesión, como con `"code"`.

### Paso de configuración (`/login/setup`, nuevo)

`app/login/setup/page.tsx`, dentro de `<Suspense>` tras `await connection()`, lee `getPendingLoginUser()` y exige `step: "setup"`.
Con `step: "password"` redirige a `/login/password`, con `"code"` a `/login/verify` y sin progreso a `/login`.
Descifra el secreto y pasa al componente `SetupStep` (`features/auth/components/setup-step.tsx`): el nombre, el correo, el QR en data URL, la clave manual formateada y `canSkip` (`!requireTwoFactor`).

**Fase 1 — Escanear:**

- Título "Configura la verificación en dos pasos" y el texto "Escanea el código QR con tu app autenticadora (Google Authenticator, Microsoft Authenticator, 1Password…).".
- El QR como `<img alt="Código QR para tu app autenticadora">`, sobre un fondo claro aunque el tema sea oscuro.
- Debajo, "¿No puedes escanearlo? Escribe esta clave:" con la clave en grupos de 4 y un botón "Copiar" ("Copiada" durante 2 s).
- Un campo "Código de 6 dígitos" con `inputMode="numeric"` y `autoComplete="one-time-code"`, y el botón "Activar 2FA" ("Verificando…" mientras espera).
- Con `canSkip`, un botón secundario "Ahora no" y el texto "Te lo volveremos a pedir la próxima vez que entres.".
- "Activar 2FA" llama a `confirmTwoFactorSetup({ code })`. Los errores de formato son los del paso 3 y se comprueban también en el navegador.

**`confirmTwoFactorSetup` (en `features/auth/actions.ts`):**

1. Exige `crm_login` con `step: "setup"`. Si no, "Tu inicio de sesión caducó. Empieza de nuevo." con `expired`.
2. Comprueba que el usuario esté activo y no bloqueado, con los mismos textos que el SPEC 21.
3. Si ya tiene la 2FA activa (otra pestaña la confirmó), responde `expired`.
4. Descifra `totp_secret` y busca el intervalo con `findTotpStep`. Si no coincide, suma un fallo (con el bloqueo del SPEC 21) y responde "Código inválido o vencido. Espera el siguiente e inténtalo otra vez.".
5. Si coincide, en una transacción: `two_factor_active = true` y `totp_last_step = <intervalo>`; borra los códigos de respaldo anteriores e inserta 10 nuevos con su `code_hash`.
6. Reinicia los fallos, crea la sesión y borra `crm_login`.
7. Devuelve `{ ok: true, backupCodes, next }`. No redirige: los códigos solo existen en esta respuesta.

**Fase 2 — Códigos de respaldo:**

- Título "Guarda tus códigos de respaldo" y el aviso "Cada código sirve una sola vez. Úsalos si pierdes tu teléfono. No volverás a verlos.".
- Los 10 códigos en una lista de dos columnas con tipografía monoespaciada.
- Botones "Copiar" (todos los códigos, uno por línea) y "Descargar .txt" (`crm-ti-codigos-de-respaldo.txt`, con el correo, la fecha y los códigos).
- Una casilla "Ya guardé mis códigos de respaldo" y el botón "Entrar al CRM", `disabled` hasta marcarla. Este botón hace `router.replace(next)`.
- Si recarga la página en esta fase, el proxy lo lleva a `/dashboard`, porque ya tiene sesión: los códigos se pierden. Se acepta; el aviso lo dice.

**`skipTwoFactorSetup` (en `features/auth/actions.ts`):**

- Exige `crm_login` con `step: "setup"` y relee `getSecurityPolicy()`.
- Con "Exigir 2FA" activada, responde "La verificación en dos pasos es obligatoria." sin crear la sesión.
- Si no, reinicia los fallos, crea la sesión, borra `crm_login` y redirige a `next`. El secreto queda guardado sin activar y se reutiliza la próxima vez.

### Paso 3 — Código (cambia)

- `submitCode` descifra `totp_secret` del usuario.
- **TOTP:** busca el intervalo con `findTotpStep`. Además, el intervalo debe ser mayor que `totp_last_step`. Se acepta con un `updateMany` condicionado a `totp_last_step IS NULL OR totp_last_step < <intervalo>`; si no actualiza ninguna fila, es un código erróneo.
- **Respaldo:** normaliza el código, calcula `code_hash` y gasta la fila con un `updateMany` condicionado a `id_user`, `code_hash` y `used_at IS NULL`. Si no actualiza ninguna fila, es un código erróneo.
- Los textos de error, el bloqueo y "Confiar en este dispositivo" no cambian.
- Si el usuario llega con `step: "code"` pero sin 2FA activa (la restablecieron entre pasos), responde `expired`.
- El texto de ayuda del modo respaldo sigue siendo "Escribe uno de los códigos de respaldo que guardaste al activar la 2FA.".

### Proxy (cambia)

| Petición | Sin sesión válida | Con sesión válida |
|---|---|---|
| `/login/setup` | Pasa si `crm_login` tiene `step: "setup"`; con `"password"`, `/login/password`; con `"code"`, `/login/verify`; si no, `/login` | Redirige a `/dashboard` |
| `/login/verify` | Pasa con `step: "code"`; con `"setup"`, `/login/setup`; con `"password"`, `/login/password`; si no, `/login` | Redirige a `/dashboard` |

El resto de la tabla del SPEC 21 no cambia.

### `/users/[id]` (cambia)

- `resetTwoFactor`, en una transacción: `two_factor_active = false`, `totp_secret = NULL`, `totp_last_step = NULL`, `two_factor_reset_at = now()`, borra sus `user_backup_code` y llama a `deleteUserSessions`.
- El aviso sigue siendo "2FA restablecida. Tendrá que configurarla de nuevo al entrar.".
- Restablecer la 2FA de la cuenta con la que se entró cierra también esa sesión: la siguiente navegación lleva a `/login`. Se aceptó hasta el SPEC 23, que deshabilita "Restablecer 2FA" en la cuenta propia: lo hace otro administrador.
- `deleteUser` borra los `user_backup_code` del usuario en su transacción, antes del usuario.
- `UserSecurity` (`features/users/components/user-security.tsx`), con la 2FA activa, muestra bajo "Usa una app autenticadora (TOTP)." el texto "Quedan N de 10 códigos de respaldo." ("Queda 1 de 10…" con uno; "No quedan códigos de respaldo." con cero, en tono `amber`).
- `features/users/queries.ts` cuenta los códigos sin usar con `_count` filtrado en su `select`.

### Seed

- `create` de los 6 usuarios: `two_factor_active = false`, sin secreto ni códigos.
- `update`: no toca `two_factor_active`, `totp_secret`, `totp_last_step`, `two_factor_reset_at` ni `user_backup_code`. Volver a sembrar conserva la 2FA configurada.
- `data/users.ts` pierde `twoFactorActive` de `SampleUser` y de sus 6 usuarios.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de `proxy.md`, Server Actions, `redirect` y `cookies`.
Antes de usar `qrcode`, consultar su documentación con `ctx7`.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Columnas nuevas de `users`, `user_backup_code`, `14_two_factor/migration.sql` con el `UPDATE` a mano, `migrate deploy` en ensayo y `npx prisma generate`. El seed deja de escribir la 2FA en `update` y `data/users.ts` pierde `twoFactorActive`.
2. **Crear `lib/totp.ts`.** Base32, TOTP y `otpauth://`. Probar con un script en el scratchpad contra los vectores SHA-1 de RFC 6238 (`12345678901234567890`, 59 s → `287082` en 6 dígitos).
3. **Crear `features/auth/two-factor.ts`.** `TOTP_ENCRYPTION_KEY` en los tres `.env`, `npm install qrcode` y `@types/qrcode`, cifrado, códigos de respaldo, HMAC y QR. Nada lo usa todavía.
4. **Cambiar el paso 2.** `getNextLoginStep`, `step: "setup"` en `PendingLogin`, y `submitPassword` genera el secreto y escribe `crm_login` con `"setup"`.
5. **Crear `/login/setup`.** Página, `SetupStep` con sus dos fases, `confirmTwoFactorSetup` y `skipTwoFactorSetup`, y el proxy con la fila nueva. Un usuario "Pendiente" ya puede configurar la 2FA y entrar.
6. **Cambiar el paso 3.** `submitCode` con el TOTP real, el anti-reuso y los códigos de respaldo que se gastan; quitar `DEMO_TOTP_CODE`, `DEMO_BACKUP_CODES`, `isDemoTotpCode` e `isDemoBackupCode`, y acortar `DEMO_HINT`.
7. **Cambiar `/users/[id]`.** `resetTwoFactor` con su transacción, `deleteUser` borra los códigos, y `backupCodesRemaining` en la consulta, el tipo y `UserSecurity`.
8. **Actualizar `CLAUDE.md` y el SPEC 21.** 2FA real, `/login/setup`, `lib/totp.ts`, `features/auth/two-factor.ts`, `TOTP_ENCRYPTION_KEY`, `14_two_factor`, el seed, y "SPEC 22" → "SPEC 23" donde se refiere al usuario de la sesión.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `14_two_factor` está aplicada en la rama de ensayo de Neon.
- [x] Tras la migración, ningún usuario tiene `two_factor_active = true`.
- [x] `lib/totp.ts` da `287082` para la clave de RFC 6238 en el segundo 59, y solo importa de `node:crypto`.
- [x] El código no contiene `DEMO_TOTP_CODE`, `DEMO_BACKUP_CODES`, `123456` ni `ABCD-1234`.
- [x] `martin.vidal@example.com`, con la 2FA "Pendiente" y la contraseña correcta, llega a `/login/setup` con un QR y una clave manual.
- [x] Una app autenticadora real (Google Authenticator o Microsoft Authenticator) lee el QR y muestra "CRM TI" con el correo, y su código activa la 2FA.
- [x] `users.totp_secret` empieza por `v1.` y no contiene la clave manual mostrada.
- [x] Recargar `/login/setup` antes de confirmar muestra la misma clave manual.
- [x] Al confirmar, se ven 10 códigos `XXXX-XXXX` distintos, `user_backup_code` tiene 10 filas del usuario con `used_at` nulo, y ningún `code_hash` coincide con un código mostrado.
- [x] "Entrar al CRM" está `disabled` hasta marcar "Ya guardé mis códigos de respaldo", y luego lleva a `next`.
- [x] "Descargar .txt" descarga `crm-ti-codigos-de-respaldo.txt` con los 10 códigos.
- [x] Cerrar sesión y volver a entrar pide el código en `/login/verify`, y el código actual de la app entra.
- [x] El mismo código TOTP usado otra vez en un segundo login, dentro de los mismos 30 s, se rechaza con "Código inválido o vencido…".
- [x] Un código de respaldo entra una vez; la segunda vez se rechaza con "Código de respaldo inválido…", y `/users/[id]` muestra "Quedan 9 de 10 códigos de respaldo.".
- [x] Un código de respaldo se acepta en minúsculas y sin guion.
- [x] Cinco códigos erróneos en `/login/setup` bloquean la cuenta con "Demasiados intentos fallidos. Vuelve a intentarlo en 15 minutos.".
- [x] Con "Exigir 2FA" activada, `/login/setup` no muestra "Ahora no", y llamar a `skipTwoFactorSetup` desde DevTools responde "La verificación en dos pasos es obligatoria." sin crear sesión.
- [x] Con "Exigir 2FA" desactivada, "Ahora no" entra en `/dashboard`, y el siguiente login vuelve a `/login/setup` con la misma clave manual.
- [x] Sin sesión, `/login/setup` redirige a `/login`; tras el paso 1, a `/login/password`; con `step: "code"`, a `/login/verify`. Con sesión, a `/dashboard`.
- [x] "Restablecer 2FA" en `/users/[id]` deja la 2FA "Pendiente", borra `totp_secret` y los `user_backup_code` del usuario, escribe `two_factor_reset_at` y borra sus filas de `session`.
- [x] Tras "Restablecer 2FA", un navegador con "Confiar en este dispositivo" para esa cuenta va a `/login/setup` en vez de entrar.
- [x] Eliminar un usuario con códigos de respaldo lo borra sin error y sin dejar filas en `user_backup_code`.
- [x] Con `TOTP_ENCRYPTION_KEY` sin definir, la contraseña correcta de un usuario "Pendiente" muestra "No pudimos iniciar sesión. Inténtalo de nuevo." y la terminal muestra `[auth] TOTP_ENCRYPTION_KEY no está definida`.
- [x] `npx prisma db seed` tras configurar la 2FA de Martín Vidal la conserva activa con sus códigos.
- [x] Con Playwright, `/login/setup` (las dos fases) y `/login/verify` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** este spec es el 22 y el del usuario de la sesión pasa al 23. Lo eligió el usuario.
- **Sí:** configurar la 2FA en un paso del login (`/login/setup`). Coincide con "Tendrá que configurarla al entrar" y no necesita el usuario de la sesión; lo eligió el usuario.
- **No:** pantalla "Mi cuenta" en este spec. Necesita el usuario de la sesión del SPEC 23.
- **Sí:** sin "Exigir 2FA", `/login/setup` se ofrece con "Ahora no" en cada login. Sin pantalla de perfil, es la única forma de activarla voluntariamente; lo eligió el usuario.
- **Sí:** TOTP propio en `lib/totp.ts` con `node:crypto`. RFC 6238 son pocas líneas y sigue el patrón de `lib/password.ts`; lo eligió el usuario.
- **Sí:** `qrcode` para el QR, como data URL en un `<img>`. Evita `dangerouslySetInnerHTML` y mantiene el fondo blanco que necesitan los lectores en tema oscuro.
- **No:** `otplib`. Una dependencia más para algo que cabe en un archivo.
- **Sí:** secreto cifrado con AES-256-GCM y `TOTP_ENCRYPTION_KEY`. Un volcado de la base no permite generar códigos, y cambiar `AUTH_SECRET` no rompe la 2FA; lo eligió el usuario.
- **No:** secreto en texto plano ni cifrado con `AUTH_SECRET`. Lo primero expone los códigos y lo segundo ata dos claves con propósitos distintos.
- **Sí:** 10 códigos de respaldo de un solo uso en la tabla `user_backup_code`. Lo eligió el usuario.
- **Sí:** `code_hash` es un HMAC-SHA256 con `TOTP_ENCRYPTION_KEY`, no un SHA-256 simple. Con unos 40 bits de entropía, un SHA-256 se podría recorrer por fuerza bruta a partir de un volcado.
- **Sí:** el secreto sin confirmar vive en la base, en `totp_secret` con `two_factor_active = false`. Recargar o volver más tarde muestra el mismo QR; lo eligió el usuario.
- **No:** secreto pendiente en `crm_login`. La cookie está firmada pero no cifrada, y se pierde a los 10 minutos.
- **Sí:** el secreto se genera en `submitPassword`, no al pintar `/login/setup`. Una página no escribe en la base al renderizar.
- **Sí:** SHA-1, 6 dígitos, 30 s y una ventana de ±1 intervalo, con anti-reuso por `totp_last_step`. Son los parámetros que entienden todas las apps; lo eligió el usuario.
- **Sí:** los fallos de `/login/setup` cuentan para el bloqueo del SPEC 21. Si no, se podría probar códigos sin límite.
- **Sí:** `confirmTwoFactorSetup` crea la sesión y devuelve los códigos sin redirigir. Los códigos solo están en claro en esa respuesta: no se pueden volver a leer en otra petición.
- **Sí:** "Entrar al CRM" exige marcar "Ya guardé mis códigos de respaldo". Lo eligió el usuario.
- **No:** "Confiar en este dispositivo" en `/login/setup`. Se ofrece en `/login/verify`, en el siguiente login; mantiene el paso nuevo más corto.
- **Sí:** "Restablecer 2FA" borra las sesiones y anula los dispositivos de confianza con `two_factor_reset_at`. Si no, un dispositivo de confianza entraría hasta 30 días sin 2FA configurada; lo eligió el usuario.
- **Sí:** el momento de la confianza se calcula como vencimiento − 30 días. Evita cambiar el formato de `crm_trusted`.
- **Sí:** "Exigir 2FA" ya no decide si se salta el paso para un usuario "Pendiente": siempre ve `/login/setup`, y el ajuste solo decide si puede omitirlo.
- **Sí:** el seed crea los usuarios "Pendientes" y no toca la 2FA al actualizarlos. Volver a sembrar no borra lo configurado y no hay secretos en el repositorio; lo eligió el usuario.
- **No:** un secreto fijo de ejemplo en el seed. Quedaría público en git.
- **Sí:** mostrar en `/users/[id]` cuántos códigos de respaldo quedan, solo lectura. Lo eligió el usuario.
- **Sí:** la migración pone `two_factor_active = false` en todas las filas. Hoy ninguna "Activa" tiene secreto y no podría entrar.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Se pierde o cambia `TOTP_ENCRYPTION_KEY` y ningún secreto se puede descifrar. | Error genérico y `[auth]` en la terminal, sin el valor. Un administrador usa "Restablecer 2FA"; el seed no la restablece. Guardar la clave junto a `AUTH_SECRET`. |
| Todos los administradores pierden el teléfono y los códigos de respaldo. | Se acepta. En ensayo se arregla con SQL (`two_factor_active = false`, `totp_secret = NULL`). |
| El reloj del servidor o del teléfono se desvía más de 30 s. | La ventana de ±1 intervalo tolera hasta unos 60 s. |
| Dos pestañas confirman `/login/setup` a la vez y generan dos juegos de códigos. | `confirmTwoFactorSetup` comprueba `two_factor_active` dentro de la transacción y responde `expired` a la segunda. |
| El usuario recarga en la fase de códigos y los pierde. | El aviso dice que no los volverá a ver. Para tener otros, un administrador usa "Restablecer 2FA". |
| Restablecer la 2FA propia cierra la sesión con la que se está trabajando. | Se aceptó hasta el SPEC 23, que sabe quién es el usuario de la sesión y no deja restablecer la 2FA propia. |
| La migración desactiva la 2FA de todos y, sin "Exigir 2FA", nadie la configura. | Con "Exigir 2FA" (por defecto), el siguiente login obliga a configurarla. |
| `next dev` escribe en la terminal los argumentos de las acciones, incluidos los códigos. | Pasa solo en desarrollo, como con la contraseña del SPEC 21. Un TOTP caduca en 30 s y un código de respaldo se gasta. |
| Probar contra la base principal deja secretos o bloqueos reales. | Usar `.env.ensayo`, comprobando su host. |
| La migración se aplica por error a la rama principal. | Comprobar el host de `DIRECT_URL` antes de `migrate deploy`. |

## Qué **no** está en este spec

- Pantalla "Mi cuenta" y regenerar códigos de respaldo sin "Restablecer 2FA" (SPEC 24).
- El usuario de la sesión en lugar de `CURRENT_USER_ID` y el panel de sesiones (SPEC 23).
- WebAuthn, passkeys, SMS o correo como segundo factor.
- Recuperación de cuenta sin códigos de respaldo.
- "Confiar en este dispositivo" en `/login/setup`.
- Aviso de pocos códigos de respaldo en el login.
- Rotar `TOTP_ENCRYPTION_KEY`.
- Permisos por rol y despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
