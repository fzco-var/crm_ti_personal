import { z } from "zod";
import {
  DATE_FORMAT_OPTIONS,
  IDLE_TIMEOUT_OPTIONS,
  TIME_ZONE_OPTIONS,
} from "@/features/settings/constants";
import {
  getMinPasswordLengthError,
  type MinPasswordLengthError,
} from "@/features/settings/utils";

// Esquema compartido por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error: el largo mínimo usa los de
// `MIN_PASSWORD_LENGTH_ERRORS`, y el resto, "invalid", que solo puede venir de
// una entrada manipulada.

/** Texto del campo, válido según `getMinPasswordLengthError`; sale como entero. */
const minPasswordLengthSchema = z
  .string("invalid")
  .superRefine((text, ctx) => {
    const code = getMinPasswordLengthError(text);
    if (code) ctx.addIssue({ code: "custom", message: code, input: text });
  })
  .transform(Number);

export const settingsSchema = z.strictObject(
  {
    regional: z.strictObject(
      {
        timeZone: z.enum(
          TIME_ZONE_OPTIONS.map((option) => option.value),
          "invalid",
        ),
        dateFormat: z.enum(DATE_FORMAT_OPTIONS, "invalid"),
      },
      "invalid",
    ),
    security: z.strictObject(
      {
        requireTwoFactor: z.boolean("invalid"),
        minPasswordLength: minPasswordLengthSchema,
        idleTimeoutMinutes: z.literal(
          IDLE_TIMEOUT_OPTIONS.map((option) => option.value),
          "invalid",
        ),
      },
      "invalid",
    ),
  },
  "invalid",
);

export interface SettingsFieldErrors {
  minPasswordLength?: MinPasswordLengthError;
}

function isMinPasswordLengthIssue(issue: z.core.$ZodIssue) {
  return (
    issue.path.length === 2 &&
    issue.path[0] === "security" &&
    issue.path[1] === "minPasswordLength" &&
    issue.code === "custom"
  );
}

/** El código del error del largo mínimo, el único campo que se puede equivocar. */
export function getSettingsFieldErrors(
  result: z.ZodSafeParseResult<unknown>,
): SettingsFieldErrors {
  if (result.success) return {};
  const issue = result.error.issues.find(isMinPasswordLengthIssue);
  return issue
    ? { minPasswordLength: issue.message as MinPasswordLengthError }
    : {};
}

/** Si algún error no es del largo mínimo: solo pasa con una entrada manipulada. */
export function hasInvalidSettings(result: z.ZodSafeParseResult<unknown>) {
  return (
    !result.success &&
    result.error.issues.some((issue) => !isMinPasswordLengthIssue(issue))
  );
}
