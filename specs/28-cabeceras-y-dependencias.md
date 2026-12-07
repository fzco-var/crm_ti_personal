# SPEC 28 — Cabeceras de seguridad, `matcher` del proxy y dependencias

> **Estado:** Implementado
> **Depende de:** SPEC 21, SPEC 22, SPEC 25
> **Fecha:** 2026-12-07
> **Objetivo:** Que todas las respuestas del CRM lleven cabeceras de seguridad (CSP compatible con Partial Prerender, anti-clickjacking, HSTS en producción), que el proxy cubra también las rutas con punto y que `npm audit` quede sin los avisos que tienen arreglo.

## Por qué existe este spec

La auditoría de seguridad del 2026-12-05 (`security/auditoria-seguridad-2026-12-05.md`) dejó tres hallazgos para este spec:

- **Hallazgo 7 (media):** las respuestas no llevan `Content-Security-Policy`, `X-Frame-Options`, `Strict-Transport-Security`, `X-Content-Type-Options` ni `Referrer-Policy`. Otra web puede cargar el CRM en un `iframe` invisible y hacer pulsar "Eliminar" o "Restablecer 2FA" (clickjacking). Sin CSP, un XSS futuro no tiene una segunda barrera.
- **Hallazgo 11 (informativo):** el `matcher` de `proxy.ts` excluye toda ruta cuyo último segmento tenga un punto (`/clients/a.b`). Hoy no hay riesgo, porque cada consulta y cada acción comprueban la sesión, pero es una defensa en profundidad que falta.
- **Hallazgo 12 (informativo):** `npm audit` informa de 5 avisos (1 crítico, 3 altos, 1 bajo), todos en herramientas de desarrollo.

Es el último de los cuatro specs de la auditoría (SPEC 25: permisos; SPEC 26: login; SPEC 27: contraseñas).

### Por qué la CSP no usa nonce

La guía de Next (`node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md`) dice que una CSP con nonce exige renderizar cada página en la petición y que **Partial Prerender no es compatible con nonces**: los scripts del armazón estático no tienen el nonce. Con `cacheComponents`, casi todas las rutas del CRM son ◐. Además, Next pinta scripts en línea propios (el payload RSC), que cambian en cada página, así que una lista de hashes tampoco sirve. Por eso `script-src` lleva `'unsafe-inline'`: la CSP no frena un script en línea inyectado, pero sí el clickjacking, los scripts y recursos de otros orígenes, `<object>`, `<base>` y los formularios que envían a otro sitio.

## Alcance

**Incluye:**

- `async headers()` en `next.config.ts`, para todas las rutas (`source: "/:path*"`), con:
  - `Content-Security-Policy` estática (ver "Modelo de datos").
  - `X-Frame-Options: DENY`.
  - `X-Content-Type-Options: nosniff`.
  - `Referrer-Policy: strict-origin-when-cross-origin`.
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains`, solo con `NODE_ENV === "production"`.
- `poweredByHeader: false` en `next.config.ts`: sin `X-Powered-By: Next.js`.
- `matcher` de `proxy.ts`: deja de excluir toda ruta con punto y excluye solo las extensiones de archivos estáticos.
- Borrar los SVG de ejemplo de `public/` (`file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg`), que nada usa.
- `npm audit fix` sin `--force`: corrige `cross-spawn` y `minimatch`.
- Actualizar `CLAUDE.md`.

**Fuera de alcance:**

- CSP con nonce o con `strict-dynamic`, y quitar `cacheComponents` o Partial Prerender.
- SRI experimental (`experimental.sri`).
- `Content-Security-Policy-Report-Only` y un endpoint de informes (`report-to`).
- `Permissions-Policy`.
- `upgrade-insecure-requests` (ver "Decisiones").
- HSTS `preload`.
- `npm audit fix --force`, Prisma 8 y subir `prisma`, `@prisma/client` o `@prisma/adapter-pg` de 7.10.1.
- Actualizaciones menores que `npm audit` no pide (`next` 16.5.1, `react` 19.3.1, `eslint` 10, `tailwindcss` 4.3.5…).
- Cambios en `APPEARANCE_SCRIPT` o en los estilos en línea (`style=`) de los componentes.
- Despliegue en producción.

## Modelo de datos

Este spec no introduce estructuras de datos, tablas ni migraciones. Solo cambia configuración.

### Cabeceras (`next.config.ts`)

La CSP se arma en `next.config.ts` a partir de una lista de directivas unidas con `; `, sin saltos de línea:

```ts
const isDev = process.env.NODE_ENV === "development";

