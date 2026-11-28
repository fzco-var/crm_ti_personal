# SPEC 11 — Frontend del inicio de sesión

> **Estado:** Implementado
> **Depende de:** SPEC 02, SPEC 07, SPEC 09, SPEC 10
> **Fecha:** 2026-11-28
> **Objetivo:** Que `/login`, `/login/password` y `/login/verify` permitan iniciar sesión en tres pasos (cuenta, contraseña y código 2FA) contra los usuarios de ejemplo y guarden una sesión simulada en el navegador, sin backend.

## Por qué existe este spec

El CRM no tiene inicio de sesión: todas las pantallas se abren directamente.
Este spec construye el flujo elegido en las referencias, `LoginC-Cuenta` → `LoginC` → `LoginC-Codigo`, en `references/CRM-TI-templates/templates/`.
Sus textos, colores y disposición valen para todo lo que este spec no cambia.

Sin backend no hay autenticación real.
La sesión es un registro en `localStorage` que no protege ninguna ruta: sirve para recorrer el flujo completo y para que "Cerrar sesión" tenga efecto.
La protección de rutas llega con el spec que conecte la base.

`features/auth` es el segundo dominio que lee de `features/users`, después de `features/roles`.
Eso rompe la regla vigente de que ningún otro dominio importa de `features/users`, así que este spec fija la excepción.

## Alcance

**Incluye:**

- `/login` (cuenta), `/login/password` (contraseña) y `/login/verify` (código), con el armazón propio de las plantillas: cabecera con logo y fecha, reloj y saludo, tarjeta con el progreso de 3 pasos y pie.
- Validación contra los usuarios activos de `data/users.ts`, con una contraseña y un código de ejemplo fijos.
- Estados de carga simulados y mensajes de error de cada paso.
- Sesión simulada en `localStorage` al terminar el flujo, y redirección a `/dashboard`.
- Redirección de las tres pantallas a `/dashboard` si ya hay una sesión válida.
- Salto del paso 3 para usuarios con 2FA pendiente y para dispositivos de confianza.
- "Recordar mi correo en este dispositivo" (paso 1) y "Confiar en este dispositivo por 30 días" (paso 3), guardados en `localStorage`.
- Passkey simulada, solo para la cuenta de Martín Vidal.
- Modo "código de respaldo" en el paso 3, con códigos de ejemplo.
- Aviso de "Olvidé mi contraseña", sin recuperación.
- Nota con los datos de ejemplo bajo cada formulario.
- `/logout` y el enlace "Cerrar sesión" en el menú lateral.
- Dominio nuevo `features/auth`.

**Fuera de alcance:**

- Prisma, server actions, API, autenticación real, cookies y `proxy.ts`.
- Cambios en `prisma/` y en `data/`.
- Proteger las rutas del CRM: sin sesión, `/dashboard` y el resto siguen abriéndose.
- Cambiar quién es la cuenta propia: la tarjeta del menú sigue mostrando a Martín Vidal y `CURRENT_USER_ID` no cambia, aunque se entre con otro usuario.
- Forzar el cambio de una contraseña temporal.
- Recuperar la contraseña por correo y una pantalla `/login/forgot`.
- WebAuthn real, alta de passkeys y gestión de códigos de respaldo.
- Gastar los códigos de respaldo al usarlos.
- Bloqueo tras varios intentos fallidos y detección de Bloq Mayús.
- Aplicar los ajustes de seguridad del SPEC 09 (2FA obligatoria, largo mínimo, cierre por inactividad).
- Sincronizar la sesión entre pestañas abiertas (evento `storage`).
- Registrar el inicio de sesión en la actividad o las sesiones de `/users/[id]`.

## Modelo de datos

Este spec no cambia `data/`.
Las cuentas salen de `data/users.ts`.

`features/auth/types/auth.ts`:

```ts
export type LoginMethod = "password" | "passkey";

export interface AuthSession {
  userId: string; // UUID de data/users.ts
  method: LoginMethod;
  startedAt: string; // ISO 8601
}

// Progreso del flujo entre pasos, en sessionStorage.
export interface PendingLogin {
  email: string; // tal como se escribió, sin espacios al inicio ni al final
  passwordOk: boolean; // true tras el paso 2
}

// userId → fecha ISO de vencimiento.
export type TrustedDevices = Record<string, string>;

export type CodeMode = "totp" | "backup";
```

