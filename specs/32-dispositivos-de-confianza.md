# SPEC 32 — Dispositivos de confianza en la base, con lista y revocación

> **Estado:** Implementado
> **Depende de:** SPEC 22, SPEC 23, SPEC 24, SPEC 25, SPEC 27, SPEC 30
> **Fecha:** 2026-12-11
> **Objetivo:** Cerrar el hallazgo 5 de la auditoría del 2026-12-08: cada dispositivo de confianza será una fila de la base, que el usuario verá y revocará uno a uno en `/account` y un administrador en `/users/[id]`.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-08 (`security/auditoria-seguridad-2026-12-08.md`) deja abierto un solo hallazgo que no está aceptado:

- **Hallazgo 5 (baja), abierto desde el 2026-12-07:** "Recordar este dispositivo" escribe en `crm_trusted` un mapa firmado `userId → vencimiento`. La base no sabe qué navegadores tienen confianza vigente. Nadie puede ver la lista ni revocar uno solo. Solo se anulan todos a la vez, con `users.trust_reset_at` (cambio de contraseña) o `users.two_factor_reset_at` (restablecer 2FA o cambiar de teléfono). Si un usuario pierde un portátil, la única salida es cambiar la contraseña.

Con una tabla, revocar es borrar una fila: una cookie sin su fila deja de valer sola. Por eso `trust_reset_at` sobra y se elimina en la misma migración. `two_factor_reset_at` se queda como registro, pero deja de decidir la confianza.

Los hallazgos 6 (CSP con `'unsafe-inline'`) y 7 (`effect`) están aceptados.

## Alcance

**Incluye:**

- Una tabla `trusted_device`: un token aleatorio por dispositivo (solo su SHA-256 en la base), el usuario, la IP y el navegador desde los que se concedió, la fecha de concesión, el último uso y el vencimiento (30 días fijos).
- Un nuevo formato de `crm_trusted`: mapa firmado `userId → token`. Sin transición: una cookie con el formato anterior cuenta como ausente.
- El login decide el paso `"session"` buscando la fila del token, y anota su último uso.
- Anular la confianza borrando filas: cambiar la contraseña (`/account` y contraseña temporal definida por un administrador), restablecer la 2FA, cambiar de teléfono, desactivar y eliminar un usuario, y `prisma/rotate-demo-passwords.ts --apply`.
- Eliminar `users.trust_reset_at` (migración `19_trusted_devices`).
- Una lista "Dispositivos de confianza" con "Revocar" (uno) y "Revocar todos", bajo las sesiones: en `/account` (los propios, sin pedir código) y en `/users/[id]` (con `usuarios.editar` y la regla contra la escalada).
- Borrar las filas vencidas al conceder una nueva y en la limpieza de `login_rate_limit`.
- Actualizar `CLAUDE.md` y marcar el hallazgo 5 como resuelto en el informe de la auditoría.

**Fuera de alcance (para specs futuros):**

- El aviso en `/users/[id]` tras muchos códigos 2FA erróneos (la sugerencia opcional del hallazgo 1).
- La limpieza programada de `login_rate_limit` con Vercel Schedules: va con el spec de despliegue.
- Un tope de dispositivos por usuario.
- Renovar el vencimiento con cada uso.
- Cerrar las sesiones abiertas desde un dispositivo al revocarlo.
- Cambiar los 30 días de `TRUST_DEVICE_DAYS` o hacerlos configurables.
- Los hallazgos 6 y 7, aceptados.
- Despliegue en producción.

## Modelo de datos

### Tabla `trusted_device` (nueva)

```prisma
// Un dispositivo de confianza por fila: entra sin código 2FA hasta expires_at.
model trusted_device {
  id_trusted_device String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  id_user           String    @db.Uuid
  token_hash        String    @unique @db.Char(64) // SHA-256 en hexadecimal del token de crm_trusted
  ip                String?   @db.VarChar(45) // IP completa al concederla; NULL si no se conoce
  user_agent        String?   @db.VarChar(255) // cortado a 255
  created_at        DateTime  @default(now()) @db.Timestamp(6) // cuándo se concedió
  last_used_at      DateTime? @db.Timestamp(6) // último login sin código; NULL si no se usó
  expires_at        DateTime  @db.Timestamp(6) // created_at + 30 días, fijo
  users             users     @relation(fields: [id_user], references: [id_user], onDelete: NoAction, onUpdate: NoAction)

  @@index([id_user])
}
```

