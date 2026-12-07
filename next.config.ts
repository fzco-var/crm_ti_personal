import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

// Cabeceras de seguridad de todas las respuestas, también de los
// estáticos y de las rutas que el `matcher` de `proxy.ts` excluye.
const SECURITY_HEADERS = [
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
