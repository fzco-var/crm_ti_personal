# SPEC 15 — Aplicar las políticas de seguridad

> **Estado:** Implementado
> **Depende de:** SPEC 09, SPEC 11, SPEC 12, SPEC 14
> **Fecha:** 2026-11-30
> **Objetivo:** Que el largo mínimo de contraseña, la 2FA obligatoria y el cierre por inactividad guardados en `/settings` se apliquen en las contraseñas de `/users`, en el login simulado y en las pantallas del CRM.

## Por qué existe este spec

El SPEC 14 guarda en Neon las políticas de Seguridad, pero nadie fuera de `/settings` las lee.
Hoy `/users` exige 12 caracteres fijos, el paso del código se salta con la 2FA pendiente y la sesión no se cierra nunca.

Este spec aplica las tres políticas.
Es la primera de dos partes: la apariencia en la base, la última modificación y el control de concurrencia de los ajustes van en el SPEC 16.

La sesión sigue siendo el registro del navegador del SPEC 11 y no protege rutas.
Las políticas del login y del cierre por inactividad son, por tanto, demostrativas: no impiden a nadie abrir el CRM.
Las Server Actions siguen sin comprobar la sesión. Valen las restricciones del SPEC 12: solo local y preview.

Este spec abre `features/settings` a otros dominios: `features/users/actions.ts` y varias páginas de `app/` leen la política con `getSecurityPolicy`.

## Alcance

**Incluye:**

- Migración `8_min_password_length_12`: el largo mínimo por defecto pasa de 8 a 12 y las filas con 8 pasan a 12.
- `getSecurityPolicy()` en `features/settings/queries.ts`, que nunca falla: sin base, devuelve los valores por defecto.
- El largo mínimo guardado sustituye a los 12 caracteres fijos de `/users/new` y de la contraseña temporal de `/users/[id]`, en el cliente y en el servidor.
- Con "Exigir 2FA" marcado, el paso del código no se salta por tener la 2FA pendiente.
- Cierre por inactividad compartido entre pestañas en todas las pantallas con `AppShell`, que lleva a `/login?reason=idle` con un aviso.
- Nueva nota de la tarjeta Seguridad de `/settings`.

**Fuera de alcance:**

- Apariencia en la base, mostrar la última modificación y control de concurrencia de los ajustes (SPEC 16).
- Aplicar zona horaria y formato de fecha.
- Autenticación real, comprobación de sesión en las Server Actions y protección de rutas.
- Login contra la base: sigue usando `data/users.ts`.
- Exigir el largo mínimo a contraseñas ya guardadas, o forzar su cambio.
- Obligar a configurar la 2FA a quien la tiene pendiente.
- Aviso previo al cierre por inactividad ("Seguir conectado").
- Cambiar el rango de 8 a 15 del largo mínimo en `/settings`.
- Cambiar el medidor de fuerza de contraseña.

## Modelo de datos

### Migración `8_min_password_length_12`

```prisma
model settings {
  // …
  min_password_length  Int      @default(12) @db.SmallInt // antes 8
  // …
}
```

