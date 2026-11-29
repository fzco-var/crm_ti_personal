# SPEC 14 — Backend de ajustes

> **Estado:** Implementado
> **Depende de:** SPEC 01, SPEC 09, SPEC 12
> **Fecha:** 2026-11-29
> **Objetivo:** Que `/settings` lea y guarde los ajustes regionales y de seguridad en una fila única de Neon mediante Prisma y una Server Action validada con Zod, mientras la apariencia sigue en `localStorage`.

## Por qué existe este spec

El SPEC 09 dejó Regional y Seguridad como estado del formulario: "Guardar cambios" muestra "Ajustes guardados.", pero los valores se pierden al recargar o al entrar por un enlace.
No hay modelo de ajustes en el esquema; el SPEC 09 lo dejó para el spec que conecte la base.

Este spec crea la tabla `settings` con una sola fila y conecta Regional y Seguridad.
Solo los guarda: zona horaria, formato de fecha y políticas de seguridad siguen sin aplicarse en el resto de la app.

La Server Action de este spec tampoco comprueba la sesión.
Valen las mismas restricciones del SPEC 12: solo local y preview, hasta el spec de autenticación.

Este spec extiende a `features/settings` la excepción del SPEC 12 de importar `lib/db` y usar `"use server"`.

## Alcance

**Incluye:**

- Migración `7_settings`: tabla `settings` con una fila identificada por un UUID fijo.
- `prisma/seed.ts` restablece la fila con los valores por defecto.
- `DEFAULT_SETTINGS` y `SETTINGS_ID` en `features/settings/constants.ts`, y retirada de `data/settings.ts`.
- Esquema Zod 4 compartido por el cliente y el servidor, en `features/settings/schemas.ts`.
- Lectura en `features/settings/queries.ts` y escritura en `features/settings/actions.ts`.
- `/settings` lee los ajustes de la base en cada petición, dentro de `Suspense`.
- "Guardar cambios" guarda Regional y Seguridad en la base y la apariencia en `localStorage`, todo o nada.
- `app/settings/error.tsx` para cuando la base no responde, y `Alert` `danger` si el guardado falla.

**Fuera de alcance:**

- Aplicar zona horaria y formato de fecha en otras pantallas.
- Aplicar las políticas de seguridad: el largo mínimo no cambia la regla de 12 caracteres de usuarios, la 2FA no se exige y no hay cierre por inactividad.
- Guardar la apariencia en la base, global o por usuario.
- Mostrar en pantalla la fecha o el autor de la última modificación.
- Control de concurrencia entre pestañas o navegadores: gana el último guardado.
- Autenticación real y comprobación de sesión en la Server Action.
- Ajustes nuevos (datos de la empresa, primer día de la semana, caducidad de contraseña).
- Botón "Restablecer valores por defecto".
- Desplegar en producción pública.

## Modelo de datos

### Migración `7_settings`

```prisma
// Fila única: siempre id_settings = SETTINGS_ID.
model settings {
  id_settings          String   @id @db.Uuid // sin default: lo fija el código
  time_zone            String   @default("America/Santiago") @db.VarChar(40)
  date_format          String   @default("short") @db.VarChar(10)
  require_two_factor   Boolean  @default(true)
  min_password_length  Int      @default(8) @db.SmallInt
  idle_timeout_minutes Int      @default(30) @db.SmallInt
  updated_at           DateTime @default(now()) @db.Timestamp(6)
}
```

- Es una tabla nueva sin relaciones, así que no toca datos existentes.
- `id_settings` no tiene `gen_random_uuid()`: las acciones y el seed solo escriben con `SETTINGS_ID`, y así ningún `create` suelto añade una segunda fila.
- La base no valida que `time_zone`, `date_format` e `idle_timeout_minutes` estén en sus uniones ni el rango de `min_password_length`: lo hace Zod antes de escribir.
- Los valores por defecto de las columnas son los de `DEFAULT_SETTINGS`.
- El SQL se genera con `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` en `prisma/migrations/7_settings/migration.sql`.

### Constantes y tipos

`features/settings/types/settings.ts` añade:

