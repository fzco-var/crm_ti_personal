import { z } from "zod";
import {
  EMAIL_MAX_LENGTH,
  NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
} from "@/features/users/constants";

// Esquemas compartidos por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error, que los formularios traducen a texto.

export const USERNAME_PATTERN = /^[a-z0-9._]{3,24}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const nameSchema = z
  .string()
  .trim()
  .min(1, "empty")
  .max(NAME_MAX_LENGTH, "tooLong");

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "empty")
  .regex(USERNAME_PATTERN, "invalid");

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "empty")
  .max(EMAIL_MAX_LENGTH, "tooLong")
  .regex(EMAIL_PATTERN, "invalid");

/** `minLength` es el largo mínimo de la política de Seguridad (de 8 a 15). */
export function getPasswordSchema(minLength: number) {
  return z
    .string()
    .min(1, "empty")
    .min(minLength, "tooShort")
    .max(PASSWORD_MAX_LENGTH, "tooLong");
}

export const userIdSchema = z.uuid("invalid");

export const userFieldsSchema = z.strictObject({
  firstName: nameSchema,
  lastName: nameSchema,
  username: usernameSchema,
  email: emailSchema,
  roleId: z.uuid("invalid"),
});

export function getCreateUserSchema(minPasswordLength: number) {
  return z.strictObject({
    ...userFieldsSchema.shape,
    password: getPasswordSchema(minPasswordLength),
  });
}

export function getUpdateUserSchema(minPasswordLength: number) {
  return z.strictObject({
    id: userIdSchema,
    ...userFieldsSchema.shape,
    temporaryPassword: getPasswordSchema(minPasswordLength).optional(),
  });
}

/** El id y la contraseña temporal de "Restablecer 2FA". */
export function getResetTwoFactorSchema(minPasswordLength: number) {
  return z.strictObject({
    id: userIdSchema,
    temporaryPassword: getPasswordSchema(minPasswordLength),
  });
}

/** El código del primer error de cada campo de primer nivel. */
export function getIssueCodes(error: z.ZodError): Record<string, string> {
  const codes: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !(field in codes)) {
      codes[field] = issue.message;
    }
  }
  return codes;
}
