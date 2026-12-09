import type { Tone } from "@/components/tone";

// Por fuerza, de 0 a 4. El nivel 0 es una contraseña vacía y no lleva tono.
export const PASSWORD_STRENGTH_LEVELS: { label: string; tone: Tone | null }[] =
  [
    { label: "Escribe una contraseña", tone: null },
    { label: "Débil", tone: "red" },
    { label: "Regular", tone: "amber" },
    { label: "Buena", tone: "blue" },
    { label: "Fuerte", tone: "green" },
  ];

// El largo mínimo es el de la política de Seguridad (`/settings`).
// Limita el coste de scrypt ante entradas enormes.
export const PASSWORD_MAX_LENGTH = 128;

// Una contraseña temporal sin cambiar deja de servir a las 72 horas.
export const TEMPORARY_PASSWORD_MAX_AGE_HOURS = 72;

// Largos de las columnas de `users`.
export const NAME_MAX_LENGTH = 30;
export const EMAIL_MAX_LENGTH = 255;
