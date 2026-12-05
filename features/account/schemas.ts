import { z } from "zod";
import { getPasswordSchema } from "@/features/users/schemas";

// Esquemas de `/account`, compartidos con sus formularios. El mensaje de cada
// comprobación es un código de error; los textos están en `utils.ts`.

/** Una contraseña desmesurada no llega a scrypt, como en el login. */
export const CURRENT_PASSWORD_MAX_LENGTH = 1024;

/** El id de una sesión propia, para "Cerrar". */
export const sessionIdSchema = z.uuid("invalid");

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