```ts
// Lo que se guarda en la base: todo salvo la apariencia.
export type StoredSettings = Omit<SettingsValues, "appearance">;
```

- `SettingsValues`, `RegionalSettings` y `SecuritySettings` no cambian. `minPasswordLength` sigue siendo el texto del campo.

`features/settings/constants.ts` añade:

- `SETTINGS_ID = "00000000-0000-4000-8000-000000000001"`.
- `DEFAULT_SETTINGS: StoredSettings`, con los valores que hoy tiene `defaultSettings`:

| Campo | Valor |
|---|---|
| `timeZone` | `America/Santiago` |
| `dateFormat` | `short` |
| `requireTwoFactor` | `true` |
| `minPasswordLength` | `"8"` |
| `idleTimeoutMinutes` | `30` |

- `data/settings.ts` se elimina. Nada más importa `defaultSettings`.

### Seed

`prisma/seed.ts` añade, después de los usuarios:

- `upsert` de `SETTINGS_ID` con todos los campos de `DEFAULT_SETTINGS` y `updated_at` a la fecha de ejecución, tanto al crear como al actualizar.
- Repetirlo restablece los valores por defecto, como con los roles de ejemplo.

### Esquema Zod

`features/settings/schemas.ts` usa Zod 4 y lo importan el cliente y el servidor:

| Campo | Regla |
|---|---|
| `regional.timeZone` | `z.enum` con las 4 zonas de `TIME_ZONE_OPTIONS` |
| `regional.dateFormat` | `z.enum` con `short`, `numeric` e `iso` |
| `security.requireTwoFactor` | `z.boolean()` |
| `security.minPasswordLength` | texto; válido según `getMinPasswordLengthError`, y se transforma a entero |
| `security.idleTimeoutMinutes` | uno de `15`, `30`, `60` y `240` |

- `settingsSchema` es un `z.strictObject` con `regional` y `security`, también estrictos.
- El largo mínimo usa los códigos `empty` y `outOfRange` de `MIN_PASSWORD_LENGTH_ERRORS`, con los mensajes del SPEC 09.
- `getSettingsFieldErrors` traduce el resultado de `safeParse` a `{ minPasswordLength?: MinPasswordLengthError }`.
- Un error en cualquier otro campo solo puede venir de una entrada manipulada. Da `formError` `"invalid"`.

### Consulta

`features/settings/queries.ts` importa `server-only` y `lib/db`, y exporta `getSettings(): Promise<StoredSettings>`:

- Lee la fila `SETTINGS_ID` con `select` explícito, sin `updated_at`.
- Sin fila, devuelve `DEFAULT_SETTINGS`.
- Un valor que no está en su unión o fuera de rango se sustituye por el de `DEFAULT_SETTINGS` para ese campo, como hace `readAppearance`.
- `min_password_length` se devuelve como texto (`8` → `"8"`).

### Acción

`features/settings/actions.ts` lleva `"use server"` y exporta `updateSettings(input: StoredSettings)`:

- La entrada pasa por `settingsSchema.safeParse` antes de consultar la base.
- Hace `upsert` de `SETTINGS_ID` con los cinco campos y `updated_at = now()`.
- El resultado es `{ ok: true, settings: StoredSettings }` o `{ ok: false, fieldErrors?, formError? }`.
- `formError` es `"invalid"` o `"server"`. El formulario los traduce:
  - `invalid`: "Algún ajuste no es válido. Recarga la página e inténtalo de nuevo.".
  - `server`: "No pudimos guardar los ajustes. Inténtalo de nuevo.".
- Un error de la base da `server` y se registra en el servidor sin los valores del formulario.
- Tras escribir, `revalidatePath("/settings")`.
- No compara con lo guardado: si dos pestañas guardan, gana la última.

### Diferencias con el frontend que siguen abiertas

| Frontend | Base |
|---|---|
| Apariencia (tema y acento) | No se guarda; sigue en `localStorage["crm:appearance:v1"]` |
| Notas "aún no se aplica" de Regional y Seguridad | Los valores se guardan, pero nadie los lee fuera de `/settings` |
| — | `updated_at` se guarda, pero no se muestra |

## Comportamiento

