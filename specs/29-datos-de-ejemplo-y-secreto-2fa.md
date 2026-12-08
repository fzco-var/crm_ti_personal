# SPEC 29 — Datos de ejemplo y secreto 2FA pendiente

> **Estado:** Implementado
> **Depende de:** SPEC 21, SPEC 22, SPEC 26, SPEC 27
> **Fecha:** 2026-12-07
> **Objetivo:** Que la contraseña de ejemplo no dé acceso a ninguna base que no sea de pruebas, y que el secreto TOTP sin confirmar de `/login/setup` solo sirva al inicio de sesión que lo generó.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-07 (`security/auditoria-seguridad-2026-12-07.md`) encontró dos problemas nuevos:

- **Hallazgo 1 (alta, al desplegar):** el seed crea 6 usuarios con la contraseña `crm-demo-2026`, entre ellos Martín Vidal (`martin.vidal@example.com`) con el rol Administrador y la 2FA "Pendiente". La pantalla de login muestra esa contraseña (`DEMO_HINT`) y el repositorio en GitHub es público, así que los correos de `data/users.ts` también se conocen. En cualquier base sembrada que se despliegue, cualquiera entra como administrador y configura la 2FA en su teléfono. Además, `npx prisma db seed` se ejecuta contra cualquier base (también la principal, la de `.env`) y reescribe la contraseña de ejemplo aunque se haya cambiado.
- **Hallazgo 2 (media):** con la 2FA "Pendiente", `submitPassword` reutiliza el secreto TOTP sin confirmar que haya en `users.totp_secret`, sin caducidad. Quien conozca la contraseña puede copiar el QR de `/login/setup`, salir sin confirmar y esperar: cuando la víctima entra, ve el mismo QR, lo escanea y lo activa, y el atacante ya tiene un generador válido de sus códigos.

## Alcance

**Incluye:**

- `DEMO_HINT` solo se pinta en desarrollo (`NODE_ENV === "development"`).
- `prisma/seed.ts` se niega a ejecutarse sin `ALLOW_DEMO_SEED=1`, que solo se define en `.env.ensayo`.
- Script de un solo uso `prisma/rotate-demo-passwords.ts`: en la base de `DIRECT_URL`, da una contraseña temporal aleatoria a cada usuario que aún use la de ejemplo, cierra sus sesiones y anula sus dispositivos de confianza. Por defecto solo lista; escribe con `--apply`.
- Secreto TOTP pendiente atado al login: cada `submitPassword` que lleva a `"setup"` genera un secreto nuevo, y `crm_login` guarda su hash. `/login/setup` y `confirmTwoFactorSetup` solo aceptan el secreto de esa misma cookie. "Ahora no" borra el secreto sin confirmar.
- Actualizar `CLAUDE.md` y el estado de los hallazgos en el informe de la auditoría.

**Fuera de alcance:**

- Ejecutar el script de rotación en la base principal: lo hace el usuario tras el merge (ver el Plan).
- Los hallazgos 3 a 10 de la auditoría (bloqueo sostenido, política de seguridad, dispositivos de confianza, CSP, cookies firmadas, `login_rate_limit`, comentarios obsoletos y dependencias).
- `totp_pending_secret` de "Cambiar de teléfono" (`/account`): para ver ese QR hace falta la sesión y el código actual, así que quien lo vea ya controla la cuenta.
- Cambiar los datos de ejemplo (`data/`), la contraseña de ejemplo o lo que siembra el seed en la rama de ensayo.
- Crear el primer administrador de una base vacía de producción.
- Despliegue en producción.

## Modelo de datos

Sin migración.

### `PendingLogin` (`features/auth/types/auth.ts`)

```ts
export interface PendingLogin {
  userId: string | null;
  email: string;
  step: "password" | "code" | "setup" | "change";
  next: string;
  expiresAt: string;
  // Solo con step "setup": SHA-256 en hexadecimal del totp_secret cifrado
  // que generó este login. Ata el QR de /login/setup a esta cookie.
  setupSecretHash?: string;
}
```