const CSP_DIRECTIVES = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`, // APPEARANCE_SCRIPT y los scripts en línea de Next; eval solo para el depurador de React en dev
  "style-src 'self' 'unsafe-inline'", // atributos style= y estilos en línea de Next
  "img-src 'self' data: blob:", // QR de /login/setup (data URL de QRCode.toDataURL)
  "font-src 'self'", // next/font sirve Manrope y JetBrains Mono desde el propio origen
  "connect-src 'self'", // Server Actions, RSC y, en dev, el WebSocket de HMR
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];
```

| Cabecera | Valor | Entorno |
|---|---|---|
| `Content-Security-Policy` | `CSP_DIRECTIVES.join("; ")` | siempre (con `'unsafe-eval'` solo en desarrollo) |
| `X-Frame-Options` | `DENY` | siempre |
| `X-Content-Type-Options` | `nosniff` | siempre |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | siempre |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | solo `NODE_ENV === "production"` |

- Las cabeceras viven en `next.config.ts`, sin archivo nuevo. `proxy.ts` no escribe cabeceras de seguridad.
- El CRM no carga nada de otro origen: no hay CDN, analítica ni fuentes externas (`next/font/google` descarga las fuentes al compilar).

### `matcher` (`proxy.ts`)

```ts
export const config = {
  // Todo salvo los estáticos de Next, el favicon y los archivos estáticos por extensión.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpe?g|gif|webp|avif|ico|txt|xml|webmanifest|woff2?|map)$).*)",
  ],
};
```

- `/clients/a.b` pasa por el proxy: sin sesión lleva a `/login?next=%2Fclients%2Fa.b`, como cualquier ruta del CRM.
- Una ruta con una de esas extensiones sigue sin pasar por el proxy. Si algún día se añade a `app/` una ruta cuyo último segmento termine en una de ellas, tiene que comprobar la sesión por sí misma.

## Plan de implementación

Antes de escribir código de Next.js, leer en `node_modules/next/dist/docs/` la guía de CSP (`01-app/02-guides/content-security-policy.md`), la de `headers` en `next.config.js` y la del `matcher` de Proxy.

1. **Dependencias.** `npm audit fix` sin `--force`. Comprobar que `prisma`, `@prisma/client` y `@prisma/adapter-pg` siguen en 7.10.1, que `npm audit` solo informa de `effect`, `@prisma/config` y `prisma`, y que `npm run build`, `npm run lint` y `npx prisma validate` terminan sin errores.
2. **`public/`.** Borrar los cinco SVG de ejemplo tras comprobar con una búsqueda que nada los referencia.
3. **Cabeceras sin CSP.** `poweredByHeader: false` y `async headers()` con `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` y, solo en producción, `Strict-Transport-Security`. Comprobar con `curl -I` en `npm run dev`.
4. **CSP.** `CSP_DIRECTIVES` y la cabecera `Content-Security-Policy`. Comprobar con Playwright en `npm run dev` y en `npm run build && npm start` que no hay violaciones de CSP en la consola en `/login`, `/login/setup`, `/dashboard`, `/settings` y `/account`.
5. **`matcher`.** Cambiar el `matcher` de `proxy.ts`. Comprobar sin sesión `/clients/a.b`, `/favicon.ico` y un archivo de `/_next/static`.
6. **Actualizar `CLAUDE.md`.** Las cabeceras y dónde se definen, por qué la CSP lleva `'unsafe-inline'` (PPR), que un recurso de otro origen exige ampliar la CSP, el `matcher` nuevo y la regla para rutas con extensión de estático, `poweredByHeader: false` y el aviso de `effect` aceptado hasta que Prisma 7 lo corrija.

