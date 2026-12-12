# SPEC 33 — Contraseña temporal en altas y restablecimientos de 2FA, límite por IP en `/account` y limpieza programada

> **Estado:** Implementado
> **Depende de:** SPEC 22, SPEC 27, SPEC 30, SPEC 31, SPEC 32
> **Fecha:** 2026-12-11
> **Objetivo:** Cerrar los hallazgos 1, 2 y 3 de la auditoría del 2026-12-11: toda contraseña que elige un administrador será temporal, la lista de dispositivos avisará de que revocar no cierra sesiones, `/account` tendrá el límite por IP del login y la limpieza de `login_rate_limit` y `trusted_device` correrá a diario con Vercel Schedules.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-11 (`security/auditoria-seguridad-2026-12-11.md`) deja tres hallazgos abiertos que no están aceptados:

- **Hallazgo 1 (baja):** una cuenta con la 2FA "Pendiente" y una contraseña que no es temporal queda protegida solo por esa contraseña, sin plazo. Pasa por dos caminos:
  - un alta con "Pedir que la cambie en su primer inicio de sesión" desmarcada;
  - "Restablecer 2FA", que deja la contraseña de siempre.

  Quien tenga esa contraseña entra en `/login/setup`, configura la 2FA en su teléfono y se queda con la cuenta. La caducidad de 72 horas del SPEC 31 solo cubre las contraseñas temporales.
- **Hallazgo 2 (informativo):** revocar un dispositivo de confianza no cierra las sesiones abiertas desde él, y la lista no lo dice.
- **Hallazgo 3 (informativo), pendiente desde el 2026-12-07:** la limpieza de `login_rate_limit` (y desde el SPEC 32 la de `trusted_device`) solo es oportunista. Corre cuando alguien usa el login, como mucho una vez cada 10 minutos por proceso. Producción ya está en Vercel y la limpieza programada nunca se hizo. Además, las acciones de `/account` que reservan intentos (`changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange`) escriben filas `pair:` y `code:`, pero no llaman a `consumeIpAttempt`: no tienen límite por IP y no disparan la limpieza.

La solución del hallazgo 1 reutiliza la caducidad que ya existe: si toda contraseña elegida por un administrador es temporal, caduca sola a las 72 horas.

Los hallazgos 4 (CSP con `'unsafe-inline'`) y 5 (`effect`) están aceptados.

## Alcance

**Incluye:**

- **Hallazgo 1, alta.** Quitar la casilla "Pedir que la cambie en su primer inicio de sesión" de `/users/new`. `createUser` guarda siempre `password_temporary = true`.
- **Hallazgo 1, restablecer.** "Restablecer 2FA" en `/users/[id]` pide una contraseña temporal en un panel de la tarjeta Seguridad. `resetTwoFactor` la guarda en la misma transacción, con `password_temporary = true` y `password_changed_at = now()`. La contraseña anterior deja de servir.
- **Hallazgo 2.** Un texto en `TrustedDeviceList`: "Revocar no cierra las sesiones abiertas; ciérralas en Sesiones abiertas.".
- **Hallazgo 3.** Una función privada programada con Vercel Schedules (`@vercel/schedules`), una vez al día a las 04:00 de Chile, que borra lo mismo que la limpieza oportunista y registra cuántas filas borró. La limpieza oportunista se queda como respaldo.
- **Hallazgo 3, `/account`.** `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange` llaman a `consumeIpAttempt`, como el login: suman al mismo límite por IP (`ip:<prefijo>`, 30 peticiones en 15 minutos) y disparan la limpieza oportunista.
- Actualizar `CLAUDE.md` y marcar los hallazgos 1, 2 y 3 como resueltos en el informe de la auditoría.

**Fuera de alcance (para specs futuros):**