- `parsePendingLogin` exige `setupSecretHash` (64 caracteres hexadecimales) con `step: "setup"` y lo ignora con los demás pasos. Un `crm_login` con `step: "setup"` sin él (anterior a este spec) cuenta como ausente: el usuario vuelve a `/login`.
- `writePendingLogin` lo escribe solo si el paso es `"setup"`.

### Funciones nuevas (`features/auth/session.ts`)

```ts
/** SHA-256 hex del secreto cifrado: lo que guarda crm_login.setupSecretHash. */
export function hashSetupSecret(storedSecret: string): string;

/** true si el secreto guardado es el de este crm_login (timingSafeEqual). */
export function isPendingSetupSecret(
  pending: PendingLogin,
  storedSecret: string | null,
): boolean;
```

`hashSetupSecret` reutiliza `hashToken` (SHA-256). El secreto cifrado lleva un IV aleatorio, así que cada secreto generado da un hash distinto.

### Seed y script

- `prisma/seed.ts` lee `process.env.ALLOW_DEMO_SEED`. La variable solo va en `.env.ensayo` (local, en `.gitignore`); nunca en `.env` ni en `.env.principal`.
- `prisma/rotate-demo-passwords.ts` (nuevo) crea su propio `PrismaClient` sobre `DIRECT_URL`, como el seed, e importa `DEMO_PASSWORD` de `features/auth/constants.ts` y `hashPassword`/`verifyPassword` de `lib/password.ts`.

## Comportamiento

### Aviso de la contraseña de ejemplo (hallazgo 1)

- `LoginFrame` (`features/auth/components/login-frame.tsx`) pinta `<p>{DEMO_HINT}</p>` solo si `process.env.NODE_ENV === "development"`. Con `npm run build` + `npm run start`, en un preview o en producción, no aparece (ni el `<p>` vacío).
- `DEMO_HINT` y `DEMO_PASSWORD` no cambian.

### Seed con permiso explícito (hallazgo 1)

- Al empezar, antes de crear el `PrismaClient`, si `process.env.ALLOW_DEMO_SEED !== "1"`, el seed escribe en `stderr` "[seed] Falta ALLOW_DEMO_SEED=1. El seed solo se ejecuta en bases de prueba (.env.ensayo)." y termina con código 1, sin conectarse a la base.
- Con `ALLOW_DEMO_SEED=1` hace lo mismo que hoy, también reescribir la contraseña de ejemplo de los 6 usuarios.
- Al ejecutarlo se carga `.env.ensayo` en el proceso, como hasta ahora. Como dotenv no pisa variables ya definidas, `.env` no puede activarlo si no la tiene.

### Rotación de las contraseñas de ejemplo (hallazgo 1)

`npx tsx prisma/rotate-demo-passwords.ts [--apply]`:

1. Escribe "Base: <host>", solo el host de `DIRECT_URL` (sin usuario, contraseña ni nombre de la base). Sin `DIRECT_URL`, termina con código 1.
2. Lee `id_user`, `email` y `password` de todos los usuarios y compara cada hash con `verifyPassword(DEMO_PASSWORD, password)`, de uno en uno.
3. Escribe "N usuarios usan la contraseña de ejemplo:" y sus correos, o "Ningún usuario usa la contraseña de ejemplo." y termina.
4. Sin `--apply`, escribe "Ejecuta con --apply para cambiarlas." y termina sin escribir nada.
5. Con `--apply`, por cada usuario:
   - Genera una contraseña temporal `randomBytes(12).toString("base64url")` (16 caracteres, por encima del máximo de 15 que admite la política).
   - En una transacción: `updateMany` condicionado a `id_user` y al hash leído (si cambió entretanto, no lo toca y lo informa), que escribe el hash nuevo, `password_temporary = true`, `password_changed_at = now()` y `trust_reset_at = now()`; y `deleteMany` de sus filas de `session`.
   - Escribe "<correo>  <contraseña temporal>".
6. Al terminar, escribe "Guarda estas contraseñas en un lugar seguro: no se vuelven a mostrar." y cierra la conexión.