## Criterios de aceptación

- [x] `npm run build`, `npm run lint` y `npx tsc --noEmit` terminan sin errores.
- [x] `npx prettier --check app components data features lib prisma proxy.ts next.config.ts` termina sin errores.
- [x] `npx prisma validate` termina sin errores y `npm ls prisma @prisma/client @prisma/adapter-pg` muestra 7.10.1 en los tres.
- [x] `npm audit` ya no informa de `cross-spawn` ni de `minimatch`; solo quedan `effect`, `@prisma/config` y `prisma`.
- [x] `public/` ya no contiene `file.svg`, `globe.svg`, `next.svg`, `vercel.svg` ni `window.svg`, y ningún archivo los referencia.
- [x] Con `npm run build && npm start`, `curl -I http://localhost:3000/login` muestra `Content-Security-Policy` con `frame-ancestors 'none'` y sin `'unsafe-eval'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` y `Strict-Transport-Security: max-age=63072000; includeSubDomains`, y no muestra `X-Powered-By`.
- [x] Con `npm run dev`, `curl -I http://localhost:3000/login` muestra la CSP con `'unsafe-eval'` y no muestra `Strict-Transport-Security`.
- [x] Un archivo de `/_next/static/` también lleva `X-Content-Type-Options: nosniff`.
- [x] Con Playwright, en `npm run dev` y en `npm start`, `/login`, `/login/setup` (con el QR visible), `/dashboard`, `/settings` y `/account` no tienen errores de CSP en la consola.
- [x] Con el tema oscuro guardado en `/settings`, recargar `/dashboard` lo pinta oscuro desde el primer cuadro (`APPEARANCE_SCRIPT` se ejecuta con la CSP).
- [x] Las fuentes Manrope y JetBrains Mono cargan (sin errores de `font-src`).
- [x] Iniciar sesión, guardar un cliente (Server Action) y cerrar sesión funcionan con la CSP en `npm start`.
- [x] "Descargar .txt" de los códigos de respaldo descarga `crm-ti-codigos-de-respaldo.txt` con la CSP.
- [x] Una página HTML local con `<iframe src="http://localhost:3000/login">` no muestra el CRM (el navegador lo bloquea).
- [x] Sin sesión, `GET /clients/a.b` responde una redirección a `/login?next=%2Fclients%2Fa.b`.
- [x] Sin sesión, `/favicon.ico` y un archivo de `/_next/static/` responden 200 sin redirigir.
- [x] Con sesión, `/clients/a.b` muestra el aviso de contacto no encontrado, sin error.

## Decisiones