### Lectura y carga

- `app/settings/page.tsx` mantiene la miga, el título y el subtítulo del SPEC 09, y lee `getSettings()` dentro de `<Suspense>` tras `await connection()`, con "Cargando ajustes…" como respaldo.
- `SettingsForm` recibe `initialSettings: StoredSettings` y sigue mostrando "Cargando ajustes…" hasta conocer "hoy" y la apariencia guardada.
- Lo guardado de referencia es `{ appearance: readAppearance(), ...initialSettings }`.
- `npm run build` termina sin `DATABASE_URL`.

### Guardado

- La validación en el cliente usa `settingsSchema`. Los errores y "Revisa los campos marcados antes de guardar." son los del SPEC 09.
- Si solo cambió la apariencia, "Guardar cambios" la escribe en `localStorage` sin llamar al servidor, como hoy.
- Si cambió algún campo de Regional o Seguridad, "Guardar cambios" llama a `updateSettings` con `regional` y `security`:
  - Mientras espera, "Guardar cambios" muestra "Guardando…" y, con "Descartar", queda `disabled`.
  - Con `ok`, escribe la apariencia en `localStorage`, toma `settings` devuelto como referencia y muestra "Ajustes guardados.".
  - Sin `ok`, no escribe la apariencia, muestra el error del largo mínimo en su campo o el `formError` en un `Alert` `danger`, y conserva el borrador y su vista previa.
- Cambiar cualquier campo oculta el `Alert` de error y el aviso de guardado.

### Estado al navegar

- Al entrar por un enlace, la pantalla se reinicia con `useRouter().bfcacheId` como `key`: Regional y Seguridad vuelven a lo guardado en la base y Apariencia a lo guardado en `localStorage`.
- Con atrás y adelante se conserva el borrador, como en el SPEC 09.
- Al recargar, Regional y Seguridad muestran lo guardado.

### Fallos de la base

- Si la lectura falla, `app/settings/error.tsx` muestra "No pudimos cargar los ajustes." con "Reintentar", como `app/users/error.tsx`.
- Los mensajes de error no muestran detalles de la base ni la URL de conexión.

## Plan de implementación

Antes de escribir código de Next.js, leer la guía correspondiente en `node_modules/next/dist/docs/`, en particular las de Server Actions, `connection`, `revalidatePath` y Cache Components.
Las pruebas y la migración se hacen con `.env.ensayo`, comprobando antes que su host es el de la rama de ensayo de Neon. La principal se migra con `npx prisma migrate deploy` tras el merge.

1. **Migrar el esquema.** Añadir `settings` a `prisma/schema.prisma`, generar `7_settings/migration.sql`, aplicarlo con `migrate deploy` en la rama de ensayo y ejecutar `npx prisma generate`.
2. **Mover los valores por defecto.** `StoredSettings`, `SETTINGS_ID` y `DEFAULT_SETTINGS`; `settings-form.tsx` usa `DEFAULT_SETTINGS` y se elimina `data/settings.ts`. La pantalla funciona igual que antes.
3. **Actualizar el seed.** `upsert` de la fila en `prisma/seed.ts`. Ejecutarlo dos veces en la rama de ensayo.
4. **Crear el esquema.** `features/settings/schemas.ts` y `getSettingsFieldErrors`, y el formulario valida con él.
5. **Crear la consulta y conectar la página.** `features/settings/queries.ts`, `app/settings/page.tsx` con `Suspense` y `connection()`, `app/settings/error.tsx`, y `SettingsForm` con `initialSettings`. El guardado sigue siendo local.
6. **Crear el guardado.** `updateSettings` y `settings-form.tsx` llamándola, con espera, errores del servidor y todo o nada con la apariencia.
7. **Actualizar `CLAUDE.md`.** `/settings` lee y guarda en Neon. Añadir `7_settings`, la tabla `settings` de fila única, la retirada de `data/settings.ts`, la excepción de `lib/db` y `"use server"` para `features/settings`, y el aviso de que su acción no comprueba sesión. Es un archivo local, sin rastrear en git.