- Las cuentas que hoy ya tienen la 2FA "Pendiente" con una contraseña no temporal (las sembradas, o altas antiguas con la casilla desmarcada). El cambio vale para las altas y los restablecimientos nuevos. En producción se revisan a mano.
- Cambiar el seed: las cuentas de ejemplo siguen con la contraseña de ejemplo no temporal.
- Ligar sesiones y dispositivos de confianza (`session.id_trusted_device`) y cerrar sesiones al revocar.
- Un plazo para la 2FA "Pendiente" basado en `two_factor_reset_at`.
- El límite por IP en las demás acciones de `/account` (`cancelTwoFactorChange` y las de cerrar sesiones o revocar dispositivos): no comparan contraseñas ni códigos.
- Cambiar `IP_LIMIT` o `IP_WINDOW_MINUTES`, o dar a `/account` un contador propio.
- Reintentos de la limpieza programada (un topic de Vercel Queues).
- Vigilar el tamaño de las tablas con métricas o alertas.
- Los hallazgos 4 y 5, aceptados.
- Migraciones: ninguna.

## Modelo de datos

Sin migración. `users`, `login_rate_limit` y `trusted_device` no cambian.

### Esquemas (`features/users/schemas.ts`)

```ts
// getCreateUserSchema(minPasswordLength) pierde forcePasswordChange.
// z.strictObject: una petición vieja con forcePasswordChange se rechaza como "invalid".

/** El id y la contraseña temporal de "Restablecer 2FA". */
export function getResetTwoFactorSchema(minPasswordLength: number); // z.strictObject({ id: userIdSchema, temporaryPassword: getPasswordSchema(minPasswordLength) })
```

`UserCreateValues` (`features/users/types/user.ts`) pierde `forcePasswordChange`.

### Acción `resetTwoFactor` (`features/users/actions.ts`)

```ts
// Antes: resetTwoFactor(id: string)
export async function resetTwoFactor(input: {
  id: string;
  temporaryPassword: string;
}): Promise<UserActionResult>;
```

- Un error de la contraseña vuelve como `fieldErrors.temporaryPassword` (`empty`, `tooShort` o `tooLong`), los mismos códigos que `updateUser`.

### Limpieza (`features/auth/verification.ts`)

```ts
/**
 * Borra las filas de login_rate_limit sin cambios en RATE_LIMIT_RETENTION_DAYS y sin
 * bloqueo vigente, y las de trusted_device vencidas. Cada borrado va en su propio try:
 * si uno falla, lo registra y hace el otro. Devuelve cuántas filas borró cada uno,
 * o null si ese borrado falló.
 */
export async function cleanupAuthRows(
  now: Date,
): Promise<{ rateLimits: number | null; trustedDevices: number | null }>;
```

- Es el cuerpo de la actual `cleanupRateLimits`, sacado a una función exportada.
- `cleanupRateLimits` (interna) sigue igual por fuera: comprueba el intervalo de 10 minutos y llama a `cleanupAuthRows`.

### Función programada

```ts
// app/api/schedules/auth-cleanup/route.ts (nuevo): el primer route handler del proyecto.
export const POST = handleSchedule(async () => { /* cleanupAuthRows(new Date()) */ });
```

```json
// vercel.json (nuevo)
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "functions": {
    "app/api/schedules/auth-cleanup/route.ts": {
      "experimentalTriggers": [{ "type": "schedule/v1beta" }]
    }
  },
  "schedules": {
    "auth-cleanup": {
      "schedule": "0 4 * * *",
      "timezone": "America/Santiago",
      "function": "api/schedules/auth-cleanup"
    }
  }
}
```

- El nombre `auth-cleanup` no se cambia nunca: renombrarlo borra el schedule y su historial.
- La clave de `functions` y el valor de `function` (la ruta en `.vercel/output/functions`, sin `.func`) se confirman con `vercel build` en el paso 5. Si son otros, se corrigen en `vercel.json`.
- Sin `jitter`: en Hobby siempre es de 15 minutos.
- `@vercel/schedules` va en `dependencies`.

## Comportamiento

### Alta de usuarios (`/users/new`)

- `UserCreateForm` quita la casilla. Bajo el campo "Contraseña inicial", en `text-compact text-ink-muted`: "Es temporal: tendrá que cambiarla en su primer inicio de sesión, y deja de servir a las 72 horas.".
- `UserPreview` muestra siempre "Temporal · cambio obligatorio" con una contraseña escrita ("—" sin ella).
- `createUser` escribe `password_temporary: true`. `password_changed_at` sigue tomando el valor por defecto `now()`.
- El primer acceso no cambia: contraseña, `/login/setup` (o código) y `/login/change-password`. Pasadas 72 horas, `submitPassword` responde el error único de credenciales, como con cualquier contraseña temporal.

