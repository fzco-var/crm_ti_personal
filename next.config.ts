import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";
const isDev = process.env.NODE_ENV === "development";

// CSP estática, sin nonce: Partial Prerender (`cacheComponents`) no es
// compatible con nonces, y Next pinta scripts en línea que cambian por página.
// Todo se sirve desde el propio origen: un recurso de otro origen exige
// ampliar estas directivas.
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

// Cabeceras de seguridad de todas las respuestas, también de los
// estáticos y de las rutas que el `matcher` de `proxy.ts` excluye.
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP_DIRECTIVES.join("; ") },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Solo en producción y sin `preload`: en local se usa http://localhost.
  ...(isProduction
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  experimental: {
    agentFeedback: true,
  },
  // Sin esto, `next dev` escribe en la terminal los argumentos de cada
  // Server Action, incluidos correos, contraseñas y códigos 2FA del login.
  logging: {
    serverFunctions: false,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