- `users` gana la relación `trusted_device trusted_device[]` y pierde `trust_reset_at`.
- Relación `NoAction`, como `session`: `deleteUser` borra antes las filas.
- La tabla nunca guarda el token, solo su hash.

### Migración `19_trusted_devices`

- `CREATE TABLE trusted_device`, con el índice único de `token_hash`, el índice de `id_user` y la clave foránea a `users`.
- `ALTER TABLE users DROP COLUMN trust_reset_at`.
- Sin `UPDATE` de datos. Las confianzas actuales viven en cookies y dejan de valer con el formato nuevo.
- Se aplica en la rama de ensayo y, tras el merge, en la principal con `migrate deploy`.

### Cookie `crm_trusted`

```ts
// features/auth/types/auth.ts — sustituye a TrustedDevices (userId → vencimiento ISO)
// userId → token (32 bytes aleatorios en base64url, 43 caracteres).
export type TrustedTokens = Record<string, string>;
```

- Sigue firmada con `authHmac("trusted", …)` y con las mismas opciones (`httpOnly`, `sameSite: "lax"`, `secure` en producción).
- `expires` de la cookie: 30 días desde la última concesión, como hoy.
- Al leerla se descartan las entradas cuyo valor no tenga el formato de token (`/^[A-Za-z0-9_-]{43}$/`). Una cookie con el formato anterior (fechas ISO) queda vacía.
- Admite varias cuentas en el mismo navegador, como hoy.

### Funciones de `features/auth/session.ts`

```ts
/** Crea la fila del dispositivo y escribe su token en crm_trusted. Nunca lanza. */
export async function trustDevice(userId: string): Promise<void>;

/** El id_trusted_device vigente del token de crm_trusted para ese usuario, o null. */
export async function findTrustedDevice(userId: string, now: Date): Promise<string | null>;

/** Escribe last_used_at. Nunca lanza. */
export async function markTrustedDeviceUsed(deviceId: string, now: Date): Promise<void>;

/** El SHA-256 del token de crm_trusted para ese usuario, o null: para marcar "Este navegador". */
export async function getTrustedTokenHash(userId: string): Promise<string | null>;

/** Borra todos los dispositivos de confianza del usuario, dentro de la transacción de quien llama. */
export async function deleteUserTrustedDevices(tx: Prisma.TransactionClient, userId: string): Promise<void>;
```

- `readTrustedDevices` y `parseTrustedDevices` pasan a devolver `TrustedTokens`.
- El hash es `hashToken` (SHA-256 en hexadecimal), el mismo que el de `crm_session`.

### Funciones que cambian en `features/auth/utils.ts`

```ts
// Antes: getNextLoginStep(user, devices, now), con twoFactorResetAt y trustResetAt.
export function getNextLoginStep(
  user: { twoFactorActive: boolean },
  trusted: boolean,
): NextLoginStep; // "setup" sin 2FA activa; si no, "session" con trusted y "code" sin él
```

`isTrustedDevice` y `hasValidTrust` desaparecen: la vigencia la decide la consulta de `findTrustedDevice`.

### Tipos de `features/users/types/user.ts`

```ts
// Un dispositivo de confianza vigente, para /users/[id] y /account.
export interface TrustedDevice {
  id: string; // id_trusted_device
  device: string; // getDeviceLabel(user_agent): "Chrome en Windows", "Dispositivo desconocido"
  ip: string; // "" si no se conoce
  createdAt: string; // ISO 8601
  expiresAt: string; // ISO 8601
  lastUsedAt: string | null; // null si no se usó
  isCurrent: boolean; // su token es el de crm_trusted de este navegador
}

// Resultado de las acciones de revocar: la lista nueva, para pintarla sin recargar.
export type TrustedDevicesResult =
  | { ok: true; trustedDevices: TrustedDevice[] }
  | { ok: false; formError: string };
```

`features/account/types/account.ts` reutiliza `TrustedDevicesResult`. Los resultados de `changePassword` y `confirmTwoFactorChange` ganan `trustedDevices: TrustedDevice[]`, que tras escribir es `[]`.

### Consulta `listTrustedDevices` (`features/users/queries.ts`)