### "Restablecer 2FA" (`/users/[id]`)

**Interfaz (`UserSecurity`):**

- El botón "Restablecer 2FA" sigue igual: deshabilitado con la 2FA "Pendiente", en la cuenta propia y mientras otra acción está en curso. Ya no restablece al pulsarlo: abre un panel debajo.
- El panel tiene:
  - el texto "Elige una contraseña temporal. La actual dejará de servir, y la nueva caduca a las 72 horas.";
  - un `PasswordField` "Contraseña temporal" con "Mínimo N caracteres", revelable y con generador, como el de "Definir contraseña temporal";
  - los botones "Restablecer 2FA" (`crm-btn crm-btn-sm crm-btn-primary`) y "Cancelar" (`crm-btn crm-btn-sm crm-btn-secondary`).
- "Cancelar" cierra el panel y vacía el campo.
- Los errores salen bajo el campo, con los textos de "Definir contraseña temporal": en el navegador con `getPasswordError` y, si el servidor responde `fieldErrors.temporaryPassword`, con el suyo.
- Sigue siendo inmediato: no pasa por "Guardar cambios" ni pide otra confirmación.
- `UserSecurity` recibe además `minPasswordLength`. `onResetTwoFactor` pasa a recibir la contraseña temporal.
- Tras `ok`:
  - el aviso es "2FA restablecida. Envíale la contraseña temporal: al entrar configurará la 2FA y elegirá otra contraseña.";
  - el panel se cierra y se vacía;
  - la lista de dispositivos se vacía, como hoy;
  - la tarjeta Contraseña muestra "Temporal, aún sin cambiar." con el usuario que devuelve la acción;
  - si "Definir contraseña temporal" estaba abierto en el formulario, se cierra y se vacía.

**Servidor (`resetTwoFactor`):**

1. `requireActionSession()` y `hasPermission("usuarios.editar")`, fuera de cualquier `try`, como hoy.
2. Valida con `getResetTwoFactorSchema(await getMinPasswordLength())`: el mínimo se relee en cada llamada. Un id inválido responde `USER_GONE`, como hoy.
3. La cuenta propia sigue respondiendo "No puedes restablecer tu propia 2FA.". Después, `checkTargetUser` (regla contra la escalada).
4. Calcula el hash con `hashPassword` antes de la transacción.
5. En la transacción de `updateFlags`, además de lo de hoy (2FA, secretos, códigos de respaldo, dispositivos y sesiones), escribe `password` (el hash), `password_temporary: true` y `password_changed_at: now`.

- No compara la contraseña temporal con la actual: el administrador no la conoce.
- `two_factor_reset_at` se sigue escribiendo, solo como registro.

### Dispositivos de confianza (`TrustedDeviceList`)

- Bajo "Entran sin pedir el código 2FA hasta su vencimiento.", en el mismo estilo: "Revocar no cierra las sesiones abiertas; ciérralas en Sesiones abiertas.".
- Solo sin `readOnly`: sin botones de revocar, el aviso sobra.
- Vale para `/account` y `/users/[id]`, porque el componente es compartido.

### Limpieza programada

**La función (`app/api/schedules/auth-cleanup/route.ts`):**

- `export const POST = handleSchedule(...)`. `handleSchedule` responde `400` a lo que no sea una ejecución del schedule.
- Llama a `cleanupAuthRows(new Date())`.
- Si los dos borrados funcionan, registra `[auth] limpieza programada: N filas de login_rate_limit y M de trusted_device` y termina.
- Si alguno devolvió `null` (su error ya quedó registrado por `cleanupAuthRows`), lanza `Error("limpieza programada incompleta")`. La ejecución queda como `500` en el historial de Schedules. No hay reintento: la del día siguiente lo vuelve a intentar.
- No lee cookies, sesión ni datos del navegador. No devuelve datos.

**`proxy.ts`:**

- Las rutas que empiezan por `/api/schedules/` pasan sin comprobar la sesión, como `/logout`. Así, si el scheduler pasa por el proxy, no lo redirige a `/login`.
- Es seguro aunque la ruta se alcanzara desde fuera: `handleSchedule` rechaza la petición y, en el peor caso, solo borraría filas que ya sobran.