`features/settings` puede importar de `lib/db` solo en `queries.ts` y `actions.ts`, y solo `actions.ts` lleva `"use server"`.
`features/settings` sigue sin importar de otro dominio salvo `formatDate` de `features/tickets/utils`.
`prisma/seed.ts` importa `SETTINGS_ID` y `DEFAULT_SETTINGS` de `features/settings/constants`.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npm run build` termina sin errores con `DATABASE_URL` sin definir.
- [x] `npx prettier --check app components data features lib prisma` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `7_settings` está aplicada en la rama de ensayo de Neon.
- [x] Solo `features/users/{queries,actions}.ts`, `features/roles/{queries,actions}.ts`, `features/settings/{queries,actions}.ts` y `prisma/seed.ts` importan `lib/db` o `@prisma/client`. Solo los tres `actions.ts` contienen `"use server"`.
- [x] `data/settings.ts` no existe y nada importa `defaultSettings`.
- [x] Ningún archivo `.tsx` nuevo o cambiado contiene colores hexadecimales, `text-white`, `bg-white` ni estilos `dark:`.
- [x] Tras `npx prisma db seed`, `settings` tiene 1 fila con `id_settings = SETTINGS_ID` y los valores de `DEFAULT_SETTINGS`. Ejecutarlo otra vez deja 1 fila.
- [x] Con la tabla vacía, `/settings` muestra "Chile continental (America/Santiago)", el formato `short`, 2FA marcada, largo "8" y "30 min".
- [x] Antes de cargar, `/settings` muestra "Cargando ajustes…", sin errores de hidratación en consola.
- [x] Guardar zona "UTC", formato `iso`, 2FA desmarcada, largo "12" y "1 h" muestra "Ajustes guardados.". Al recargar, la pantalla muestra esos valores y la fila de `settings` tiene `UTC`, `iso`, `false`, `12` y `60`.
- [x] Tras guardarlos, entrar a `/settings` desde el menú muestra los valores guardados, no los de `DEFAULT_SETTINGS`.
- [x] Cambiar solo el tema a "Oscuro" y guardar no envía ninguna petición de Server Action y deja `{"theme":"dark",…}` en `crm:appearance:v1`.
- [x] Llamar a `updateSettings` con largo `"16"` devuelve `fieldErrors.minPasswordLength = "outOfRange"` y la base no cambia.
- [x] Llamar a `updateSettings` con `timeZone: "Europe/Madrid"` o con un campo extra devuelve `formError: "invalid"` y la base no cambia.
- [x] Con la base caída tras cargar, cambiar el tema y la zona horaria y guardar muestra "No pudimos guardar los ajustes. Inténtalo de nuevo.", conserva el borrador y la vista previa, y `crm:appearance:v1` no cambia.
- [x] Con `DATABASE_URL` apuntando a un host inexistente, `/settings` muestra "No pudimos cargar los ajustes." con "Reintentar", sin la URL.
- [x] Con un valor `time_zone = 'X'` escrito a mano en la fila, `/settings` muestra "Chile continental (America/Santiago)" sin errores.
- [x] La regla de 12 caracteres de `/users/new` no cambia y las fechas de las demás pantallas siguen como "27 nov 2026" con cualquier ajuste guardado.
- [x] El login con `martin.vidal@example.com`, `crm-demo-2026` y `123456` sigue llevando a `/dashboard`.
- [x] Con Playwright, `/settings` no tiene errores en consola ni desborda en horizontal a 1440 px y 390 px, en claro y en oscuro.

## Decisiones

- **Sí:** tabla `settings` con una fila y columnas tipadas. Tipos y valores por defecto en la base, y una lectura simple; lo eligió el usuario.
- **No:** tabla clave-valor. Todos los valores serían texto, sin tipos en la base.
- **No:** una columna JSONB. Sin garantías en la base; todo lo validaría Zod.
- **Sí:** `id_settings` UUID fijo (`SETTINGS_ID`), sin `gen_random_uuid()`. Sigue la convención de UUID del esquema y evita una segunda fila; lo eligió el usuario.
- **No:** `id SmallInt = 1` con `CHECK`. Rompe la convención de UUID y Prisma no gestiona el `CHECK`.
- **Sí:** la apariencia sigue en `localStorage`. El script de `<head>` la necesita antes de pintar y sin sesión real no se sabe de qué usuario es; lo eligió el usuario.
- **No:** apariencia global o por usuario en la base. Obligaría a sincronizarla con `localStorage` para evitar el parpadeo.
- **Sí:** solo guardar, sin aplicar las políticas ni el formato regional. Aplicarlos toca las fechas de toda la app y las reglas de usuarios; lo eligió el usuario.
- **Sí:** `DEFAULT_SETTINGS` en `constants.ts` y retirar `data/settings.ts`. Los usan la consulta, el seed y el formulario, y `data/` se retira al conectar la base; lo eligió el usuario.
- **Sí:** sin fila, la consulta devuelve los valores por defecto y el guardado hace `upsert`. Una base sin seed no rompe `/settings`; lo eligió el usuario.
- **No:** fila obligatoria creada por la migración. Una base sin ella mostraría error en vez de los valores por defecto.
- **Sí:** guardado todo o nada. Si falla el servidor, tampoco se guarda la apariencia y la pantalla no queda medio guardada; lo eligió el usuario.
- **No:** dos botones de guardar. Cambia el diseño del SPEC 09.
- **Sí:** sin llamar al servidor si solo cambió la apariencia. No hay nada que guardar en la base.
- **Sí:** `updated_at` sin mostrarlo. Sirve para depurar; sin sesión no hay "por quién"; lo eligió el usuario.
- **Sí:** gana el último guardado. Un solo administrador y pocos campos, todos visibles; lo eligió el usuario.
- **No:** control optimista con `updated_at`. Más estados y mensajes para un caso raro.
- **Sí:** el seed restablece los valores por defecto. Repetirlo deja un estado conocido, como con los roles; lo eligió el usuario.
- **Sí:** `SmallInt` para largo mínimo y cierre, y `VarChar` validado con `z.enum` para zona y formato. El formulario sigue con el texto del SPEC 09; lo eligió el usuario.
- **No:** enums de Postgres. Añadir una opción exigiría migrar, y valores como `America/Santiago` no son identificadores válidos para Prisma.
- **Sí:** la consulta sustituye por campo los valores inválidos de la base. Un dato editado a mano no rompe la pantalla.
- **Sí:** lectura dinámica con `Suspense` y `connection()`, sin `"use cache"`. Mismo motivo que el SPEC 12: la build no necesita la base.
- **Sí:** solo local y preview, sin comprobar sesión. Mismo criterio que el SPEC 12.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| La Server Action acepta llamadas de cualquiera y cambia las políticas guardadas. | No desplegar en un dominio público hasta el spec de autenticación. Lo dicen este spec y `CLAUDE.md`. Las políticas aún no se aplican. |
| La migración se aplica por error a la rama principal de Neon. | Usar `.env.ensayo` y comprobar su host antes de `migrate deploy`. |
| Repetir el seed borra los ajustes guardados desde la app. | Es el comportamiento elegido; queda escrito en este spec y en `CLAUDE.md`. |
| Se crea una segunda fila de `settings`. | La columna no tiene valor por defecto y solo `actions.ts` y el seed escriben, siempre con `SETTINGS_ID`. |
| La apariencia se guarda y el servidor falla, y la pantalla queda medio guardada. | La apariencia se escribe solo después de `ok`. |
| Una lectura de Prisma fuera de `Suspense` rompe el prerender con `cacheComponents`. | `connection()` antes de leer; compilar sin `DATABASE_URL` al cerrar el paso 5. |
| Las notas "aún no se aplica" se olvidan y se cree que las políticas funcionan. | Las notas del SPEC 09 se mantienen sin cambios. |

## Qué **no** está en este spec

- Aplicar zona horaria, formato de fecha y políticas de seguridad.
- Apariencia en la base.
- Mostrar la última modificación.
- Control de concurrencia.
- Autenticación real y comprobación de sesión en la acción.
- Ajustes nuevos y "Restablecer valores por defecto".
- Despliegue en producción pública.

Cada uno de estos puntos, si se aborda, va en su propio spec.