`features/auth/constants.ts` exporta:

- `SESSION_STORAGE_KEY = "crm:session:v1"` (`localStorage`).
- `REMEMBERED_EMAIL_KEY = "crm:remembered-email:v1"` (`localStorage`, el correo como texto).
- `TRUSTED_DEVICES_KEY = "crm:trusted-devices:v1"` (`localStorage`, JSON de `TrustedDevices`).
- `PENDING_LOGIN_KEY = "crm:login-pending:v1"` (`sessionStorage`, JSON de `PendingLogin`).
- `DEMO_PASSWORD = "crm-demo-2026"`: la contraseña de todas las cuentas.
- `DEMO_TOTP_CODE = "123456"`.
- `DEMO_BACKUP_CODES = ["ABCD-1234", "EFGH-5678", "JKLM-9012"]`.
- `PASSKEY_USER_IDS = [CURRENT_USER_ID]`: las cuentas con passkey de ejemplo.
- `TRUST_DEVICE_DAYS = 30`.
- `AUTH_DELAY_MS = 800`: duración de los estados de carga.
- `LOGIN_STEPS`: "Cuenta", "Contraseña" y "Código", en ese orden.
- `DEMO_HINT = "Datos de ejemplo: contraseña crm-demo-2026 · código 123456 · respaldo ABCD-1234"`.

`features/auth/storage.ts` exporta la lectura, escritura y borrado de las cuatro claves: `readSession`, `writeSession`, `clearSession`, `readPendingLogin`, `writePendingLogin`, `clearPendingLogin`, `readRememberedEmail`, `writeRememberedEmail`, `clearRememberedEmail`, `readTrustedDevices` y `trustDevice(userId)`.

Reglas:

- Cada lectura y escritura va en `try/catch`. Si el valor falta, no es JSON válido o no tiene la forma esperada, se trata como ausente.
- Una sesión es válida si su `userId` existe en `data/users.ts` y el usuario tiene `active` verdadero. Si no, se trata como ausente.
- Un correo coincide con una cuenta si es igual a su `email` sin distinguir mayúsculas y sin espacios al inicio ni al final.
- Un correo tiene formato válido si cumple `algo@algo.algo`, sin espacios.
- Un dispositivo es de confianza para un usuario si `TrustedDevices[userId]` es una fecha posterior a ahora.
- El paso 3 se salta si el usuario tiene `twoFactorActive` falso o si el dispositivo es de confianza para él.
- Un código de respaldo es válido si, en mayúsculas y con o sin el guion, coincide con uno de `DEMO_BACKUP_CODES`. No se gasta.
- El nombre del saludo es el nombre completo del usuario, con la utilidad de `features/users/utils`.

Con los datos actuales:

| Cuenta | Resultado |
|---|---|
| `martin.vidal@example.com` | Pasa por los 3 pasos; tiene passkey. |
| `camila.rojas@example.com` | Pasa por los 3 pasos; sin passkey. |
| `valentina.soto@example.com` | 2FA pendiente: entra tras la contraseña. |
| `diego.munoz@example.com` | Desactivada: no pasa del paso 1. |

### Diferencias con Prisma

El modelo `users` no tiene contraseña cifrada, secreto TOTP, códigos de respaldo, passkeys ni sesiones.
Se definirán en el spec que conecte la autenticación real.

## Comportamiento

### Armazón común