- `migration.sql` cambia el `DEFAULT` de la columna a `12` y añade a mano `UPDATE settings SET min_password_length = 12 WHERE min_password_length = 8;`.
- Un valor distinto de 8 elegido desde la app se respeta.
- El SQL del `DEFAULT` se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`; el `UPDATE` se añade después.

### Constantes y tipos de ajustes

- `DEFAULT_SETTINGS.security.minPasswordLength` pasa de `"8"` a `"12"`. El seed escribe 12.
- `MIN_PASSWORD_LENGTH = 8` y `MAX_PASSWORD_LENGTH = 15` no cambian: se puede seguir eligiendo 8.

`features/settings/types/settings.ts` añade:

```ts
// Lo que aplican usuarios, el login y el cierre por inactividad.
export type SecurityPolicy = {
  requireTwoFactor: boolean;
  minPasswordLength: number; // entero entre 8 y 15
  idleTimeoutMinutes: IdleTimeout;
};
```

### Consulta

`features/settings/queries.ts` exporta `getSecurityPolicy(): Promise<SecurityPolicy>`:

- Lee con `getSettings()` y devuelve los tres campos de Seguridad, con el largo mínimo como número.
- Si la base falla, registra `[settings] getSecurityPolicy falló: <detalle>`, sin valores ni URL, y devuelve la política de `DEFAULT_SETTINGS` (2FA exigida, 12, 30 min).
- `getSettings()` no cambia: en `/settings`, un fallo sigue mostrando `app/settings/error.tsx`.

### Usuarios

- `PASSWORD_MIN_LENGTH` se elimina de `features/users/constants.ts`. `PASSWORD_MAX_LENGTH = 128` no cambia.
- `features/users/schemas.ts` sustituye `passwordSchema`, `createUserSchema` y `updateUserSchema` por funciones que reciben el mínimo: `getPasswordSchema(minLength)`, `getCreateUserSchema(minLength)` y `getUpdateUserSchema(minLength)`. Los códigos de error no cambian.
- `getPasswordError(password, minLength)` en `features/users/utils.ts`.
- `features/users` no importa tipos de `features/settings`: recibe el mínimo como `number`.

### Inactividad

`features/auth/constants.ts` añade:

- `LAST_ACTIVITY_KEY = "crm:last-activity:v1"`: la hora ISO de la última actividad, compartida por las pestañas.
- `ACTIVITY_WRITE_INTERVAL_MS = 15_000`: como mucho, una escritura cada 15 s.
- `IDLE_CHECK_INTERVAL_MS = 30_000`: una comprobación cada 30 s.

`features/auth/storage.ts` añade `readLastActivity()` y `writeLastActivity(date)`, en `try/catch` como las demás.
Una hora ausente o inválida se trata como ausente.

`features/auth/utils.ts` añade `isIdleExpired(lastActivity, now, idleTimeoutMinutes)`: `true` si pasaron al menos esos minutos.

## Comportamiento

### Largo mínimo en `/users`

- `app/users/new/page.tsx` y `app/users/[id]/page.tsx` leen `getSecurityPolicy()` junto con lo que ya leen y pasan `minPasswordLength` a `UserCreateForm` y `UserEditForm`.
- Con mínimo `N`, los textos son:
  - Pista y `placeholder`: "Mínimo N caracteres".
  - Demasiado corta en `/users/new`: "Tiene X caracteres; necesita al menos N.".
  - Demasiado corta en otros casos: "Necesita al menos N caracteres.".
- `createUser` y `updateUser` vuelven a leer `getSecurityPolicy()` en cada llamada y validan con el mínimo de ese momento.
- El medidor de fuerza sigue sumando un punto con 12 caracteres o más.
- Las contraseñas ya guardadas no se revisan.

### 2FA obligatoria en el login

- `app/login/password/page.tsx` lee `getSecurityPolicy()` dentro de `<Suspense>` tras `await connection()` y pasa `requireTwoFactor` a `PasswordStep`. El respaldo es `<LoginCard step={1} loading />`.
- `shouldSkipCodeStep(user, devices, now, requireTwoFactor)`:
  - Con un dispositivo de confianza vigente, se salta siempre.
  - Si no, con `requireTwoFactor`, no se salta.
  - Si no, se salta con la 2FA pendiente, como hoy.
- El paso 3 acepta los mismos códigos de prueba (`123456` y los de respaldo).
- La passkey no cambia.

### Cierre por inactividad

- `features/auth/components/idle-logout.tsx` exporta `IdleLogout({ idleTimeoutMinutes })`, un componente de cliente que no pinta nada.
- `app/idle-guard.tsx` exporta `IdleGuard`: dentro de `<Suspense fallback={null}>`, hace `await connection()`, lee `getSecurityPolicy()` y pinta `IdleLogout`.
- Los 8 `app/*/layout.tsx` con `AppShell` pintan `<IdleGuard />` junto a `children`. `components/app-shell.tsx` no cambia.
- `startSession` escribe la hora actual en `LAST_ACTIVITY_KEY`. Así, una actividad vieja no cierra una sesión recién abierta.
- Con sesión, `IdleLogout`:
  - Escribe la hora en `LAST_ACTIVITY_KEY` con `pointerdown`, `keydown`, `wheel` y `touchstart`, como mucho cada 15 s.
  - Si no hay hora guardada al montarse, escribe la actual.
  - Comprueba al montarse, cada 30 s y al volver a la pestaña (`visibilitychange` a visible).
- Si `isIdleExpired` es `true`, borra la sesión con `clearSession()` y hace `router.replace("/login?reason=idle")`.
  - Conserva el correo recordado y los dispositivos de confianza, como `/logout`.
- Sin sesión al montarse, `IdleLogout` no hace nada.
- Una pestaña que tenía sesión al montarse y encuentra el plazo cumplido también va a `/login?reason=idle`, aunque otra pestaña ya haya borrado la sesión.
- La actividad en una pestaña mantiene la sesión en todas. Abrir el CRM tras más tiempo que el plazo cierra la sesión al cargar.
- `/login` con `reason=idle` muestra un `Alert` `warning` "Cerramos tu sesión por inactividad." sobre el formulario de cuenta. El valor se lee en el navegador y el prerender de `/login` no cambia.

### `/settings`

- La nota de la tarjeta Seguridad pasa a "Se aplican al crear usuarios, al asignar contraseñas temporales y en el inicio de sesión de prueba.".
- `updateSettings` llama a `revalidatePath("/", "layout")` en vez de `revalidatePath("/settings")`, para que todas las pantallas lean la política nueva.
- Cambiar el plazo rige en la pestaña actual tras el guardado y en las demás al navegar o recargar.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de layouts, `connection`, `revalidatePath`, `useSearchParams` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el largo mínimo.** `@default(12)` en `prisma/schema.prisma`, `8_min_password_length_12/migration.sql` con el `UPDATE`, `migrate deploy` en la rama de ensayo, `npx prisma generate` y `DEFAULT_SETTINGS` con `"12"`. Ejecutar el seed.
2. **Crear la política.** `SecurityPolicy`, `getSecurityPolicy()`, la nota nueva de Seguridad y `revalidatePath("/", "layout")` en `updateSettings`.
3. **Aplicar el largo mínimo en usuarios.** Esquemas y `getPasswordError` con mínimo, formularios y páginas con `minPasswordLength`, acciones leyendo la política y retirada de `PASSWORD_MIN_LENGTH`.
4. **Aplicar la 2FA en el login.** `shouldSkipCodeStep` con `requireTwoFactor`, y `app/login/password/page.tsx` leyendo la política.
5. **Medir la actividad.** Constantes, `readLastActivity`, `writeLastActivity`, `isIdleExpired` y escritura en `startSession`.
6. **Cerrar por inactividad.** `IdleLogout`, `app/idle-guard.tsx`, los 8 layouts y el aviso de `/login?reason=idle`.
7. **Actualizar `CLAUDE.md`.** `8_min_password_length_12`, `getSecurityPolicy` y quién la importa, las políticas aplicadas, `crm:last-activity:v1`, `app/idle-guard.tsx`, la nueva dependencia de `features/users` y `app/` con `features/settings`, y el largo mínimo por defecto de 12. Es un archivo local, sin rastrear en git.

`features/users/actions.ts` puede importar `getSecurityPolicy` de `features/settings/queries`; el resto de `features/users` no importa de `features/settings`.
`features/auth` sigue sin importar de `features/settings`: recibe la política como props.
Solo `app/users/new/page.tsx`, `app/users/[id]/page.tsx`, `app/login/password/page.tsx` y `app/idle-guard.tsx` importan `getSecurityPolicy` en `app/`.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `8_min_password_length_12` está aplicada en la rama de ensayo de Neon.
- [x] Tras la migración, una fila con `min_password_length = 8` queda con 12, y una con 10 sigue con 10.
- [x] Tras `npx prisma db seed`, la fila de `settings` tiene `min_password_length = 12`.
- [x] Nada importa `PASSWORD_MIN_LENGTH`.
- [x] Solo `features/users/actions.ts` y las cuatro páginas de `app/` citadas importan `getSecurityPolicy`. `features/auth` no importa de `features/settings`.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Con largo mínimo 12, `/users/new` muestra "Mínimo 12 caracteres" y rechaza una contraseña de 11 con "Tiene 11 caracteres; necesita al menos 12.".
- [x] Tras guardar largo mínimo 8 en `/settings`, `/users/new` muestra "Mínimo 8 caracteres" y crea un usuario con una contraseña de 8.
- [x] Con largo mínimo 15, la contraseña temporal de `/users/[id]` rechaza una de 14 con "Necesita al menos 15 caracteres.".
- [x] Si se guarda largo mínimo 15 con `/users/new` abierto en otra pestaña con mínimo 8, crear con una contraseña de 10 devuelve `tooShort` y no crea el usuario.
- [x] Con 2FA exigida, `valentina.soto@example.com` con `crm-demo-2026` pasa por `/login/verify`, y `123456` lleva a `/dashboard`.
- [x] Con 2FA desmarcada, `valentina.soto@example.com` con `crm-demo-2026` va directo a `/dashboard`.
- [x] Con 2FA exigida y un dispositivo de confianza vigente para Martín Vidal, su contraseña lleva directo a `/dashboard`.
- [x] Con la base caída, `/login/password` sigue funcionando con la 2FA exigida y el servidor registra `getSecurityPolicy falló` sin la URL.
- [x] Tras iniciar sesión, `crm:last-activity:v1` tiene una hora ISO de los últimos segundos.
- [x] Con sesión y plazo de 15 min, fijar `crm:last-activity:v1` a hace 16 minutos lleva, en 30 s o menos, a `/login?reason=idle` con "Cerramos tu sesión por inactividad.", y `crm:session:v1` ya no existe.
- [x] Tras ese cierre, `crm:remembered-email:v1` y `crm:trusted-devices:v1` no cambian.
- [x] Con dos pestañas abiertas y sesión, mover el ratón en una cada pocos minutos mantiene la sesión en ambas pasado el plazo.
- [x] Con dos pestañas y el plazo cumplido, ambas terminan en `/login?reason=idle`.
- [x] Sin sesión, fijar `crm:last-activity:v1` a hace un día no cambia de pantalla.
- [x] `/login` sin `reason` no muestra el aviso.
- [x] La tarjeta Seguridad de `/settings` muestra "Se aplican al crear usuarios, al asignar contraseñas temporales y en el inicio de sesión de prueba.".
- [x] Con Playwright, `/login`, `/login/password`, `/users/new` y `/settings` no tienen errores en consola ni desbordan en horizontal a 1440 px y 390 px, en claro y en oscuro.

## Decisiones

- **Sí:** dos specs. Aplicar las políticas toca usuarios, login y todas las pantallas; la apariencia, la última modificación y la concurrencia solo tocan ajustes. Lo eligió el usuario.
- **Sí:** el largo mínimo guardado sustituye a los 12 fijos, con 12 por defecto. Hace real el ajuste sin bajar hoy la exigencia; lo eligió el usuario.
- **No:** exigir el máximo entre 12 y el ajuste. El rango de 8 a 11 quedaría sin efecto y la pantalla mentiría.
- **No:** mantener 8 por defecto. Bajaría la regla actual de usuarios sin que nadie lo pidiera.
- **Sí:** migración que pasa a 12 las filas con 8. Sin ella, una base ya sembrada bajaría la regla a 8; lo eligió el usuario.
- **Sí:** con 2FA exigida, la 2FA pendiente no salta el paso 3, y el dispositivo de confianza sí. Es el sentido de "dispositivo de confianza"; lo eligió el usuario.
- **No:** bloquear el login a quien tiene la 2FA pendiente. Exige un flujo para configurarla que no existe.
- **Sí:** `getSecurityPolicy()` con solo tres campos y el largo como número. Los consumidores no dependen de la forma del formulario; lo eligió el usuario.
- **Sí:** con la base caída, la política por defecto. Es la estricta y el login sigue funcionando; lo eligió el usuario.
- **No:** pantalla de error en el login o en todo el CRM si falla la política.
- **Sí:** las acciones de usuarios releen la política en cada llamada. El servidor no se fía del mínimo que vio el formulario.
- **Sí:** `IdleLogout` en `features/auth` y `IdleGuard` en `app/`, pintado por los 8 layouts. `components/` no importa de `features/` y `features/auth` no importa de `features/settings`; lo eligió el usuario.
- **No:** un slot nuevo en `AppShell`. Cambia una pieza compartida para algo que no pinta nada.
- **Sí:** inactividad compartida en `localStorage`, con escrituras limitadas a una cada 15 s. Una pestaña olvidada no cierra la sesión mientras se trabaja en otra; lo eligió el usuario.
- **No:** inactividad por pestaña.
- **Sí:** `startSession` escribe la actividad. Evita que una hora vieja cierre una sesión recién abierta.
- **Sí:** el cierre borra solo la sesión y lleva a `/login?reason=idle` con aviso. Igual que `/logout`, pero explica por qué; lo eligió el usuario.
- **No:** aviso previo con "Seguir conectado". Más estados para un login simulado.
- **Sí:** el medidor de fuerza sigue con 12. Mide fuerza, no la política; lo eligió el usuario.
- **Sí:** `revalidatePath("/", "layout")` al guardar ajustes. La política la leen layouts de todo el CRM.
- **Sí:** nota de Seguridad que explica dónde se aplican. "Cuando exista el inicio de sesión" deja de ser cierto; lo eligió el usuario.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Se cree que las políticas protegen el CRM. | La sesión no protege rutas y las acciones no comprueban sesión; lo dicen este spec, la nota de Seguridad ("de prueba") y `CLAUDE.md`. Solo local y preview. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| `migrate diff` no genera el `UPDATE` y la fila queda con 8. | El `UPDATE` se añade a mano y lo comprueba un criterio de aceptación. |
| Leer la política en cada layout añade una consulta por navegación. | Una fila por clave primaria; si pesa, se cachea en otro spec. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `IdleGuard` y la página de contraseña usan `connection()` dentro de `Suspense`; compilar sin `DATABASE_URL` al cerrar los pasos 4 y 6. |
| El formulario muestra un mínimo viejo si la política cambia con él abierto. | El servidor valida con el mínimo vigente y devuelve `tooShort`; recargar muestra el nuevo. |
| El reloj o una hora manipulada en `localStorage` alargan la sesión. | Es una sesión simulada; la autenticación real la medirá en el servidor. |
| Activity deja montados los `IdleLogout` de pantallas ocultas. | Los temporizadores y oyentes se limpian al ocultarse, como los efectos de React. |

## Qué **no** está en este spec

- Apariencia en la base, última modificación y control de concurrencia de los ajustes (SPEC 16).
- Zona horaria y formato de fecha.
- Autenticación real, sesión en el servidor y protección de rutas.
- Login contra la base.
- Revisar contraseñas ya guardadas u obligar a configurar la 2FA.
- Aviso previo al cierre por inactividad.
- Cambios al rango del largo mínimo y al medidor de fuerza.

Cada uno de estos puntos, si se aborda, va en su propio spec.