- No toca la 2FA, el rol, `active`, `failed_login_count` ni otros usuarios.
- No escribe nada más que el terminal: ni archivos ni registros con las contraseñas.
- Si un paso falla, escribe `[rotate] falló: <detalle>` (código de Prisma o nombre del error, sin valores ni URL) y termina con código 1.
- En el siguiente login, cada usuario rotado pasa por la 2FA (o su configuración) y por `/login/change-password` (SPEC 27).

### Secreto TOTP pendiente atado al login (hallazgo 2)

**`submitPassword`, con el paso `"setup"`:**

- Genera **siempre** un secreto nuevo, lo cifra y lo escribe con `updateMany` condicionado a `id_user` y `two_factor_active = false`, reemplazando el sin confirmar que hubiera. Si no actualizó ninguna fila (la 2FA se activó entretanto), responde `LOGIN_EXPIRED`.
- Escribe `crm_login` con `step: "setup"` y `setupSecretHash = hashSetupSecret(<cifrado escrito>)`.
- El resto no cambia (`undoUserReservation`, `missingTotpKey`, respuesta `{ ok: true, step: "setup" }`).

**`/login/setup` (`app/login/setup/page.tsx`):** tras `getPendingTotpSecret(user.id)`, si `!isPendingSetupSecret(pending, storedSecret)`, `redirect("/login")`, como cuando no hay secreto. Recargar dentro de los 10 minutos de `crm_login` sigue mostrando el mismo QR; un login nuevo, en cualquier navegador, genera otro y deja sin valor el `crm_login` anterior.

**`confirmTwoFactorSetup`:** tras leer al usuario y antes de reservar el intento, si `!isPendingSetupSecret(pending, user.totp_secret)`, responde `LOGIN_EXPIRED` sin contar fallo. La transacción sigue condicionada a `totp_secret: storedSecret`.

**`skipTwoFactorSetup` ("Ahora no"):** con la política sin "Exigir 2FA" y la cuenta no bloqueada, antes de `resetFailures` pone `totp_secret = NULL` con `updateMany` condicionado a `id_user`, `two_factor_active = false` y `totp_secret` igual al del `crm_login` (si no coincide, `LOGIN_EXPIRED`). Así ningún secreto sin confirmar sobrevive a su login.

**`proxy.ts`:** no cambia; usa `parsePendingLogin`, que ya rechaza un `crm_login` en `"setup"` sin `setupSecretHash`.

**Escenario de la auditoría tras el cambio:** el atacante copia el QR S1 y sale. Cuando la víctima entra, `submitPassword` genera S2 y la víctima escanea S2. S1 no vale para nada. Si el atacante vuelve a entrar mientras la víctima está en `/login/setup`, genera S3 y la confirmación de la víctima responde "Tu inicio de sesión caducó. Empieza de nuevo."; al empezar de nuevo, genera S4, que el atacante no ha visto.

### Arquitectura

- `features/auth/session.ts` exporta `hashSetupSecret` e `isPendingSetupSecret`; no hay archivos nuevos en `features/`.
- `prisma/rotate-demo-passwords.ts` es, con `prisma/seed.ts`, el único archivo fuera de `lib/db.ts` y `proxy.ts` que importa `@prisma/client`. Solo importa de `features/auth/constants.ts` y `lib/password.ts`.
- `lib/password.ts` sigue importando solo de `node:crypto`.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions, `cookies()` y variables de entorno (`NODE_ENV` en componentes de cliente).
Las pruebas se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Si las pruebas agotan el límite por IP, borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo.