- `app/login/layout.tsx` no usa `AppShell`. Pinta el armazón de las plantillas con tokens: fondo `canvas`, cabecera con el logo (`LogoIcon` sobre `bg-ink` con `text-ink-inverse`) y "CRM TI", y la fecha a la derecha.
- La fecha va en `font-mono` y `ink-muted`, sin año: "sábado, 28 de noviembre".
- Sobre la tarjeta va la hora "HH:MM" en `font-mono` grande y, debajo, el texto del paso en `ink-muted`.
- La hora sale de `useClock` (`features/auth/use-clock.ts`), con `useSyncExternalStore`, valor nulo en el servidor, actualización cada minuto y con `visibilitychange`.
- Saludo: "Buenos días" antes de las 12, "Buenas tardes" antes de las 20 y "Buenas noches" desde las 20.
- La tarjeta es una `.crm-card` de 440 px de ancho máximo con un `form` `noValidate`.
- El progreso es una `ol` con `aria-label` "Progreso del inicio de sesión" y los 3 pasos ("1 · Cuenta", "2 · Contraseña", "3 · Código"). El paso actual tiene `aria-current="step"`, barra `bg-accent` y texto en negrita. Los anteriores llevan barra `bg-ink`; los siguientes, `bg-line`.
- Bajo el formulario va `DEMO_HINT` en `text-xs` y `ink-muted`.
- El pie dice "Acceso privado · v0.1.0 · © 2026 Martín Vidal", con la versión en `font-mono`.
- Los títulos son "Iniciar sesión — CRM TI", "Contraseña — CRM TI" y "Código de verificación — CRM TI".

### Carga y redirecciones

- Cada pantalla muestra "Cargando inicio de sesión…" hasta conocer la hora, la fecha y lo guardado en el navegador.
- Si hay una sesión válida, las tres pantallas hacen `router.replace("/dashboard")`.
- `/login/password` sin `PendingLogin`, o con un correo que ya no coincide con una cuenta activa, hace `router.replace("/login")`.
- `/login/verify` sin `PendingLogin` hace `router.replace("/login")`, y con `passwordOk` falso, `router.replace("/login/password")`.
- Terminar el flujo escribe la sesión, borra `PendingLogin` y hace `router.replace("/dashboard")`.
- Cada formulario se reinicia al entrar por un enlace, con `useRouter().bfcacheId` como `key`.

### Botones y carga simulada

- El botón principal es `crm-btn crm-btn-primary crm-btn-lg` a todo el ancho, con el texto del paso y su icono.
- Al enviar, el botón pasa a `disabled` con `.crm-spinner` y el texto de carga durante `AUTH_DELAY_MS`. Después se muestra el resultado. Un segundo envío durante la carga no hace nada.
- Los errores se muestran con `Alert` `danger` sobre el campo. El campo lleva `aria-invalid="true"` y `aria-describedby` apunta al aviso. El aviso desaparece al editar el campo.

### Paso 1 · Cuenta (`/login`)

- Texto sobre la tarjeta: "Buenos días." (según la hora).
- `h1` "Inicia sesión" y "Este panel es privado. Usa el correo de tu cuenta de administrador.".
- Campo "Correo electrónico": `type="email"`, `autocomplete="username"`, `placeholder="tu@correo.com"`, en `font-mono`, con `.crm-field`.
- El campo se rellena con el correo de `PendingLogin` si existe, y si no, con el recordado.
- Casilla "Recordar mi correo en este dispositivo" (`.crm-checkbox`), marcada si hay un correo recordado.
- "Continuar" con `ChevronRightIcon`; carga "Buscando cuenta…".
- Errores:
  - Vacío: "Escribe tu correo." (sin carga).
  - Formato no válido: "Escribe un correo válido, como nombre@empresa.cl." (sin carga).
  - Sin cuenta: "No encontramos una cuenta con ese correo.".
  - Cuenta desactivada: "Esta cuenta está desactivada. Pide a un administrador que la reactive.".
- Al acertar, escribe `PendingLogin` con `passwordOk` falso. Con la casilla marcada guarda el correo recordado; desmarcada, lo borra. Después navega a `/login/password`.
- Debajo: "¿Tienes una passkey?" y el botón con aspecto de enlace "Entrar sin contraseña" (ver Passkey).

### Paso 2 · Contraseña (`/login/password`)

- Texto sobre la tarjeta: "Buenos días, Martín Vidal." (saludo y nombre del usuario del correo).
- `h1` "Ingresa tu contraseña" y el texto "Después te pediremos el código de tu app autenticadora.". Si el paso 3 se saltará, el texto es "Es el último paso antes de entrar.".
- Una franja `surface-muted` con `UsersIcon`, el correo en `font-mono` truncado y el enlace "Cambiar", que lleva a `/login` con el correo rellenado.
- Campo "Contraseña": `autocomplete="current-password"` y un `crm-icon-btn` dentro del campo que alterna entre `EyeIcon` y `EyeOffIcon`, con `aria-label` "Mostrar contraseña" u "Ocultar contraseña" y `aria-pressed`.
- "Continuar"; carga "Comprobando…".
- Errores:
  - Vacía: "Escribe tu contraseña." (sin carga).
  - Distinta de `DEMO_PASSWORD`: "La contraseña no coincide. Revisa si tienes Bloq Mayús activado.".