```ts
/** Los dispositivos vigentes (expires_at > now) del usuario, del más reciente al más antiguo, sin token_hash. */
export async function listTrustedDevices(userId: string): Promise<TrustedDevice[]>;
```

Empieza con `await requireSession()`, como las demás consultas. Calcula `isCurrent` comparando `token_hash` con `getTrustedTokenHash(userId)`.

### Utilidades de `features/users/utils.ts`

```ts
/** "Sin usar todavía", "Usado hace un momento", "Usado hace N min", "Usado hace N h" o "Usado hace N días". */
export function formatTrustedDeviceUse(lastUsedAt: string | null, now: number): string;

/** "Desde el 03 dic 2026 · vence el 02 ene 2027", con formatDate de features/tickets/utils. */
export function formatTrustedDevicePeriod(createdAt: string, expiresAt: string): string;

/** "Revocamos 1 dispositivo." o "Revocamos N dispositivos." */
export function getRevokedDevicesText(count: number): string;
```

## Comportamiento

### Conceder la confianza (`submitCode` con "Recordar este dispositivo")

`trustDevice(userId)`, tras aceptar el código, como hoy:

1. Genera un token de 32 bytes con `randomBytes`.
2. Si `crm_trusted` ya tenía un token para ese usuario, borra su fila (`token_hash` e `id_user`). El mismo navegador no acumula filas.
3. Borra las filas vencidas del usuario (`expires_at <= now`).
4. Crea la fila con `token_hash`, `ip` de `getRequestIp()` (completa, solo informativa, como `session.ip`), `user_agent` cortado a 255 y `expires_at = now + TRUST_DEVICE_DAYS`.
5. Escribe `crm_trusted` con el token nuevo para ese usuario y conserva los de las otras cuentas.

Si la base falla, registra `[auth] trustDevice falló: <código de Prisma o nombre del error>`, no escribe la cookie y el login sigue: el código ya se aceptó y el próximo login volverá a pedirlo.

### Usar la confianza (`submitPassword`)

1. Como hoy, reserva el intento (`"password"`), compara la contraseña y comprueba cuenta activa y caducidad.
2. Con la 2FA activa, `findTrustedDevice(user.id_user, now)` busca la fila con el hash del token de ese usuario, `id_user` igual y `expires_at > now`.
3. `getNextLoginStep({ twoFactorActive }, deviceId !== null)` da `"setup"`, `"session"` o `"code"`.
4. Con `"session"`, `markTrustedDeviceUsed(deviceId, now)` escribe `last_used_at`. Si falla, registra `[auth] markTrustedDeviceUsed falló: <detalle>` y el login sigue.

- `getLoginUser` (y el `select` de `submitPassword`) dejan de leer `two_factor_reset_at` y `trust_reset_at`.
- El vencimiento es fijo: usarla no lo alarga.
- Revocar no toca la cookie del navegador. Su entrada queda sin fila y no vale. Si vuelve a marcar "Recordar este dispositivo", `trustDevice` la sustituye.

### Anular la confianza

Todas borran las filas con `deleteUserTrustedDevices(tx, userId)` dentro de su transacción actual:

| Acción | Antes | Ahora |
|---|---|---|
| `changePassword` (`/account`) | `trust_reset_at` | Borra todas las filas, también la del navegador actual. Devuelve `trustedDevices: []`. |
| `updateUser` con `temporaryPassword` (`updateWithTemporaryPassword`) | `trust_reset_at` | Borra todas las filas del usuario. |
| `resetTwoFactor` | `two_factor_reset_at` | Borra las filas. Sigue escribiendo `two_factor_reset_at`, solo como registro. |
| `confirmTwoFactorChange` (`/account`) | `two_factor_reset_at` | Borra todas las filas. Sigue escribiendo `two_factor_reset_at`. Devuelve `trustedDevices: []`. |
| `setUserActive(false)` | (nada) | Borra las filas, como sus sesiones. |
| `deleteUser` | (nada) | Borra las filas antes de borrar al usuario (clave foránea). |
| `prisma/rotate-demo-passwords.ts --apply` | `trust_reset_at` | Borra las filas en su transacción condicionada al hash leído. |

- `changeTemporaryPassword` sigue sin anular nada: la confianza concedida en ese mismo login es legítima.
- `createUser` y `cancelTwoFactorChange` no tocan la tabla.
- El seed no toca la tabla: volver a sembrar conserva los dispositivos, como conserva la 2FA.

