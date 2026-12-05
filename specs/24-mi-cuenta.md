# SPEC 24 — Mi cuenta

> **Estado:** Implementado
> **Depende de:** SPEC 12, SPEC 15, SPEC 21, SPEC 22, SPEC 23
> **Fecha:** 2026-12-05
> **Objetivo:** Que el usuario de la sesión tenga en `/account` su propia contraseña, el cambio de teléfono de su 2FA (con códigos de respaldo nuevos) y sus sesiones abiertas, confirmando cada cambio con su contraseña o su código 2FA actual.

## Por qué existe este spec

El SPEC 22 dejó la 2FA configurable solo en el login, y el SPEC 23 deshabilitó "Restablecer 2FA" en la cuenta propia.
Hoy un usuario que cambia de teléfono depende de otro administrador: este le restablece la 2FA, se le cierran las sesiones y la configura de nuevo al entrar.
Un administrador que se queda solo no puede hacerlo (riesgo aceptado en el SPEC 23 "hasta el SPEC 24").

Tampoco puede cambiar su propia contraseña: solo un administrador le pone una temporal desde `/users/[id]`.
Sus sesiones abiertas se ven en su propio `/users/[id]`, que está en el grupo "Configuración" junto a la gestión de otros usuarios.

## Alcance

**Incluye:**

- Ruta `/account` ("Mi cuenta"), a la que se llega pulsando la tarjeta del usuario en el menú lateral.
- Tarjeta "Contraseña": cambiar la propia con la contraseña actual. Quita la marca "Temporal", fecha el cambio y cierra las otras sesiones.
- Tarjeta "Verificación en dos pasos": estado, códigos de respaldo restantes y "Cambiar de teléfono" (código actual → QR nuevo → código del teléfono nuevo → 10 códigos de respaldo nuevos).
- Al confirmar el teléfono nuevo: anular los dispositivos de confianza y cerrar las otras sesiones.
- Tarjeta "Sesiones": las sesiones propias, con "Cerrar" por sesión y "Cerrar las otras sesiones".
- Migración `16_totp_pending_secret`: la columna `users.totp_pending_secret`.
- Los códigos y contraseñas erróneos en `/account` cuentan para el bloqueo del SPEC 21.
- Dominio nuevo `features/account` (componentes, `queries.ts`, `actions.ts`, `schemas.ts`).
- Mover a `features/auth/verification.ts` las funciones de bloqueo y comprobación de códigos de `features/auth/actions.ts`, sin cambiar su comportamiento.
- Extraer `SessionList` de `UserSecurity` y `BackupCodesPanel` de `SetupStep`, sin cambios visuales.
- En `/users/[id]` de la cuenta propia, el texto bajo "Restablecer 2FA" pasa a "Para cambiar tu 2FA, ve a Mi cuenta." con enlace a `/account`.
- "Restablecer 2FA" borra también `totp_pending_secret`.
- Actualizar `CLAUDE.md` y la mención a "SPEC 24" del riesgo del SPEC 23.

**Fuera de alcance:**

- Activar la 2FA desde `/account` con la 2FA "Pendiente": se sigue configurando en `/login/setup`.
- "Regenerar códigos de respaldo" sin cambiar de teléfono.
- Desactivar la propia 2FA.
- Editar los datos propios (nombre, apellido, usuario, correo): siguen en `/users/[id]`.
- Pedir el código 2FA para cambiar la contraseña: basta la contraseña actual.
- Obligar a cambiar la contraseña temporal al entrar.
- Avisos por correo de cambios de seguridad.
- Redirigir `/users/[id]` propio a `/account`.
- Permisos por rol.
- Despliegue en producción.

## Modelo de datos

### Migración `16_totp_pending_secret`

```prisma
model users {
  // … campos actuales …
  totp_pending_secret String? @db.VarChar(255) // secreto nuevo sin confirmar de "Cambiar de teléfono", cifrado como totp_secret; NULL si no hay cambio en curso
}
```