- **Sí:** CSP estática en `next.config.ts` con `'unsafe-inline'` en `script-src`; lo eligió el usuario. Es la única compatible con `cacheComponents` y Partial Prerender, y aun así frena clickjacking, recursos de otros orígenes, `<object>`, `<base>` y formularios externos.
- **No:** CSP con nonce desde `proxy.ts`. Obliga a renderizar todo en la petición y a perder Partial Prerender: un cambio de arquitectura y de rendimiento mayor que el hallazgo.
- **No:** hashes de los scripts en línea. Next pinta scripts en línea que cambian por página; solo `APPEARANCE_SCRIPT` es fijo.
- **No:** SRI experimental. Es experimental y no cubre los scripts en línea, que son el problema.
- **No:** empezar con `Content-Security-Policy-Report-Only`. No hay endpoint para recibir informes ni despliegue en producción; las pruebas con Playwright cubren las pantallas.
- **Sí:** `'unsafe-eval'` solo en desarrollo. Lo pide React para reconstruir las pilas de error del servidor; en producción no hace falta.
- **Sí:** las cabeceras en `next.config.ts` y no en `proxy.ts`. Se aplican a todas las respuestas, también a los estáticos y a las rutas que el `matcher` excluye.
- **Sí:** `X-Frame-Options: DENY` además de `frame-ancestors 'none'`. Cubre navegadores antiguos sin `frame-ancestors`.
- **Sí:** HSTS solo en producción y sin `preload`; lo eligió el usuario. En desarrollo se usa `http://localhost`, y `preload` es difícil de deshacer.
- **Sí:** `poweredByHeader: false`; lo eligió el usuario. No anuncia Next.js.
- **No:** `upgrade-insecure-requests`. Todos los recursos son del propio origen y HSTS ya fuerza HTTPS en producción; además rompería probar `npm start` en `http://localhost` en algunos navegadores.
- **No:** `Permissions-Policy`. El usuario no la eligió; el CRM no usa cámara, micrófono ni ubicación.
- **Sí:** el `matcher` excluye solo extensiones de archivos estáticos; lo eligió el usuario. Las rutas con punto pasan por el proxy, y los estáticos siguen sin consultar la base en cada petición.
- **No:** solo documentar el hallazgo 11. Era la recomendación de la auditoría, pero cambiar el `matcher` es barato y cierra el hueco.
- **Sí:** borrar los SVG de ejemplo de `public/`; lo eligió el usuario. Nada los usa.
- **Sí:** `npm audit fix` sin `--force`; lo eligió el usuario. `--force` instalaría `prisma@6.12.0`, que rompe el proyecto.
- **Sí:** aceptar el aviso de `effect` (por `prisma` → `@prisma/config`). Está en la CLI de desarrollo, no llega al servidor de la app, y 7.10.1 es la última versión de Prisma 7; Prisma 8 todavía es RC.
- **No:** subir de paso `next`, `react`, `eslint` u otras dependencias. No las pide `npm audit` y merecen su propia revisión.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| La CSP bloquea algo que hoy funciona (QR, fuentes, script de apariencia, HMR, Server Actions). | Criterios de aceptación con Playwright en desarrollo y en `npm start` sobre las pantallas que usan cada cosa. |
| `'unsafe-inline'` en `script-src` deja pasar un XSS en línea. | Se acepta: React escapa el contenido y la auditoría no encontró XSS. La CSP sigue frenando scripts de otros orígenes y el clickjacking. |
| Una dependencia o función futura carga recursos de otro origen (analítica, CDN, imágenes externas) y la CSP la bloquea en silencio. | `CLAUDE.md` dice que un recurso de otro origen exige ampliar `CSP_DIRECTIVES`. |
| El `matcher` nuevo hace pasar por el proxy (y consultar la base) rutas con punto que antes no. | Solo afecta a rutas que no son estáticos; los estáticos por extensión siguen excluidos. |
| `npm audit fix` cambia versiones de otras dependencias en `package-lock.json`. | Sin `--force` solo aplica rangos compatibles. Se comprueban build, lint, `prisma validate` y que Prisma sigue en 7.10.1. |
| HSTS en `npm start` local se envía sobre HTTP. | Los navegadores ignoran HSTS recibido por HTTP: no afecta a `localhost`. |
| El aviso de `effect` sigue en `npm audit`. | Aceptado y documentado; se revisa al pasar a Prisma 8 en su propio spec. |

## Qué **no** está en este spec

- CSP con nonce, `strict-dynamic`, SRI o modo Report-Only.
- `Permissions-Policy`, `upgrade-insecure-requests` y HSTS `preload`.
- Quitar `cacheComponents` o Partial Prerender.
- `npm audit fix --force`, Prisma 8 y actualizaciones que `npm audit` no pide.
- Cambios en `APPEARANCE_SCRIPT` o en los estilos en línea.
- Despliegue en producción.

Cada uno de estos puntos, si se aborda, va en su propio spec.