**Limpieza oportunista:**

- `consumeIpAttempt` sigue llamando a `cleanupRateLimits`, con el intervalo de 10 minutos. Es el respaldo si el schedule falla o se desactiva.
- Desde este spec también la disparan las tres acciones de `/account` con límite por IP.

### Límite por IP en `/account` (`features/account/actions.ts`)

- `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange` llaman a `consumeIpAttempt(await getRequestIp(), now)` al entrar en su `try`: tras `requireActionSession()` y la validación de la entrada, antes de leer la base y antes de `reserveAttempt`. Es el mismo lugar que en las acciones del login.
- Cada llamada suma 1 al contador `ip:<prefijo>` de `login_rate_limit`, acierte o no. Es el mismo contador que el login: no hay fila nueva.
- Con más de `IP_LIMIT` (30) en la ventana de `IP_WINDOW_MINUTES` (15), responden `{ ok: false, formError }` con el texto de `ipLimitError`: "Demasiados intentos desde tu conexión. Vuelve a intentarlo en N minutos.". No leen la base, no reservan el intento y no comparan.
- Las tarjetas ya muestran `formError`: no cambia la interfaz.
- Un error de entrada (campo vacío, contraseña corta) no suma, como en el login: se responde antes del `try`.
- Un fallo de la base en `consumeIpAttempt` cae en el `catch` de la acción: "No pudimos guardar los cambios. Inténtalo de nuevo.", como hoy.
- `cancelTwoFactorChange`, `revokeOwnSession`, `revokeOtherSessions`, `revokeOwnTrustedDevice` y `revokeOwnTrustedDevices` no cambian.

### Arquitectura

- `app/api/schedules/auth-cleanup/route.ts` importa solo `handleSchedule` de `@vercel/schedules` y `cleanupAuthRows` de `features/auth/verification`. No importa `lib/db`.
- La regla de `CLAUDE.md` sobre sesión y permisos no se aplica a esta ruta: no es una consulta ni una Server Action, y la protege `handleSchedule`.
- `features/account/actions.ts` importa además `consumeIpAttempt` e `ipLimitError` de `features/auth/verification`, que ya usa.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de route handlers y de `proxy`. Antes del paso 5, leer la documentación de `@vercel/schedules` en `node_modules/@vercel/schedules`.
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Si las pruebas agotan el límite por IP, borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo.

1. **Alta siempre temporal.**
   - Quitar `forcePasswordChange` de `getCreateUserSchema`, `UserCreateValues`, `UserCreateForm` y `UserPreview`.
   - Añadir el texto bajo "Contraseña inicial".
   - `createUser` con `password_temporary: true`.
   - Comprobar a mano: un usuario nuevo aparece en `/users` como "Temporal, aún sin cambiar" y su primer acceso pasa por `/login/change-password`.
2. **"Restablecer 2FA" con contraseña temporal.**
   - `getResetTwoFactorSchema` y la nueva firma de `resetTwoFactor`.
   - El panel en `UserSecurity`, `minPasswordLength` y el nuevo `onResetTwoFactor` en `UserEditForm`.
   - Comprobar a mano: tras restablecer, la contraseña anterior da el error único y la temporal lleva a `/login/setup` y luego a `/login/change-password`.
3. **Texto de `TrustedDeviceList`.**
4. **Límite por IP en `/account`.**
   - `consumeIpAttempt` en `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange`, con el texto de `ipLimitError` en `formError`.
   - Comprobar a mano en ensayo: con la fila `ip:unknown` en `count = 30` dentro de la ventana, "Cambiar contraseña" en `/account` muestra el aviso y no cambia la contraseña.
5. **Limpieza programada.**
   - Sacar `cleanupAuthRows` de `cleanupRateLimits`.
   - Instalar `@vercel/schedules`.
   - Crear la ruta, `vercel.json` y la excepción en `proxy.ts`.
   - Con la Vercel CLI (`npm i -g vercel`, `vercel login` y `vercel link`, que hace el usuario): `vercel build` y comprobar en `.vercel/output/functions` la ruta de la función. Ajustar `vercel.json` si no coincide. Comprobar que `.vercel/` está en `.gitignore`.
   - Si `vercel build` no admite el trigger en un route handler de Next, parar y avisar al usuario: la alternativa es un schedule con `path` y `CRON_SECRET`, que necesita otra decisión.