- Solo existe con `two_factor_active = true`. El secreto sin confirmar de `/login/setup` sigue en `totp_secret`, como en el SPEC 22.
- Mientras existe, `totp_secret` sigue siendo el que vale para entrar.
- La borran `confirmTwoFactorChange` (pasa a `totp_secret`), `cancelTwoFactorChange` y `resetTwoFactor`.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/16_totp_pending_secret/migration.sql`. No lleva SQL a mano.

### Tipos

```ts
// features/account/types/account.ts
export interface Account {
  firstName: string;
  lastName: string;
  email: string;
  roleName: string;              // "" si no tiene rol
  passwordTemporary: boolean;
  passwordChangedAt: string;     // ISO 8601
  twoFactorActive: boolean;
  backupCodesRemaining: number;  // códigos con used_at nulo
  twoFactorChangePending: boolean; // totp_pending_secret no es NULL
}

export interface TwoFactorChangeSetup {
  qrDataUrl: string;   // QR del secreto nuevo
  manualKey: string;   // formatManualKey(secreto nuevo)
}
```

Resultados de las acciones de `features/account/actions.ts`:

| Acción | Devuelve |
|---|---|
| `changePassword` | `{ ok, closedSessions?, sessions?, fieldErrors?, formError? }` |
| `startTwoFactorChange` | `{ ok, setup?: TwoFactorChangeSetup, fieldErrors?, formError? }` |
| `confirmTwoFactorChange` | `{ ok, backupCodes?, closedSessions?, sessions?, fieldErrors?, formError? }` |
| `cancelTwoFactorChange` | `{ ok, formError? }` |
| `revokeOwnSession`, `revokeOtherSessions` | `{ ok, sessions?, formError? }` |

- `sessions` es `UserSession[]` (`features/users/types/user.ts`), para repintar la tarjeta "Sesiones" sin recargar.
- `closedSessions` lo cuenta la base, para "Cerramos N sesiones.": la lista del navegador no incluye las sesiones abiertas después de cargar la página.
- `formError` y `fieldErrors` van ya en texto.

### `features/auth/verification.ts` (nuevo)

Con `server-only`; importa `lib/db`. Recibe, sin cambios, lo que hoy son funciones internas de `features/auth/actions.ts`: `isLocked`, `lockedError`, `registerFailure`, `resetFailures`, `acceptTotpCode` y `spendBackupCode`.
`features/auth/actions.ts` y `features/account/actions.ts` las importan de ahí.

## Comportamiento

### Entrada y pantalla

- `app/account/layout.tsx` sigue el patrón de los 8 layouts con `AppShell`: `account={<AccountCard />}` e `<IdleGuard />` junto a `children`. Pasa a haber 9.
- `AppShell` envuelve `account` en un `<Link href="/account">` con estilo de tarjeta pulsable. La prop `active` acepta además `"account"`: entonces ningún elemento del menú lleva `aria-current` y el enlace de la tarjeta lleva `aria-current="page"`.
- `/account` no tiene miga con enlace: la cabecera es "Mi cuenta" con el nombre completo, el correo y el rol ("Sin rol").
- `app/account/page.tsx` lee `getAccount()` y `listUserSessions(<userId de la sesión>)` con `await connection()` dentro de `<Suspense>` ("Cargando tu cuenta…") y pasa `minPasswordLength` de `getSecurityPolicy()`. Tiene `error.tsx` con "No pudimos cargar tu cuenta." y "Reintentar".
- `getAccount()` (`features/account/queries.ts`, `server-only`) empieza con `await requireSession()` y usa `select` explícito, sin `password` ni `totp_secret`. De `totp_pending_secret` solo devuelve si es nulo (`twoFactorChangePending`), nunca su valor.
- Tres tarjetas, en este orden: "Contraseña", "Verificación en dos pasos" y "Sesiones".
- Los botones de las tres son inmediatos: no hay un "Guardar" común.

### Bloqueo

- Cada acción de `/account` que compara una contraseña o un código comprueba primero `locked_until`. Bloqueada, responde "Demasiados intentos fallidos. Vuelve a intentarlo en N minutos." sin comparar.
- Una contraseña o un código erróneo llama a `registerFailure`: con 5 seguidos, `locked_until` a 15 min, como en el login.
- La sesión actual no se cierra al bloquear. El bloqueo afecta a `/account` y al próximo login.
- Un acierto llama a `resetFailures`.

### Tarjeta "Contraseña"

- Texto: "Cambiada hace N días" (con `useToday` y `daysSince`) y, si `passwordTemporary`, "Temporal: cámbiala por una propia." en tono `amber`.
- Campos "Contraseña actual" (`type="password"`, `autoComplete="current-password"`, con el ojo para mostrarla) y "Contraseña nueva" (`PasswordField` con `revealable`, "Generar segura" y el medidor de fuerza), y el botón "Cambiar contraseña" ("Guardando…").
- El navegador comprueba el largo mínimo con `getPasswordError(password, minPasswordLength)`, como `/users`.

`changePassword({ currentPassword, newPassword })`:

1. `await requireActionSession()` y `safeParse` con `getChangePasswordSchema(minLength)` (`features/account/schemas.ts`), que relee el mínimo de `getSecurityPolicy()`.
2. Bloqueo.
3. `verifyPassword(currentPassword, hash)`. Si falla: `registerFailure` y `fieldErrors.currentPassword` = "La contraseña actual no es correcta.".
4. `verifyPassword(newPassword, hash)`. Si coincide: "Elige una contraseña distinta de la actual." en `fieldErrors.newPassword`, sin contar fallo.
5. En una transacción: `password = hashPassword(newPassword)`, `password_temporary = false`, `password_changed_at = now()`, y borra las sesiones del usuario salvo la actual.
6. `resetFailures`, `revalidatePath("/account")` y `revalidatePath("/users", "layout")`.
7. Aviso "Contraseña cambiada." y, si cerró alguna, "Cerramos N sesiones." ("Cerramos 1 sesión."). Vacía los dos campos y repinta "Sesiones".

### Tarjeta "Verificación en dos pasos"

**2FA "Pendiente":** "Pendiente. La configurarás la próxima vez que entres." Sin botones.

**2FA activa, sin cambio en curso:** "Activa · Usa una app autenticadora (TOTP).", el texto de códigos restantes de `UserSecurity` ("Quedan N de 10 códigos de respaldo.", "No quedan…" en `amber`) y el botón "Cambiar de teléfono".

**Fase 1 — Código actual.** Al pulsar "Cambiar de teléfono", o con `twoFactorChangePending` al cargar (con el texto "Tienes un cambio de teléfono sin terminar."):

- Campo de código con el cambio entre "app autenticadora" y "código de respaldo" de `/login/verify` (`CodeMode`, `getCodeFormatError`, `WRONG_CODE_ERRORS`).
- Botones "Continuar" ("Verificando…") y "Cancelar".
- "Continuar" llama a `startTwoFactorChange({ mode, code })`:
  1. Sesión, `safeParse`, bloqueo y `TOTP_ENCRYPTION_KEY` (sin ella, error genérico y `[account] TOTP_ENCRYPTION_KEY no está definida`).
  2. Sin 2FA activa: "Tu 2FA ya no está activa. Recarga la página.".
  3. Comprueba el código contra `totp_secret` con `acceptTotpCode` (anti-reuso por `totp_last_step`) o `spendBackupCode` (lo gasta). Si falla: `registerFailure` y el texto de `WRONG_CODE_ERRORS`.
  4. Si no hay `totp_pending_secret`, genera un secreto, lo cifra y lo guarda. Si ya hay uno, lo reutiliza: el QR es el mismo.
  5. `resetFailures` y devuelve `setup` con el QR (`buildOtpauthUri` con el correo) y la clave manual.
- "Cancelar" en esta fase, sin cambio en curso, solo cierra el formulario. Con cambio en curso, llama a `cancelTwoFactorChange()`.

**Fase 2 — Teléfono nuevo.** Como la fase 1 de `/login/setup`: QR en `<img>` sobre fondo claro, "¿No puedes escanearlo? Escribe esta clave:" con "Copiar", campo "Código de 6 dígitos" del teléfono nuevo y los botones "Confirmar cambio" ("Verificando…") y "Cancelar".

`confirmTwoFactorChange({ code })`:

1. Sesión, `safeParse`, bloqueo y `TOTP_ENCRYPTION_KEY`.
2. Sin `totp_pending_secret`: "Empieza de nuevo el cambio de teléfono.".
3. Descifra el secreto pendiente y busca el intervalo con `findTotpStep`. Si no coincide: `registerFailure` y "Código inválido o vencido. Espera el siguiente e inténtalo otra vez.". El secreto actual no sirve en este paso.
4. En una transacción con un `updateMany` condicionado a `totp_pending_secret` igual al leído (si no actualiza ninguna fila, el error del paso 2):
   - `totp_secret = <pendiente>`, `totp_pending_secret = NULL`, `totp_last_step = <intervalo>` y `two_factor_reset_at = now()`.
   - Borra los `user_backup_code` del usuario e inserta 10 nuevos.
   - Borra las sesiones del usuario salvo la actual.
5. `resetFailures`, `revalidatePath("/account")` y `revalidatePath("/users", "layout")`.
6. Devuelve los 10 códigos en claro y la lista de sesiones nueva. No se pueden volver a leer.

`cancelTwoFactorChange()`: sesión y `totp_pending_secret = NULL`. No pide código. Sin cambio en curso, responde `ok` sin escribir.

**Fase 3 — Códigos de respaldo.** `BackupCodesPanel`, el mismo de la fase 2 de `/login/setup`: aviso, los 10 códigos, "Copiar", "Descargar .txt" (`crm-ti-codigos-de-respaldo.txt`) y la casilla "Ya guardé mis códigos de respaldo". El botón final dice "Listo", está `disabled` hasta marcar la casilla y vuelve al estado "2FA activa" con "Quedan 10 de 10 códigos de respaldo.". Encima, el aviso "Cambiaste de teléfono. Cerramos N sesiones." (sin "Cerramos…" si no cerró ninguna).

- Recargar en la fase 3 pierde los códigos, como en `/login/setup`.
- `two_factor_reset_at = now()` anula todos los dispositivos de confianza, también el actual: el siguiente login de cualquier navegador pide código.

### Tarjeta "Sesiones"

- `SessionList` (extraída de `UserSecurity`), en modo cuenta propia: total, filas con dispositivo, IP y "Activa hace N min", "Esta sesión" sin botón, "Cerrar" en las demás y "Cerrar las otras sesiones" (`disabled` si solo queda la propia).
- `revokeOwnSession(sessionId)` borra la sesión si es del usuario de la sesión; la actual responde "No puedes cerrar la sesión que estás usando.". Aviso "Sesión cerrada.".
- `revokeOtherSessions()` borra todas las del usuario salvo la actual. Aviso "Cerramos N sesiones.".
- Las dos usan `session.userId`, nunca un id del navegador, revalidan `/account` y `/users` y no piden código.

### Acciones: reglas comunes

- `features/account/actions.ts` lleva `"use server"`. Cada acción exportada empieza con `await requireActionSession()`, antes de `safeParse` y fuera de cualquier `try`.
- Registran `[account] <acción> falló: <detalle>`, sin contraseñas, códigos ni secretos. Un fallo de la base responde "No pudimos guardar los cambios. Inténtalo de nuevo.".
- `next.config.ts` mantiene `logging.serverFunctions: false`: los argumentos llevan contraseñas y códigos.

### `/users/[id]` (cambia)

- En la cuenta propia, "Restablecer 2FA" sigue `disabled`. El texto pasa a "Para cambiar tu 2FA, ve a Mi cuenta.", con "Mi cuenta" enlazado a `/account`.
- `resetTwoFactor` pone también `totp_pending_secret = NULL`.

### Arquitectura

- `features/account` importa de `features/auth` (`session`, `two-factor`, `verification`, `utils`, `constants` y `BackupCodesPanel`), de `features/users` (`PasswordField`, `getPasswordSchema`, `getPasswordError`, `daysSince`, `getFullName`, `SessionList`, `listUserSessions` y el tipo `UserSession`), `getSecurityPolicy` de `features/settings/queries`, `lib/totp` y `lib/password`.
- Ningún dominio importa de `features/account`; solo `app/account`.
- Solo `features/account/queries.ts` y `features/account/actions.ts` importan `lib/db` en el dominio. Con ellos y `features/auth/verification.ts`, cambian las listas de `CLAUDE.md` de archivos con `lib/db` y con `"use server"` (pasan a ser nueve).

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions, `revalidatePath`, `Link` y layouts.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** `totp_pending_secret` en `users`, `16_totp_pending_secret/migration.sql`, `migrate deploy` en ensayo y `npx prisma generate`. `resetTwoFactor` la pone en `NULL`.
2. **Mover las funciones de verificación.** Crear `features/auth/verification.ts` con `isLocked`, `lockedError`, `registerFailure`, `resetFailures`, `acceptTotpCode` y `spendBackupCode`, e importarlas desde `features/auth/actions.ts`. El login funciona igual.
3. **Extraer los componentes compartidos.** `SessionList` (`features/users/components/session-list.tsx`) desde `UserSecurity` y `BackupCodesPanel` (`features/auth/components/backup-codes-panel.tsx`) desde `SetupStep`, con el texto del botón final como prop. `/users/[id]` y `/login/setup` se ven igual.
4. **Crear `/account` con la cabecera y "Sesiones".** `app/account/{layout,page,error}.tsx`, `features/account/{types,queries.ts}`, la tarjeta del menú como enlace con `active="account"`, y `revokeOwnSession` y `revokeOtherSessions`.
5. **Tarjeta "Contraseña".** `getChangePasswordSchema`, `changePassword` con el bloqueo y el componente.
6. **Tarjeta "Verificación en dos pasos".** `startTwoFactorChange`, `confirmTwoFactorChange`, `cancelTwoFactorChange` y sus tres fases.
7. **Cambiar `/users/[id]` propio.** Texto con enlace a `/account` bajo "Restablecer 2FA".
8. **Actualizar `CLAUDE.md` y el SPEC 23.** `/account`, `features/account`, `features/auth/verification.ts`, `16_totp_pending_secret`, los 9 layouts con `AppShell`, los nueve archivos con `"use server"`, y el riesgo del administrador solo del SPEC 23.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `16_totp_pending_secret` está aplicada en la rama de ensayo de Neon.
- [x] Cada acción exportada de `features/account/actions.ts` empieza con `await requireActionSession()`, y `getAccount` con `await requireSession()`.
- [x] Sin sesión, `/account` lleva a `/login?next=%2Faccount`.
- [x] Pulsar la tarjeta del usuario en el menú lleva a `/account`; ahí la tarjeta tiene `aria-current="page"` y ningún elemento del menú lo tiene.
- [x] La cabecera muestra el nombre, el correo y el rol del usuario de la sesión, no los de Martín Vidal si se entró con otra cuenta.
- [x] Una contraseña actual errónea muestra "La contraseña actual no es correcta." y suma 1 a `failed_login_count`.
- [x] Una contraseña nueva igual a la actual muestra "Elige una contraseña distinta de la actual." y no cambia `password`.
- [x] Una contraseña nueva más corta que el mínimo de `/settings` se rechaza en el navegador y, enviada desde DevTools, en el servidor.
- [x] Con dos navegadores abiertos, cambiar la contraseña en uno muestra "Contraseña cambiada. Cerramos 1 sesión.", ese sigue navegando y el otro va a `/login` en su siguiente navegación.
- [x] Tras cambiarla, `/users` ya no marca "Temporal" esa cuenta y la antigüedad de su contraseña es 0 días; el siguiente login entra con la nueva y no con la anterior.
- [x] Con la 2FA "Pendiente", la tarjeta dice "Pendiente. La configurarás la próxima vez que entres." y no tiene botones.
- [x] "Cambiar de teléfono" no muestra ningún QR hasta enviar un código actual válido.
- [x] Un código TOTP ya usado en el login de los mismos 30 s se rechaza en la fase 1.
- [x] Un código de respaldo en la fase 1 se acepta una vez y queda con `used_at`.
- [x] Cinco códigos erróneos seguidos en `/account` muestran "Demasiados intentos fallidos. Vuelve a intentarlo en 15 minutos.", la sesión sigue abierta, y el login de otro navegador con esa cuenta también lo muestra.
- [x] Tras la fase 1, `users.totp_pending_secret` empieza por `v1.` y `totp_secret` no cambió; el código de la app vieja sigue entrando en otro navegador.
- [x] Recargar `/account` en la fase 2 muestra "Tienes un cambio de teléfono sin terminar."; tras un código actual válido, la clave manual es la misma de antes.
- [x] En la fase 2, el código de la app vieja se rechaza y el de la app nueva confirma el cambio.
- [x] Al confirmar, `totp_pending_secret` queda `NULL`, `totp_secret` cambió, `user_backup_code` tiene 10 filas nuevas sin usar del usuario y ninguna anterior, y se ven 10 códigos `XXXX-XXXX`.
- [x] "Listo" está `disabled` hasta marcar "Ya guardé mis códigos de respaldo", y luego la tarjeta muestra "Quedan 10 de 10 códigos de respaldo.".
- [x] Tras confirmar, la otra sesión del usuario va a `/login`, y un navegador con "Confiar en este dispositivo" pide el código de la app nueva al entrar.
- [x] "Cancelar" en la fase 2 deja `totp_pending_secret` en `NULL` y la 2FA sigue funcionando con la app vieja.
- [x] "Restablecer 2FA" desde otra cuenta, con un cambio en curso, deja `totp_pending_secret` en `NULL`.
- [x] La tarjeta "Sesiones" marca la actual como "Esta sesión"; "Cerrar" sobre otra muestra "Sesión cerrada." y "Cerrar las otras sesiones" deja solo la actual.
- [x] `revokeOwnSession` con la sesión actual, desde DevTools, responde "No puedes cerrar la sesión que estás usando." y no la borra.
- [x] Con `TOTP_ENCRYPTION_KEY` sin definir, "Continuar" muestra el error genérico y la terminal muestra `[account] TOTP_ENCRYPTION_KEY no está definida`.
- [x] La terminal no muestra contraseñas, códigos ni secretos al usar `/account`.
- [x] En `/users/[id]` de la cuenta propia, bajo "Restablecer 2FA" se lee "Para cambiar tu 2FA, ve a Mi cuenta." y el enlace lleva a `/account`.
- [x] `/users/[id]` y `/login/setup` se ven igual que antes de extraer `SessionList` y `BackupCodesPanel`, y el login completo (contraseña, código, configuración y bloqueo) funciona igual.
- [x] Con Playwright, `/account` en sus estados (2FA pendiente, activa, fases 1, 2 y 3, y varias sesiones) no tiene errores en consola ni desborda en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** `/account`, enlazada desde la tarjeta del usuario del menú. No añade un elemento al menú y la tarjeta ya identifica al usuario; lo eligió el usuario.
- **No:** "Mi cuenta" en el grupo "Configuración" ni dentro de `/settings`. Ese grupo gestiona a otros usuarios y ajustes globales.
- **Sí:** contraseña, cambio de teléfono y sesiones. Lo eligió el usuario.
- **No:** editar nombre, apellido, usuario y correo en `/account`. Ya se hace en `/users/[id]`.
- **Sí:** de la 2FA, solo "Cambiar de teléfono". Lo eligió el usuario.
- **No:** activar la 2FA "Pendiente" desde `/account`. Ya se configura en `/login/setup`.
- **No:** "Regenerar códigos de respaldo" aparte ni "Desactivar". Lo eligió el usuario.
- **Sí:** cambiar de teléfono reemplaza los 10 códigos de respaldo. Es la única forma de renovarlos sin un administrador; lo eligió el usuario.
- **Sí:** el código actual (TOTP o respaldo) antes de ver un QR. Una sesión olvidada abierta no basta para llevarse la 2FA; lo eligió el usuario.
- **No:** pedir el código actual y el nuevo en un solo paso. Generaría un secreto sin haber verificado a nadie.
- **Sí:** el secreto nuevo en `users.totp_pending_secret`, cifrado como `totp_secret`. El secreto no viaja al navegador y recargar no obliga a escanear otro QR; lo eligió el usuario.
- **No:** guardar el secreto nuevo en el estado del navegador. Viajaría al cliente y recargar lo perdería.
- **Sí:** con un cambio en curso, recargar pide de nuevo el código actual antes de mostrar el mismo QR. Mantiene la regla de no ver un QR sin verificar.
- **Sí:** confirmar el teléfono nuevo anula los dispositivos de confianza (`two_factor_reset_at`) y cierra las otras sesiones. Si el teléfono viejo se perdió o lo robaron, nada sigue entrando con él; lo eligió el usuario.
- **Sí:** cambiar la contraseña pide solo la contraseña actual. Lo eligió el usuario.
- **Sí:** cambiar la contraseña cierra las otras sesiones, rechaza la misma contraseña, quita "Temporal" y fecha el cambio. Lo eligió el usuario.
- **Sí:** los fallos en `/account` cuentan para el bloqueo del login, sin cerrar la sesión actual. Si no, se podrían probar contraseñas y códigos sin límite; lo eligió el usuario.
- **No:** cerrar todas las sesiones al bloquear. Echaría al usuario legítimo que se equivocó.
- **Sí:** un acierto en `/account` reinicia el contador de fallos. En el login solo lo reinicia crear la sesión, pero aquí la sesión ya existe.
- **Sí:** las sesiones de `/account` usan acciones propias con `session.userId`. Lo que depende de quién es el usuario no sale del navegador.
- **Sí:** "Restablecer 2FA" sigue deshabilitado en la cuenta propia de `/users/[id]`, con un enlace a `/account`. Lo eligió el usuario.
- **No:** redirigir `/users/[id]` propio a `/account`. Ahí se siguen editando los datos propios.
- **Sí:** dominio nuevo `features/account`. No mezcla el login con la cuenta; lo eligió el usuario.
- **Sí:** mover el bloqueo y la comprobación de códigos a `features/auth/verification.ts`. Las dos rutas usan la misma lógica sin duplicarla.
- **Sí:** extraer `SessionList` y `BackupCodesPanel`. `/account` repite partes de `/users/[id]` y `/login/setup`.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| La migración se aplica por error a la rama principal. | Comprobar el host de `DIRECT_URL` antes de `migrate deploy`. |
| Mover las funciones de verificación cambia el login. | Es un paso propio sin cambios de comportamiento; un criterio prueba el login completo. |
| El usuario se bloquea a sí mismo en `/account` y no puede volver a entrar desde otro navegador durante 15 min. | Se acepta, como en el login. La sesión actual sigue abierta. |
| El usuario recarga en la fase 3 y pierde los códigos nuevos. | El aviso lo dice. Puede cambiar de teléfono otra vez con la app nueva. |
| Gastar un código de respaldo en la fase 1 y cancelar deja uno menos. | Se acepta: el código se usó para verificar. |
| Un administrador restablece la 2FA durante un cambio en curso. | `resetTwoFactor` borra `totp_pending_secret` y `confirmTwoFactorChange` lo comprueba en un `updateMany` condicionado. |
| `next dev` escribe en la terminal las contraseñas y los códigos. | `logging.serverFunctions: false` sigue en `next.config.ts`. |
| Probar contra la base principal cambia contraseñas o 2FA reales. | Usar `.env.ensayo`, comprobando su host. |

## Qué **no** está en este spec

- Activar, desactivar o regenerar códigos de la 2FA sin cambiar de teléfono.
- Editar los datos propios en `/account`.
- Código 2FA para cambiar la contraseña.
- Cambio obligatorio de la contraseña temporal al entrar.
- Avisos por correo.
- Permisos por rol.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