1. **Aviso.** `DEMO_HINT` solo con `NODE_ENV === "development"` en `LoginFrame`.
2. **Guardia del seed.** Comprobación de `ALLOW_DEMO_SEED` al inicio de `prisma/seed.ts`. Añadir `ALLOW_DEMO_SEED=1` a `.env.ensayo` (archivo local) y comprobar que sin ella el seed termina con código 1 sin conectarse.
3. **Script de rotación.** `prisma/rotate-demo-passwords.ts` con modo lista y `--apply`. Probarlo en la rama de ensayo y volver a sembrar después para restablecer las cuentas de ejemplo.
4. **`setupSecretHash`.** Tipo, `parsePendingLogin`, `writePendingLogin`, `hashSetupSecret` e `isPendingSetupSecret`.
5. **Secreto por login.** `submitPassword` genera siempre el secreto; `/login/setup`, `confirmTwoFactorSetup` y `skipTwoFactorSetup` comprueban `setupSecretHash`.
6. **Actualizar `CLAUDE.md`.** `DEMO_HINT` solo en desarrollo, `ALLOW_DEMO_SEED` (solo en `.env.ensayo`) y el seed que se niega sin ella, el script de rotación y cómo se usa, `setupSecretHash` en `crm_login`, el secreto nuevo en cada login (sustituye "con uno sin confirmar, lo reutiliza: recargar o volver más tarde muestra el mismo QR") y "Ahora no" que borra el secreto. Marcar los hallazgos 1 y 2 como resueltos en `security/auditoria-seguridad-2026-12-07.md`.
7. **Tras el merge (lo hace el usuario):** con las variables de `.env` (la principal), ejecutar `npx tsx prisma/rotate-demo-passwords.ts`, revisar la lista y, si es correcta, repetir con `--apply` y guardar las contraseñas temporales.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] Con `npm run dev`, el login muestra "Datos de ejemplo: contraseña crm-demo-2026".
- [x] Con `npm run build` y `npm run start`, el login no muestra ese texto y el HTML no contiene `crm-demo-2026`.
- [x] `npx prisma db seed` sin `ALLOW_DEMO_SEED=1` termina con código 1, escribe el aviso y no cambia ninguna fila.
- [x] `npx prisma db seed` con las variables de `.env.ensayo` (incluida `ALLOW_DEMO_SEED=1`) termina sin errores y las 5 cuentas activas entran con `crm-demo-2026`.
- [x] En la rama de ensayo, `rotate-demo-passwords.ts` sin `--apply` lista las cuentas con la contraseña de ejemplo y no cambia ninguna fila.
- [x] Con `--apply`, cada cuenta listada tiene `password_temporary = true`, `trust_reset_at` y `password_changed_at` con la hora del cambio y ninguna fila en `session`; `crm-demo-2026` responde "El correo o la contraseña no son correctos." y la contraseña impresa lleva, tras la 2FA, a `/login/change-password`.
- [x] Una cuenta cuya contraseña no es la de ejemplo no aparece en la lista ni cambia con `--apply`.
- [x] Repetir `--apply` justo después responde "Ningún usuario usa la contraseña de ejemplo.".
- [x] La salida del script muestra el host de la base pero no su usuario, contraseña ni nombre.
- [x] Un usuario con la 2FA "Pendiente" que pasa la contraseña dos veces (en dos navegadores) ve dos QR distintos, y `users.totp_secret` cambia en cada vez.
- [x] Recargar `/login/setup` en el mismo navegador muestra el mismo QR.
- [x] Tras un segundo login en otro navegador, recargar `/login/setup` en el primero lleva a `/login`, y enviar ahí un código válido del primer QR responde "Tu inicio de sesión caducó. Empieza de nuevo." sin cambiar `failed_login_count`.
- [x] Un código del QR vigente activa la 2FA y muestra los 10 códigos de respaldo, como antes.
- [x] Con "Exigir 2FA" desactivada, "Ahora no" deja `users.totp_secret` en `NULL` y crea la sesión; el siguiente login muestra un QR nuevo.
- [x] Un `crm_login` con `step: "setup"` sin `setupSecretHash` lleva desde `/login/setup` a `/login`.
- [x] Los usuarios con la 2FA activa entran como antes, sin pasar por `/login/setup`.
- [x] Con Playwright, `/login` y `/login/setup` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** `DEMO_HINT` solo en desarrollo; lo eligió el usuario. Un preview de Vercel o un `npm run start` no la muestran.
- **No:** quitar `DEMO_HINT`. En desarrollo sigue siendo útil para probar.
- **No:** activarlo con una variable de entorno. Un despliegue de demostración no está previsto, y una variable olvidada lo volvería a mostrar.
- **Sí:** el seed exige `ALLOW_DEMO_SEED=1`; lo eligió el usuario. No escribe hosts en el código de un repositorio público y falla en el lado seguro: sin la variable, no siembra.
- **No:** comprobar el host de `DIRECT_URL`. Exige mantener una lista de hosts y un error en ella deja pasar la base equivocada.
- **Sí:** el seed sigue reescribiendo la contraseña de ejemplo en ensayo. Las pruebas dependen de que las 5 cuentas activas entren con ella, y la guardia impide que llegue a la principal.
- **Sí:** script de rotación para las cuentas que ya existen; lo eligió el usuario. La principal probablemente ya tiene los usuarios de ejemplo, y la guardia del seed no los arregla.
- **Sí:** el script lista por defecto y solo escribe con `--apply`. Se ejecuta contra la principal: primero se ve qué va a cambiar.
- **Sí:** la contraseña nueva es temporal y se imprime en el terminal. Obliga a cambiarla en el siguiente login (SPEC 27) y no queda escrita en ningún archivo.
- **Sí:** el script detecta la contraseña de ejemplo comparando con `verifyPassword`, no por correo o UUID. Cubre también cuentas creadas a mano con esa contraseña y deja en paz las que ya la cambiaron.
- **No:** rechazar `crm-demo-2026` en el login fuera de desarrollo. El script la elimina de la base y la guardia impide que vuelva.
- **No:** restablecer la 2FA en el script. No hay despliegue, así que nadie ha podido configurar una 2FA ajena con la contraseña de ejemplo.
- **Sí:** un secreto nuevo en cada login que lleva a `/login/setup`, atado a `crm_login` con su hash. Un QR copiado deja de valer en cuanto otro login lo reemplaza, y la víctima siempre escanea uno que el atacante no vio.
- **No:** dar caducidad al secreto reutilizado (por ejemplo, 10 minutos). Reduce la ventana, pero un atacante que vuelva justo antes que la víctima seguiría viendo el mismo QR.
- **No:** guardar el secreto pendiente en la cookie. `crm_login` está firmada, no cifrada.
- **Sí:** guardar el hash del secreto cifrado y no el secreto. La cookie no revela nada útil y el hash cambia con cada secreto gracias al IV aleatorio.
- **Sí:** "Ahora no" borra el secreto sin confirmar. Ningún secreto sobrevive a su login, aunque el siguiente login ya lo reemplace.
- **No:** el mismo cambio para `totp_pending_secret` de `/account`. Verlo exige la sesión y el código actual.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Quien escaneó un QR sin confirmar y vuelve a entrar más tarde encuentra otro: su app de autenticación queda con una entrada que no sirve. | Se acepta. Pasa solo si abandona la configuración a medias; el texto de `/login/setup` ya pide escanear el QR que ve. |
| Dos logins del mismo usuario a la vez (dos pestañas o dos navegadores) se invalidan entre sí en `/login/setup`. | Se acepta: el que llega tarde ve "Tu inicio de sesión caducó. Empieza de nuevo.", y el último login siempre funciona. |
| Al desplegar este cambio, los `crm_login` en `"setup"` abiertos dejan de valer. | Duran 10 minutos y el usuario vuelve a `/login`. |
| Alguien añade `ALLOW_DEMO_SEED=1` a `.env` o a `.env.principal` y siembra la principal. | `CLAUDE.md` dice que solo va en `.env.ensayo`. El script de rotación detecta y corrige la contraseña de ejemplo si vuelve a aparecer. |
| El script de rotación se ejecuta contra la base equivocada. | Muestra el host primero y solo escribe con `--apply`. En la rama de ensayo, volver a sembrar lo deshace. |
| Las contraseñas temporales quedan en el historial del terminal. | Se imprimen solo una vez y son temporales: se cambian en el siguiente login. |
| Probar contra la base principal cambia contraseñas y secretos reales. | Usar `.env.ensayo`, comprobando su host. La rotación de la principal la ejecuta el usuario tras el merge. |

## Qué **no** está en este spec

- Los hallazgos 3 a 10 de `security/auditoria-seguridad-2026-12-07.md`.
- `totp_pending_secret` de "Cambiar de teléfono".
- Crear el primer administrador de una base vacía de producción.
- Cambiar los datos o la contraseña de ejemplo.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
