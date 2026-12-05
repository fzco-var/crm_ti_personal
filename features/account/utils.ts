import { CURRENT_PASSWORD_MAX_LENGTH } from "@/features/account/schemas";
import type { ChangePasswordField } from "@/features/account/types/account";
import { getPasswordError } from "@/features/users/utils";

/** "Cerramos 1 sesión." o "Cerramos N sesiones.". */
export function getClosedSessionsText(closed: number) {
  return closed === 1 ? "Cerramos 1 sesión." : `Cerramos ${closed} sesiones.`;
}

/**
 * Los errores de "Cambiar contraseña" en texto, con los valores que se
 * enviaron. Los usan el formulario y `changePassword`.
 */
export function getChangePasswordErrors(
  values: { currentPassword: string; newPassword: string },
  minLength: number,
): Partial<Record<ChangePasswordField, string>> {
  const errors: Partial<Record<ChangePasswordField, string>> = {};
  if (!values.currentPassword) {
    errors.currentPassword = "Escribe tu contraseña actual.";
  } else if (values.currentPassword.length > CURRENT_PASSWORD_MAX_LENGTH) {
    errors.currentPassword = "La contraseña actual no es correcta.";
  }
  switch (getPasswordError(values.newPassword, minLength)) {
    case "empty":
      errors.newPassword = "Escribe o genera una contraseña.";
      break;
    case "tooShort":
      errors.newPassword = `Tiene ${values.newPassword.length} caracteres; necesita al menos ${minLength}.`;
      break;
    case "tooLong":
      errors.newPassword = "Máximo 128 caracteres.";
      break;
  }
  return errors;
}