- Al acertar, si el paso 3 se salta, termina el flujo con `method: "password"`. Si no, marca `passwordOk` y navega a `/login/verify`.
- Debajo, a los lados: "Olvidé mi contraseña" y, solo si el usuario está en `PASSKEY_USER_IDS`, "Usar passkey".
- "Olvidé mi contraseña" muestra un `Alert` `warning` sobre el campo: "La recuperación por correo aún no está disponible. Pide a un administrador una contraseña temporal.". Se puede cerrar con su botón.

### Paso 3 · Código (`/login/verify`)

- Texto sobre la tarjeta: "Último paso, Martín Vidal.".
- Modo `totp` (por defecto):
  - `h1` "Código de verificación" y "Abre tu app autenticadora y escribe el código de 6 dígitos de CRM TI.".
  - Campo "Código": `inputMode="numeric"`, `autocomplete="one-time-code"`, `maxLength={6}`, `placeholder="000000"`, centrado, en `font-mono` grande con espaciado amplio. Ayuda: "El código se renueva cada 30 segundos.".
  - Errores: vacío, "Escribe el código de 6 dígitos." (sin carga); sin 6 dígitos, "El código tiene 6 dígitos." (sin carga); distinto de `DEMO_TOTP_CODE`, "Código inválido o vencido. Espera el siguiente e inténtalo otra vez.".
  - Enlace secundario: "Usar un código de respaldo".
- Modo `backup`:
  - `h1` "Código de respaldo" y "Escribe uno de los códigos de respaldo que guardaste al activar la 2FA.".
  - Campo "Código de respaldo": `autocomplete="off"`, `maxLength={9}`, `placeholder="ABCD-1234"`, en `font-mono` y mayúsculas. Ayuda: "Tiene 8 caracteres; el guion es opcional.".
  - Errores: vacío, "Escribe un código de respaldo." (sin carga); no válido, "Código de respaldo inválido. Revisa que lo hayas copiado bien.".
  - Enlace secundario: "Usar la app autenticadora".
- Cambiar de modo vacía el campo, quita el error y lleva el foco al campo.
- Casilla "Confiar en este dispositivo por 30 días", desmarcada.
- "Verificar y entrar" con `CheckIcon`; carga "Verificando…".
- Al acertar, con la casilla marcada guarda el dispositivo de confianza con vencimiento en 30 días. Después termina el flujo con `method: "password"`.
- "Volver" con flecha lleva a `/login/password`.

### Passkey

- "Entrar sin contraseña" (paso 1) y "Usar passkey" (paso 2) son `button type="button"` con aspecto de enlace.
- Al pulsarlos, el botón principal pasa a carga con "Esperando tu passkey…" durante `AUTH_DELAY_MS`.
- Después terminan el flujo como el primer usuario de `PASSKEY_USER_IDS` (Martín Vidal), con `method: "passkey"`, sin contraseña ni código.
- En el paso 1 la passkey no depende del correo escrito.

### Cerrar sesión

- La tarjeta de usuario del menú lateral añade "Cerrar sesión", un `Link` a `/logout` con `prefetch={false}`.
- `/logout` muestra "Cerrando sesión…", borra la sesión y `PendingLogin` y hace `router.replace("/login")`. No borra el correo recordado ni los dispositivos de confianza.
- El título de `/logout` es "Cerrar sesión — CRM TI".

### Accesibilidad y diseño

- Los `id` de los campos y avisos salen de `useId`.
- Botones, enlaces y casillas tienen al menos 44 px de zona de clic.
- Los textos y colores usan tokens y clases `.crm-*`. Ningún `.tsx` lleva hexadecimales ni `dark:`, y las pantallas funcionan en claro y en oscuro.
- La tarjeta no desborda a 390 px.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular la de `useRouter` y la de layouts anidados.