6. **Documentación.** En `CLAUDE.md`:
   - el alta siempre temporal, sin la casilla;
   - `resetTwoFactor` con contraseña temporal y el panel de la tarjeta Seguridad;
   - el texto nuevo de `TrustedDeviceList`;
   - el límite por IP en las tres acciones de `/account` (sustituye a "`/account` no tiene límite por IP") y que también disparan la limpieza oportunista;
   - `cleanupAuthRows`, la ruta `app/api/schedules/auth-cleanup/route.ts`, `vercel.json`, la excepción del proxy y `@vercel/schedules`;
   - quitar "No hay route handlers" donde aparezca y anotar la excepción a la regla de sesión.

   Marcar los hallazgos 1, 2 y 3 como resueltos en `security/auditoria-seguridad-2026-12-11.md`.

## Criterios de aceptación

**General**

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `forcePasswordChange` no aparece en `app/` ni en `features/`.
- [x] `resetTwoFactor` sigue empezando con `requireActionSession()` y `hasPermission("usuarios.editar")`, fuera de cualquier `try`.
- [x] `vercel build` termina sin errores y `.vercel/output/functions` contiene la función que nombra `vercel.json`.

**Alta** (con Playwright, en ensayo)

- [x] `/users/new` no tiene la casilla, muestra el texto de la contraseña temporal y la vista previa dice "Temporal · cambio obligatorio".
- [x] Un usuario creado desde `/users/new` tiene `password_temporary = true` en la base.
- [x] Su primer acceso pasa por `/login/setup` (o por el código) y luego por `/login/change-password`.
- [x] Con `password_changed_at` de hace 73 horas (puesto a mano), su contraseña da "El correo o la contraseña no son correctos.".
- [x] `createUser` llamado desde Playwright con `forcePasswordChange: false` no crea el usuario.

**Restablecer 2FA** (con Playwright, en ensayo, sobre un usuario con la 2FA activa)

- [x] "Restablecer 2FA" abre el panel sin escribir nada en la base. "Cancelar" lo cierra y vacía el campo.
- [x] Con una contraseña más corta que el mínimo, el panel muestra el error y no llama al servidor.
- [x] Con una contraseña válida, el aviso es el de éxito, la tarjeta muestra la 2FA "Pendiente" y "Temporal, aún sin cambiar.", y la lista de dispositivos queda vacía.
- [x] En la base: `two_factor_active = false`, `password_temporary = true`, `password_changed_at` reciente, sin códigos de respaldo, sesiones ni dispositivos de confianza.
- [x] La contraseña anterior da "El correo o la contraseña no son correctos.". La temporal lleva a `/login/setup` y, tras la 2FA, a `/login/change-password`.
- [x] `resetTwoFactor` llamado desde Playwright sin `temporaryPassword`, o con una más corta que el mínimo, responde `fieldErrors.temporaryPassword` y no escribe.
- [x] Con un rol con `usuarios.ver` sin `usuarios.editar`, `resetTwoFactor` responde "No tienes permiso para hacer esto." y no escribe. Sobre un usuario con permisos que el rol propio no tiene, responde el error de escalada.
- [x] En la cuenta propia, el botón sigue deshabilitado y la acción responde "No puedes restablecer tu propia 2FA.".

**Dispositivos de confianza**

- [x] En `/account` y en `/users/[id]` con `usuarios.editar`, la lista muestra "Revocar no cierra las sesiones abiertas; ciérralas en Sesiones abiertas.".
- [x] Con `readOnly`, la lista no muestra ese texto.

**Límite por IP en `/account`** (con Playwright, en ensayo)