### Limpieza de filas vencidas

- `trustDevice` borra las vencidas del usuario (paso 3).
- `cleanupRateLimits` (`features/auth/verification.ts`), en la misma pasada y con el mismo intervalo, borra también las filas de `trusted_device` con `expires_at <= now`. Si falla, registra `[auth] limpieza de trusted_device falló: <detalle>` y la acción sigue.
- `listTrustedDevices` filtra por `expires_at > now`: una fila vencida que aún no se borró no aparece.

### Revocar en `/account` (`features/account/actions.ts`)

```ts
export async function revokeOwnTrustedDevice(deviceId: string): Promise<TrustedDevicesResult>;
export async function revokeOwnTrustedDevices(): Promise<TrustedDevicesResult>;
```

- Empiezan con `await requireActionSession()`, fuera de cualquier `try`, y actúan siempre sobre `session.userId`.
- `revokeOwnTrustedDevice` valida el id como UUID y borra con `id_trusted_device` **e** `id_user = session.userId`: el id de otro usuario no borra nada. Un id que ya no existe no es un error: devuelve la lista actual.
- `revokeOwnTrustedDevices` borra todas, también la del navegador actual.
- No piden código ni contraseña, como `revokeOwnSession`. Revocar nunca da acceso: como mucho hace que el próximo login pida el código.
- Registran `[account] <acción> falló: <detalle>` y responden "No pudimos guardar los cambios. Inténtalo de nuevo." si la base falla.

### Revocar en `/users/[id]` (`features/users/actions.ts`)

```ts
export async function revokeUserTrustedDevice(userId: string, deviceId: string): Promise<TrustedDevicesResult>;
export async function revokeUserTrustedDevices(userId: string): Promise<TrustedDevicesResult>;
```

- Siguen el patrón de `revokeUserSession` y `revokeUserSessions`: `requireActionSession()` y `hasPermission("usuarios.editar")` fuera de cualquier `try` (sin él, `FORBIDDEN_ERROR`), `getSessionPermissions()`, ids validados con `userIdSchema` y `checkTargetUser` (regla contra la escalada).
- Borran con `id_trusted_device` **e** `id_user`, igual que `revokeUserSession`.
- En la cuenta propia también se puede revocar el navegador actual: no cierra la sesión.
- Tras borrar, `revalidatePath("/users", "layout")` y la lista nueva con `listTrustedDevices`. Registran `[users] <acción> falló: Prisma <código>`.

### Interfaz

**`TrustedDeviceList`** (`features/users/components/trusted-device-list.tsx`, nuevo), como `SessionList`:

- Cabecera: "Dispositivos de confianza" y el total en `font-mono`.
- Debajo, en `text-compact text-ink-muted`: "Entran sin pedir el código 2FA hasta su vencimiento.".
- Sin filas: "No hay dispositivos de confianza.".
- Cada fila:
  - el dispositivo (`device`) y, si `isCurrent`, la insignia "Este navegador" (`crm-badge`, verde, como "Esta sesión");
  - la IP en `font-mono` ("IP desconocida" si `ip` es `""`);
  - `formatTrustedDevicePeriod(createdAt, expiresAt)`;
  - con `useNow`, `formatTrustedDeviceUse(lastUsedAt, now)`;
  - el botón "Revocar" (`crm-btn crm-btn-sm crm-btn-secondary`, `aria-label="Revocar la confianza en <dispositivo>"`), también en la fila "Este navegador".
- Al final, "Revocar todos", deshabilitado sin filas.
- Props: `devices`, `disabled`, `readOnly` (sin botones), `onRevokeDevice(id)` y `onRevokeAllDevices()`.

**`/account`:**

- `app/account/page.tsx` lee también `listTrustedDevices(<id de la sesión>)` y lo pasa a `AccountView`.
- `AccountView` guarda la lista, como guarda las sesiones. `changePassword` y `confirmTwoFactorChange` la sustituyen por la que devuelven.
- `SessionsCard` pinta `TrustedDeviceList` bajo `SessionList`, separada por una línea (`border-t border-line-soft`), con su mismo aviso: "Dispositivo revocado." o `getRevokedDevicesText(n)`. Si falla, el `formError`.