1. **Crear el modelo.** `features/auth/types/auth.ts` y `features/auth/constants.ts`.
2. **Crear el almacenamiento.** `features/auth/storage.ts`, con las cuatro claves, la validez de la sesión y `trustDevice`.
3. **Crear las utilidades.** `features/auth/utils.ts`: búsqueda de cuenta por correo, formato de correo, comprobación de contraseña, código y código de respaldo, si se salta el paso 3, saludo y fecha sin año. Y `features/auth/use-clock.ts`.
4. **Crear el armazón.** `app/login/layout.tsx`, `login-frame.tsx` (cabecera, hora y saludo, pie y nota de ejemplo) y `login-steps.tsx` (progreso). Una página `app/login/page.tsx` provisional con el armazón vacío.
5. **Crear la guarda de carga.** `use-login-gate.ts`, con "Cargando inicio de sesión…" y las redirecciones por sesión y por `PendingLogin`.
6. **Crear el paso 1.** `account-step.tsx` en `app/login/page.tsx`, con validación, carga, errores y correo recordado.
7. **Crear el paso 2.** `app/login/password/page.tsx` y `password-step.tsx`, con mostrar u ocultar, errores, aviso de olvido y salto del paso 3.
8. **Crear el paso 3.** `app/login/verify/page.tsx` y `verify-step.tsx`, con los modos `totp` y `backup` y la casilla de confianza.
9. **Añadir la passkey.** `use-passkey-login.ts` y los botones de los pasos 1 y 2.
10. **Añadir el cierre de sesión.** `app/logout/page.tsx`, `logout-screen.tsx` y el enlace "Cerrar sesión" en `components/app-shell.tsx`.
11. **Actualizar `CLAUDE.md`.** Añadir `/login`, `/login/password`, `/login/verify` y `/logout`, `features/auth`, las claves de almacenamiento y la regla de dependencias. Es un archivo local, sin rastrear en git.