- [x] Cada llamada a `changePassword`, `startTwoFactorChange` o `confirmTwoFactorChange` con la entrada válida suma 1 al `count` de la fila `ip:unknown`, acierte o no.
- [x] Con esa fila en `count = 30` dentro de la ventana, las tres acciones responden "Demasiados intentos desde tu conexión. Vuelve a intentarlo en N minutos.", y la tarjeta lo muestra.
- [x] En ese caso no cambian la base: la contraseña sigue igual, no hay `totp_pending_secret` nuevo y los contadores `pair:` y `code:` no suben.
- [x] Una entrada inválida (contraseña nueva más corta que el mínimo, código vacío) no suma al contador.
- [x] `revokeOwnSession`, `revokeOwnTrustedDevice` y `cancelTwoFactorChange` funcionan con la fila en `count = 30`.

**Limpieza**

- [x] Una fila de `login_rate_limit` con `updated_at` de hace 8 días desaparece tras la siguiente `changePassword` en `/account`, en un proceso que no haya limpiado en los últimos 10 minutos.
- [x] Una fila de `login_rate_limit` con `updated_at` de hace 8 días desaparece tras la siguiente `startLogin`, en un proceso que no haya limpiado en los últimos 10 minutos (la limpieza oportunista sigue funcionando).
- [x] Una petición `POST` a `/api/schedules/auth-cleanup` sin sesión, en local con `npm run start`, no redirige a `/login` y no responde `200`.
- [ ] Tras el merge, en producción, "Run Schedule" de `auth-cleanup` (o `vercel schedules invoke auth-cleanup`) termina con `200` y el registro de Vercel muestra `[auth] limpieza programada: N filas de login_rate_limit y M de trusted_device`.
- [ ] Tras el merge, `vercel schedules inspect auth-cleanup` muestra el schedule activo en producción, a las 04:00 de `America/Santiago`.

**Pantallas**

- [x] Con Playwright, `/users/new`, `/users/[id]` y `/account` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro, también con el panel de "Restablecer 2FA" abierto.

## Decisiones

