import { z } from "zod";
import { getPasswordSchema } from "@/features/users/schemas";

// Esquemas de `/account`, compartidos con sus formularios. El mensaje de cada
// comprobación es un código de error; los textos están en `utils.ts`.

/** Una contraseña desmesurada no llega a scrypt, como en el login. */
export const CURRENT_PASSWORD_MAX_LENGTH = 1024;

/** El id de una sesión propia, para "Cerrar". */
export const sessionIdSchema = z.uuid("invalid");

/** El id de un dispositivo de confianza propio, para "Revocar". */
export const trustedDeviceIdSchema = z.uuid("invalid");

/** Un código desmesurado no se compara, como en el login. */
const CODE_MAX_LENGTH = 20;

/** Fase 1 de "Cambiar de teléfono": el código actual, TOTP o de respaldo. */
export const currentCodeSchema = z.strictObject({
  mode: z.enum(["totp", "backup"]),
  code: z.string().max(CODE_MAX_LENGTH),
});

/** Fase 2: el código del teléfono nuevo. */
export const newPhoneCodeSchema = z.strictObject({
  code: z.string().max(CODE_MAX_LENGTH),
});

/** `minLength` es el largo mínimo de la política de Seguridad (de 8 a 15). */
export function getChangePasswordSchema(minLength: number) {
  return z.strictObject({
    currentPassword: z
      .string()
      .min(1, "empty")
      .max(CURRENT_PASSWORD_MAX_LENGTH, "tooLong"),
    newPassword: getPasswordSchema(minLength),
  });
}