Los componentes y hooks de los pasos 4 a 10 van en `features/auth/components/` (los hooks, en `features/auth/`).
`features/auth` puede importar de `data/users.ts`, de la utilidad de nombre completo de `features/users/utils`, de `CURRENT_USER_ID` en `features/users/constants`, de `components/` y de `lib/`.
Ningún dominio importa de `features/auth`; solo lo hacen `app/login` y `app/logout`.
`components/app-shell.tsx` no importa de `features/auth`: solo enlaza a `/logout`.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npx prettier --check app components data features lib` termina sin errores.
- [x] Ningún archivo de `app`, `components`, `data` o `features` importa `lib/db` o `@prisma/client`, ni contiene `"use server"`.
- [x] `prisma/` y `data/` no cambian.
- [x] Ningún archivo `.tsx` contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Ningún archivo fuera de `features/auth`, `app/login` y `app/logout` importa de `features/auth`. `features/auth` solo importa de otro dominio `features/users/utils` y `features/users/constants`.
- [x] Los títulos son "Iniciar sesión — CRM TI", "Contraseña — CRM TI", "Código de verificación — CRM TI" y "Cerrar sesión — CRM TI".
- [x] Antes de hidratar se ve "Cargando inicio de sesión…", sin errores de hidratación en consola.
- [x] La cabecera muestra la fecha de hoy sin año y la hora del navegador en "HH:MM".
- [x] El pie dice "Acceso privado · v0.1.0 · © 2026 Martín Vidal".
- [x] El progreso marca con `aria-current="step"` el paso de cada pantalla.
- [x] En `/login`, "Continuar" vacío muestra "Escribe tu correo." y "martin" muestra "Escribe un correo válido, como nombre@empresa.cl.", sin carga.
- [x] `nadie@example.com` muestra "Buscando cuenta…" y después "No encontramos una cuenta con ese correo.".
- [x] `diego.munoz@example.com` muestra "Esta cuenta está desactivada. Pide a un administrador que la reactive.".
- [x] `  Martin.Vidal@Example.com ` lleva a `/login/password` y muestra "Buenas tardes, Martín Vidal." (o el saludo de la hora).
- [x] Con el campo con error, tiene `aria-invalid="true"` y `aria-describedby` apunta al aviso.
- [x] Con "Recordar mi correo" marcada, al recargar `/login` el campo trae el correo y la casilla está marcada. Desmarcada y enviada, `crm:remembered-email:v1` desaparece.
- [x] Abrir `/login/password` o `/login/verify` en una pestaña nueva sin pasar por `/login` lleva a `/login`.
- [x] En `/login/password`, una contraseña distinta de `crm-demo-2026` muestra "La contraseña no coincide. Revisa si tienes Bloq Mayús activado.".
- [x] El botón del ojo alterna `type` entre `password` y `text`, y su `aria-label` entre "Mostrar contraseña" y "Ocultar contraseña".
- [x] "Olvidé mi contraseña" muestra el `Alert` `warning` de recuperación.
- [x] "Usar passkey" aparece con `martin.vidal@example.com` y no con `camila.rojas@example.com`.
- [x] "Cambiar" lleva a `/login` con el correo rellenado.
- [x] Con `martin.vidal@example.com` y `crm-demo-2026`, lleva a `/login/verify` con "Último paso, Martín Vidal.".
- [x] Con `valentina.soto@example.com` y `crm-demo-2026`, el texto del paso 2 es "Es el último paso antes de entrar." y entra a `/dashboard` sin pasar por `/login/verify`.
- [x] En `/login/verify`, "12345" muestra "El código tiene 6 dígitos." y "000000" muestra "Código inválido o vencido. Espera el siguiente e inténtalo otra vez.".
- [x] `123456` entra a `/dashboard` y deja en `crm:session:v1` un JSON con el `userId` de Martín Vidal, `method: "password"` y `startedAt`.
- [x] "Usar un código de respaldo" cambia el título a "Código de respaldo". `abcd1234` y `ABCD-1234` entran; `ZZZZ-0000` muestra "Código de respaldo inválido. Revisa que lo hayas copiado bien.".
- [x] Entrar con "Confiar en este dispositivo por 30 días" marcada guarda en `crm:trusted-devices:v1` un vencimiento a 30 días. Al cerrar sesión y volver a entrar con la misma cuenta, el paso 2 lleva directo a `/dashboard`.
- [x] "Entrar sin contraseña" en `/login` muestra "Esperando tu passkey…" y entra a `/dashboard` con `method: "passkey"` y el `userId` de Martín Vidal.
- [x] Con una sesión válida, abrir `/login`, `/login/password` o `/login/verify` lleva a `/dashboard`.
- [x] Con `crm:session:v1` igual a `"{roto"`, a un `userId` inexistente o al de `diego.munoz@example.com`, `/login` se muestra sin errores.
- [x] "Cerrar sesión" del menú lleva a `/login` y borra `crm:session:v1`, pero no `crm:remembered-email:v1` ni `crm:trusted-devices:v1`.
- [x] Sin sesión, `/dashboard` y el resto de pantallas siguen abriéndose.
- [x] Con `localStorage` bloqueado, el flujo completo llega a `/dashboard` sin errores en consola.
- [x] Con Playwright, `/login`, `/login/password` y `/login/verify` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en claro y en oscuro.
- [x] En oscuro, el logo, el botón principal y la barra del paso actual se leen bien.

## Decisiones

- **Sí:** las tres pantallas más una sesión simulada en el navegador. Recorre el flujo completo sin fingir seguridad; lo eligió el usuario.
- **No:** proteger rutas con `proxy.ts` y una cookie de ejemplo. Es lógica de servidor sin autenticación real; va con el backend.
- **Sí:** entran los usuarios activos de `data/users.ts`, con una contraseña y un código de ejemplo comunes. Lo eligió el usuario.
- **No:** solo Martín Vidal o cualquier correo. Lo primero deja sin probar los casos de 2FA pendiente y cuenta desactivada; lo segundo no prueba la búsqueda.
- **Sí:** tres rutas, `/login`, `/login/password` y `/login/verify`, como sugiere `LEEME.md`. Atrás del navegador vuelve al paso anterior; lo eligió el usuario.
- **Sí:** el progreso entre pasos en `sessionStorage`. El correo no queda en la URL ni en el historial; lo eligió el usuario.
- **Sí:** sesión en `localStorage` con la clave versionada `crm:session:v1`. Sobrevive al cerrar el navegador y permite cambiar el formato; lo eligió el usuario.
- **Sí:** las pantallas de login redirigen a `/dashboard` con sesión válida. Lo eligió el usuario.
- **Sí:** "Cerrar sesión" en el menú, sin cambiar la tarjeta ni `CURRENT_USER_ID`. Lo eligió el usuario.
- **No:** mostrar en la tarjeta al usuario de la sesión. No coincidiría con la cuenta propia de `/users` y `/roles`.
- **Sí:** `/logout` como ruta. Así `components/app-shell.tsx` no importa de `features/auth` y sigue siendo un componente de servidor.
- **Sí:** la 2FA pendiente salta el paso 3. Lo eligió el usuario.
- **No:** forzar el cambio de la contraseña temporal. Va en otro spec.
- **Sí:** passkey simulada solo para Martín Vidal, en los pasos 1 y 2. Lo eligió el usuario.
- **Sí:** modo de código de respaldo en el paso 3 con códigos fijos que no se gastan. Lo eligió el usuario.
- **Sí:** "Olvidé mi contraseña" con un `Alert` `warning`. Lo eligió el usuario. Se usa `warning` porque `Alert` no tiene variante informativa y añadirla exigiría tokens nuevos.
- **No:** pantalla `/login/forgot`. No tiene plantilla y simularía un envío de correo inexistente.
- **Sí:** "Recordar mi correo" y "Confiar en este dispositivo" guardados en `localStorage`. Lo eligió el usuario.
- **Sí:** nota con los datos de ejemplo bajo el formulario. Permite probar sin leer el spec; lo eligió el usuario. Se retira al conectar la base.
- **Sí:** pie "Acceso privado". "Acceso de un solo usuario" contradice que entren todos los usuarios activos; lo eligió el usuario.
- **Sí:** errores de formato y vacío sin carga, y errores de cuenta o credenciales tras la carga simulada. Igual que en las plantillas.
- **Sí:** `useClock` propio en `features/auth`. `useCurrentHour` está en `features/dashboard`, del que ningún dominio importa, y no da los minutos.
- **No:** mover el saludo del dashboard a `lib/`. Cambiaría `features/dashboard`, fuera del alcance.
- **No:** bloqueo por intentos, detección de Bloq Mayús ni sincronizar pestañas. No los pidió el usuario y añaden estados.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| La hora, la fecha o `localStorage` rompen el prerender con `cacheComponents`. | Se leen en el navegador con valor nulo en el servidor y "Cargando inicio de sesión…"; compilar al cerrar los pasos 4 y 5. |
| La sesión simulada se confunde con seguridad real. | El spec y `CLAUDE.md` dicen que no protege rutas; las credenciales de ejemplo están a la vista. |
| Activity deja montada una pantalla oculta que redirige al volver a mostrarse. | Las redirecciones corren al mostrarse la pantalla y usan `router.replace`; en Playwright, buscar solo elementos visibles. |
| `/logout` se ejecuta al precargarse el enlace. | `prefetch={false}` en el enlace, y el borrado ocurre en un efecto del navegador, no al renderizar. |
| `localStorage` o `sessionStorage` bloqueados. | Lecturas y escrituras en `try/catch`; sin almacenamiento el flujo termina igual, aunque no se recuerde nada. |
| Cambiar `data/users.ts` desajusta los criterios con cuentas fijas. | Los criterios reflejan `data/` a esta fecha; este spec no cambia `data/`. |
| Importar de `features/users` crea ciclos. | `features/auth` importa módulos concretos y ningún dominio importa de `features/auth`. |

## Qué **no** está en este spec

- Prisma, server actions, autenticación real, cookies y `proxy.ts`.
- Cambios en el esquema de la base y en los datos de ejemplo.
- Proteger las rutas del CRM.
- Cambiar la cuenta propia según la sesión.
- Forzar el cambio de contraseña temporal.
- Recuperar la contraseña por correo.
- WebAuthn real y gestión de passkeys o códigos de respaldo.
- Bloqueo por intentos y detección de Bloq Mayús.
- Aplicar los ajustes de seguridad.
- Sincronizar la sesión entre pestañas.
- Registrar el acceso en la actividad de usuarios.

Cada uno de estos puntos, si se aborda, va en su propio spec.
