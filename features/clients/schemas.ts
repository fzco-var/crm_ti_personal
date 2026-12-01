import { z } from "zod";
import {
  CLIENT_MAX_LENGTH,
  CLIENT_ROLES,
  PHONE_PREFIXES,
  REGIONS,
} from "@/features/clients/constants";
import type {
  ClientFormValues,
  ClientRole,
} from "@/features/clients/types/client";
import {
  getPhoneDigits,
  getPhonePrefix,
  isValidEmail,
} from "@/features/clients/utils";

// Esquemas compartidos por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error, que los formularios traducen a texto.

export type ClientFieldError = "empty" | "invalid" | "tooLong";

const CLIENT_ROLE_VALUES = CLIENT_ROLES.map(({ value }) => value) as [
  ClientRole,
  ...ClientRole[],
];
const PHONE_PREFIX_VALUES = PHONE_PREFIXES.map(({ value }) => value) as [
  string,
  ...string[],
];

function requiredText(maxLength: number) {
  return z.string().trim().min(1, "empty").max(maxLength, "tooLong");
}

function optionalText(maxLength: number) {
  return z.string().trim().max(maxLength, "tooLong");
}

const clientFieldsShape = {
  firstName: requiredText(CLIENT_MAX_LENGTH.firstName),
  lastName: requiredText(CLIENT_MAX_LENGTH.lastName),
  company: requiredText(CLIENT_MAX_LENGTH.company),
  phonePrefix: z.enum(PHONE_PREFIX_VALUES, "invalid"),
  // Se guarda solo con dígitos; el largo depende del prefijo (ver abajo).
  phone: z.string().transform(getPhoneDigits).pipe(z.string().min(1, "empty")),
  email: requiredText(CLIENT_MAX_LENGTH.email).refine(isValidEmail, "invalid"),
  street: requiredText(CLIENT_MAX_LENGTH.street),
  unit: optionalText(CLIENT_MAX_LENGTH.unit),
  city: requiredText(CLIENT_MAX_LENGTH.city),
  region: z.enum(REGIONS, "empty"),
  role: z.enum(CLIENT_ROLE_VALUES, "empty"),
  notes: optionalText(CLIENT_MAX_LENGTH.notes),
};

type PhoneValues = { phonePrefix: string; phone: string };

/**
 * El teléfono tiene exactamente los dígitos de su prefijo. `when` la ejecuta
 * aunque fallen otros campos, para mostrar todos los errores a la vez. Se
 * salta si el prefijo o el teléfono ya tienen error, o si hay un error en la
 * raíz (sin `path`: claves desconocidas o un valor que no es objeto).
 */
function withPhoneLength<T extends z.ZodType<PhoneValues>>(schema: T) {
  return schema.refine(
    ({ phonePrefix, phone }) =>
      phone.length === getPhonePrefix(phonePrefix).digits,
    {
      message: "invalid",
      path: ["phone"],
      when: ({ issues }) =>
        issues.every(
          ({ path }) =>
            path !== undefined &&
            path.length > 0 &&
            path[0] !== "phone" &&
            path[0] !== "phonePrefix",
        ),
    },
  );
}

export const clientIdSchema = z.uuid("invalid");

export const clientFieldsSchema = withPhoneLength(
  z.strictObject(clientFieldsShape),
);

export const createClientSchema = withPhoneLength(
  z.strictObject({ ...clientFieldsShape, createAnother: z.boolean() }),
);

export const updateClientSchema = withPhoneLength(
  z.strictObject({ id: clientIdSchema, ...clientFieldsShape }),
);

export type ClientFields = z.output<typeof clientFieldsSchema>;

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

export type ClientFieldErrors = Partial<
  Record<keyof ClientFormValues, ClientFieldError>
>;

/** Errores de los 12 campos según el esquema, como códigos. */
export function getClientFieldErrors(
  values: ClientFormValues,
): ClientFieldErrors {
  const result = clientFieldsSchema.safeParse(values);
  if (result.success) return {};
  return getIssueCodes(result.error) as ClientFieldErrors;
}
