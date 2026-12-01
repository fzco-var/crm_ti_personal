import { CLIENT_MAX_LENGTH } from "@/features/clients/constants";
import type {
  ClientFieldError,
  ClientFieldErrors,
} from "@/features/clients/schemas";
import type { Client, ClientFormValues } from "@/features/clients/types/client";

export type ClientFormErrors = Partial<Record<keyof ClientFormValues, string>>;

/** Textos de vacío y formato de cada campo; el largo máximo es común. */
export type ClientErrorMessages = Partial<
  Record<keyof ClientFormValues, Partial<Record<ClientFieldError, string>>>
>;

/** Traduce los códigos del esquema (o del servidor) a textos. */
export function translateClientErrors(
  codes: ClientFieldErrors,
  messages: ClientErrorMessages,
): ClientFormErrors {
  const errors: ClientFormErrors = {};
  for (const [field, code] of Object.entries(codes) as [
    keyof ClientFormValues,
    ClientFieldError,
  ][]) {
    const message =
      code === "tooLong" && field in CLIENT_MAX_LENGTH
        ? `Máximo ${CLIENT_MAX_LENGTH[field as keyof typeof CLIENT_MAX_LENGTH]} caracteres.`
        : (messages[field]?.[code] ?? messages[field]?.empty);
    if (message) errors[field] = message;
  }
  return errors;
}

// Lo que respondió el servidor, junto con los valores que se le enviaron.
export interface ClientServerResult {
  submitted: ClientFormValues;
  fieldErrors: ClientFieldErrors;
  formError: string;
}

/** Un error del servidor se muestra mientras su campo siga con el valor enviado. */
export function getServerErrors(
  result: ClientServerResult | null,
  values: ClientFormValues,
  messages: ClientErrorMessages,
): ClientFormErrors {
  if (!result) return {};
  const codes: ClientFieldErrors = {};
  for (const [field, code] of Object.entries(result.fieldErrors) as [
    keyof ClientFormValues,
    ClientFieldError,
  ][]) {
    if (values[field] === result.submitted[field]) codes[field] = code;
  }
  return translateClientErrors(codes, messages);
}

export interface ClientFieldsProps {
  values: ClientFormValues;
  errors: ClientFormErrors;
  onChange: (changes: Partial<ClientFormValues>) => void;
  /** Todos los clientes: sugerencias de empresa y correo repetido. */
  clients: Client[];
  /** Valores guardados. Solo en la edición: marca los cambios. */
  original?: ClientFormValues & { id: string };
}