**`/users/[id]`:**

- `app/users/[id]/page.tsx` lee también `listTrustedDevices(id)` y lo pasa a `UserEditForm` → `UserSecurity`.
- `UserSecurity` pinta `TrustedDeviceList` bajo "Sesiones abiertas", con los mismos avisos.
- Con `readOnly` (sin `usuarios.editar`, un usuario con permisos que no tengo o el rol propio), la lista sin botones, como `SessionList`.
- "Restablecer 2FA" y "Definir contraseña temporal" vacían la lista en pantalla tras `ok`, porque borran las filas.

### Arquitectura

- `features/users/queries.ts` importa `getTrustedTokenHash` de `features/auth/session`, además de `requireSession`.
- `features/users/actions.ts` y `features/account/actions.ts` importan `deleteUserTrustedDevices` de `features/auth/session`, como `deleteUserSessions`.
- `features/account` importa `listTrustedDevices`, `TrustedDeviceList`, `getRevokedDevicesText` y los tipos `TrustedDevice` y `TrustedDevicesResult` de `features/users`.
- `features/auth/verification.ts` borra en `trusted_device` desde `cleanupRateLimits`, sin imports nuevos.
- `prisma/rotate-demo-passwords.ts` usa su propio `PrismaClient` y borra con `tx.trusted_device.deleteMany`, sin importar `features/auth/session`.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` las guías de Server Actions y `cookies()`.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. Si las pruebas agotan el límite por IP, borrar la fila `ip:unknown` de `login_rate_limit` en la rama de ensayo.

1. **Tabla, migración y login.** Es un solo paso porque quitar `trust_reset_at` deja de compilar todo lo que la usa.
   - `trusted_device` y la relación en `prisma/schema.prisma`, sin `trust_reset_at`.
   - Generar `prisma/migrations/19_trusted_devices/migration.sql` con `migrate diff`, sin BOM, y aplicarla en ensayo con `migrate deploy`.
   - `TrustedTokens`, `trustDevice`, `findTrustedDevice`, `markTrustedDeviceUsed`, `deleteUserTrustedDevices` y el nuevo `getNextLoginStep`.
   - `submitPassword` y `getLoginUser`.
   - Las siete acciones de la tabla "Anular la confianza", incluido el script de rotación.
   - Comprobar a mano: "Recordar este dispositivo" crea la fila, el siguiente login no pide código y escribe `last_used_at`, y cambiar la contraseña la borra.
2. **Limpieza.** Filas vencidas en `trustDevice` y en `cleanupRateLimits`.
3. **Consulta y utilidades.** `TrustedDevice`, `TrustedDevicesResult`, `getTrustedTokenHash`, `listTrustedDevices`, `formatTrustedDeviceUse`, `formatTrustedDevicePeriod` y `getRevokedDevicesText`.
4. **Acciones de `/users/[id]`.** `revokeUserTrustedDevice` y `revokeUserTrustedDevices`.
5. **Acciones de `/account`.** `revokeOwnTrustedDevice` y `revokeOwnTrustedDevices`, y `trustedDevices` en los resultados de `changePassword` y `confirmTwoFactorChange`.
6. **Lista compartida y `/users/[id]`.** `TrustedDeviceList`, `UserSecurity` y la página.
7. **`/account`.** La página, `AccountView` y `SessionsCard`.
8. **Documentación.** En `CLAUDE.md`:
   - la tabla `trusted_device` y la migración `19_trusted_devices`;
   - el formato nuevo de `crm_trusted`;
   - `getNextLoginStep` sin fechas;
   - quitar `trust_reset_at` de todas partes (contraseñas, rotación y seed);
   - las acciones de revocar, la lista en las dos pantallas y la limpieza en `cleanupRateLimits`.

   Marcar el hallazgo 5 como resuelto en `security/auditoria-seguridad-2026-12-08.md`.

## Criterios de aceptación

**General**

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL`, `AUTH_SECRET` y `TOTP_ENCRYPTION_KEY` sin definir.
- [x] `npx prettier --check app components data features lib prisma proxy.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `trust_reset_at` no aparece en `prisma/schema.prisma` ni en `app/`, `features/` ni `prisma/*.ts`.
- [x] `19_trusted_devices` está aplicada en la rama de ensayo, y `users` ya no tiene la columna `trust_reset_at`.
- [x] Las cuatro acciones nuevas empiezan con `requireActionSession()`, y las dos de `features/users/actions.ts` siguen con `hasPermission("usuarios.editar")`, fuera de cualquier `try`. `listTrustedDevices` empieza con `requireSession()`.
- [x] `createHmac` con `AUTH_SECRET` solo aparece en `authHmac` (`features/auth/session.ts`).

**Conceder y usar** (con Playwright, un usuario con la 2FA activa)

- [x] Entrar con "Recordar este dispositivo" crea una fila en `trusted_device` con `expires_at` a 30 días, la IP y el navegador. La cookie `crm_trusted` no contiene el `token_hash` de la fila.
- [x] El siguiente login desde ese navegador no pide código y escribe `last_used_at`. `expires_at` no cambia.
- [x] Volver a marcar "Recordar este dispositivo" desde el mismo navegador (tras revocarlo) deja una sola fila de ese usuario para ese navegador.
- [x] Un `crm_trusted` con el formato anterior (`userId → fecha ISO`, firmado con `"trusted"`) no salta el código.
- [x] Con `expires_at` en el pasado (puesto a mano en ensayo), el login pide el código y la lista no muestra la fila.
- [x] Copiar el valor de `crm_trusted` en otro contexto de Playwright con otra cuenta no salta el código de esa otra cuenta.

**Anular**

- [x] Cambiar la contraseña en `/account` borra todas las filas del usuario, y la lista queda vacía sin recargar.
- [x] "Definir contraseña temporal", "Restablecer 2FA" y "Desactivar" en `/users/[id]` borran las filas de ese usuario.
- [x] "Cambiar de teléfono" en `/account` borra todas las filas, y la lista queda vacía sin recargar.
- [x] Eliminar un usuario con filas en `trusted_device` funciona y no deja filas suyas.
- [x] `npx tsx prisma/rotate-demo-passwords.ts --apply` (en ensayo, sobre una base recién sembrada) borra las filas de los usuarios rotados.
- [x] Una fila con `expires_at` de hace un día desaparece tras la siguiente `startLogin`, en un proceso que no haya limpiado en los últimos 10 minutos.

**Lista y revocación en `/account`** (con dos navegadores A y B de confianza para el mismo usuario)

- [x] En A, "Sesiones" muestra bajo las sesiones "Dispositivos de confianza" con 2 filas: la de A con "Este navegador", y cada una con dispositivo, IP, "Desde el … · vence el …" y "Usado hace …" o "Sin usar todavía".
- [x] "Revocar" en la fila de B muestra "Dispositivo revocado." y deja 1 fila. El siguiente login desde B pide el código. La sesión abierta en B sigue abierta.
- [x] "Revocar" en la fila "Este navegador" no cierra la sesión de A, y el siguiente login desde A pide el código.
- [x] "Revocar todos" con 2 filas muestra "Revocamos 2 dispositivos." y queda deshabilitado.
- [x] `revokeOwnTrustedDevice` con el id de un dispositivo de otro usuario (desde Playwright) no borra la fila.

**Lista y revocación en `/users/[id]`**

- [x] Con el rol Administrador, la tarjeta de seguridad de otro usuario lista sus dispositivos, y "Revocar" y "Revocar todos" los borran.
- [x] Con un rol con `usuarios.ver` sin `usuarios.editar`, la lista aparece sin botones. `revokeUserTrustedDevice` (desde Playwright) responde "No tienes permiso para hacer esto." y no borra.
- [x] Sobre un usuario con permisos que el rol propio no tiene, `revokeUserTrustedDevices` responde el error de escalada y no borra.
- [x] Ninguna respuesta de `listTrustedDevices` ni de las acciones lleva `token_hash`.

**Pantallas**

- [x] Con Playwright, `/account` y `/users/[id]` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en tema claro y oscuro.

## Decisiones

- **Sí:** solo el hallazgo 5; lo eligió el usuario. Ya toca login, `/account`, usuarios y una migración.
- **Sí:** un token aleatorio en la cookie y solo su SHA-256 en la tabla; lo eligió el usuario. Una copia de la tabla no sirve para saltarse el código, como con `session`.
- **No:** el id de la fila firmado en la cookie. Quien leyera la base y conociera `AUTH_SECRET` podría fabricarla.
- **Sí:** la cookie sigue firmada con `"trusted"` y es un mapa por usuario. Admite varias cuentas en un navegador, y una cookie manipulada se descarta sin consultar la base.
- **Sí:** anular borrando filas y eliminar `trust_reset_at` en la misma migración; lo eligió el usuario. Una sola fuente de verdad, sin columna muerta y sin una migración más.
- **No:** mantener las fechas como defensa doble. Es más código para un caso que la tabla ya cubre.
- **Sí:** conservar `two_factor_reset_at`, escrita pero sin decidir la confianza. Es el registro del último restablecimiento o cambio de teléfono.
- **Sí:** 30 días fijos; lo eligió el usuario. Al mes vuelve a pedir el código aunque el dispositivo se use a diario.
- **No:** renovar el vencimiento con cada uso. Un dispositivo usado a diario no volvería a pedir el código.
- **Sí:** revocar no cierra sesiones; lo eligió el usuario. Son dos paneles distintos. Relacionar sesión y dispositivo exigiría otra columna en `session`.
- **Sí:** revocar el navegador actual en `/account`, marcado "Este navegador"; lo eligió el usuario. No cierra la sesión.
- **Sí:** revocar no pide código ni contraseña. Como mucho hace que el próximo login pida el código: nunca da acceso.
- **Sí:** lista en `/account` y en `/users/[id]`, con `usuarios.editar` y la regla contra la escalada; lo eligió el usuario. Un administrador puede actuar si un usuario pierde un dispositivo.
- **Sí:** bajo las sesiones, en la misma tarjeta; lo eligió el usuario. Un componente compartido, como `SessionList`.
- **Sí:** desactivar un usuario borra sus dispositivos; lo eligió el usuario. Igual que sus sesiones: al reactivarlo, el próximo login pide el código.
- **Sí:** sin tope de dispositivos; lo eligió el usuario. Las filas vencen a los 30 días y se borran al conceder otra y en la limpieza.
- **Sí:** borrar las vencidas también en `cleanupRateLimits`. Ya corre cada 10 minutos por proceso, sin rutas ni secretos.
- **Sí:** un fallo al conceder o al anotar el uso no rompe el login. El código ya se aceptó, y lo peor es volver a pedirlo.
- **Sí:** sin transición para las cookies del formato anterior. No hay despliegue: en local, el siguiente login pide el código una vez.
- **Sí:** cada fila guarda la IP y el navegador desde los que se concedió, completos. Sirven para reconocer un dispositivo ajeno, como en las sesiones.
- **No:** guardar la IP del último uso. Añade una escritura más por login para un dato que el panel de sesiones ya muestra.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Quitar `trust_reset_at` antes de que todo deje de usarla rompe el build. | El paso 1 hace el cambio de esquema y el de todo el código juntos. `tsc` y `migrate diff` lo comprueban. |
| Con la migración aplicada en la principal y el código viejo desplegado, el login fallaría al leer `trust_reset_at`. | No hay despliegue. Tras el merge se aplica con `migrate deploy` antes de desplegar, y se documenta en `CLAUDE.md`. |
| Un `crm_trusted` robado (malware en el equipo) salta el código hasta que venza. | Igual que hoy, pero ahora el usuario o un administrador lo ve en la lista y lo revoca. |
| La fila no se crea por un fallo de la base y el usuario cree que el navegador quedó recordado. | Se registra el fallo, y el próximo login pide el código: el usuario lo nota y vuelve a marcarlo. |
| `formatDate` usa UTC: un dispositivo recordado de noche en Chile muestra el día siguiente. | Es el formato de las demás fechas de `/users`. Se acepta. |
| Un `deleteUser` con dispositivos falla por la clave foránea. | `deleteUser` los borra en su transacción, y un criterio lo comprueba. |
| Probar contra la base principal cambia contraseñas, dispositivos y la columna. | Usar `.env.ensayo`, comprobando su host. La migración llega a la principal solo tras el merge. |

## Qué **no** está en este spec

- El aviso en `/users/[id]` tras muchos códigos 2FA erróneos.
- La limpieza programada con Vercel Schedules.
- Un tope de dispositivos por usuario.
- Renovar el vencimiento con cada uso, o cambiar los 30 días.
- Cerrar sesiones al revocar un dispositivo.
- Los hallazgos 6 y 7, aceptados.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