- **Sí:** los hallazgos 1, 2 y 3 juntos; lo eligió el usuario. Ninguno necesita migración.
- **Sí:** quitar la casilla del alta y guardar siempre una contraseña temporal; lo eligió el usuario. Toda contraseña elegida por un administrador caduca a las 72 horas, sin excepciones.
- **No:** dejar la casilla solo cuando la política no exige 2FA. Más casos que probar, y la contraseña sigue viajando por correo o chat.
- **Sí:** "Restablecer 2FA" pide una contraseña temporal; lo eligió el usuario. Una contraseña filtrada o reutilizada deja de servir al instante, y la nueva caduca sola.
- **No:** un plazo de 72 horas desde `two_factor_reset_at`. Conservaría la contraseña del usuario, pero una contraseña filtrada serviría durante esas 72 horas, y añadiría un estado nuevo ("Restablecimiento vencido") en el login y en `/users/[id]`.
- **Sí:** el panel en la tarjeta Seguridad; lo eligió el usuario. "Restablecer 2FA" sigue siendo una acción inmediata, sin mezclarse con "Guardar cambios".
- **No:** reutilizar "Definir contraseña temporal" del formulario. Mezclaría una acción inmediata con el guardado del formulario.
- **Sí:** dejar las cuentas "Pendiente" que ya existen y revisar producción a mano; lo eligió el usuario. El seed no cambia, y la rama de ensayo sigue sirviendo para probar.
- **No:** ampliar `prisma/rotate-demo-passwords.ts` para esas cuentas. Más código en un script de un solo uso.
- **Sí:** solo el texto en la lista de dispositivos; lo eligió el usuario. Sin migración.
- **No:** guardar `id_trusted_device` en `session` y cerrar sesiones al revocar. Necesita migración, y revocar "Este navegador" cerraría la sesión actual.
- **Sí:** límite por IP en `changePassword`, `startTwoFactorChange` y `confirmTwoFactorChange`; lo eligió el usuario. Son las que comparan contraseñas o códigos y escriben filas `pair:` y `code:`, y así también disparan la limpieza.
- **Sí:** el mismo contador `ip:<prefijo>` que el login. Sin filas ni constantes nuevas, y quien prueba contraseñas desde una IP no gana cupo repartiéndolas entre el login y `/account`.
- **No:** solo disparar la limpieza desde `/account`, sin sumar al límite. Dejaría `/account` sin tope por IP.
- **No:** límite por IP en cerrar sesiones, revocar dispositivos o cancelar el cambio de teléfono. No comparan secretos, y revocar nunca da acceso.
- **Sí:** una función privada con `@vercel/schedules` y un trigger `schedule/v1beta`; lo eligió el usuario. Sin URL pública ni secreto que guardar y rotar.
- **No:** un schedule con `path` y `CRON_SECRET`. Es una URL pública y una variable más en Production. Queda como alternativa si el paso 5 demuestra que Next no admite el trigger.
- **No:** Vercel Cron Jobs. Están obsoletos y los reemplaza Schedules.
- **Sí:** `vercel.json` y no `vercel.ts`. Basta con JSON estático, sin la dependencia `@vercel/config`.
- **Sí:** una vez al día, a las 04:00 de `America/Santiago`; lo eligió el usuario. Las filas se retienen 7 días, así que una vez al día sobra.
- **Sí:** mantener la limpieza oportunista como respaldo; lo recomendaba la auditoría. Si el schedule falla o se desactiva, las tablas siguen sin crecer.
- **Sí:** registrar cuántas filas borró cada ejecución. Cubre "revisar de vez en cuando cuántas filas tienen" sin métricas ni consultas a mano.
- **Sí:** un borrado fallido hace fallar la ejecución (`500`). Queda visible en el historial de Schedules.
- **No:** reintentos con un topic de Vercel Queues. La ejecución del día siguiente hace lo mismo, y la limpieza oportunista sigue corriendo.
- **Sí:** el proxy deja pasar `/api/schedules/`. El scheduler no tiene sesión, y la ruta solo borra filas que ya sobran.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Vercel no admite el trigger `schedule/v1beta` en un route handler de Next, o la ruta de la función es otra. | El paso 5 lo comprueba con `vercel build` antes del merge. Si no funciona, se para y se decide entre corregir `vercel.json` o pasar a `path` con `CRON_SECRET`. |
| El schedule solo existe en producción y Preview no tiene variables: no se puede probar entero antes del merge. | La lógica es la de la limpieza oportunista, que ya se prueba en ensayo. Tras el merge, "Run Schedule" y el registro lo confirman. |
| La ruta fuera alcanzable desde internet. | `handleSchedule` responde `400` a lo que no es una ejecución. En el peor caso solo borra filas vencidas o sin cambios en 7 días, sin devolver datos. |
| Un administrador restablece la 2FA y el usuario no recibe la contraseña temporal a tiempo. | Caduca a las 72 horas. "Definir contraseña temporal" da otras 72, como hoy. |
| Siguen existiendo cuentas "Pendiente" con una contraseña no temporal. | Fuera de alcance por decisión del usuario. Se revisa producción a mano y, si hace falta, se les define una contraseña temporal. |
| Varias personas detrás de la misma IP (una oficina) comparten las 30 peticiones del login y de `/account`. | Igual que hoy con el login. Las tres acciones de `/account` son raras, y la ventana dura 15 minutos. |
| Sin `x-real-ip` (en local), `/account` comparte `ip:unknown` con el login y las pruebas agotan antes el cupo. | Borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo, como ya se hace. |
| Un formulario de alta abierto antes del despliegue envía `forcePasswordChange`. | `z.strictObject` lo rechaza como `invalid`. Al recargar `/users/new`, el formulario nuevo ya no lo envía. |
| `vercel dev` o `vercel build` en local cargan `.env`, que apunta a la base principal. | El paso 5 solo usa `vercel build`, que no se conecta a la base. Las pruebas con la base se hacen con `.env.ensayo`. |

## Qué **no** está en este spec

- Las cuentas "Pendiente" existentes con una contraseña no temporal, y cambios en el seed.
- Ligar sesiones y dispositivos, o cerrar sesiones al revocar.
- Un plazo para la 2FA "Pendiente" basado en `two_factor_reset_at`.
- El límite por IP en las acciones de `/account` que no comparan secretos, o un contador propio para `/account`.
- Reintentos de la limpieza con Vercel Queues, métricas o alertas.
- Los hallazgos 4 y 5, aceptados.
- Migraciones.

Cada uno de estos puntos, si se aborda, va en su propio spec.
