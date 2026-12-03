import {
  SERVICE_MAX_AMOUNT,
  SERVICE_MAX_LENGTH,
} from "@/features/services/constants";
import type {
  ServiceFieldError,
  ServiceFieldErrors,
} from "@/features/services/schemas";
import type {
  ServiceFormErrors,
  ServiceFormValues,
} from "@/features/services/types/service";
import { formatCLP } from "@/features/services/utils";

// Lo que respondió el servidor, junto con los valores que se le enviaron.
export interface ServiceServerResult {
  submitted: ServiceFormValues;
  fieldErrors: ServiceFieldErrors;
  formError: string;
}

/**
 * Los errores de campo del servidor, mientras el campo conserve el valor
 * enviado: al cambiarlo, el error desaparece.
 */
export function getServiceServerCodes(
  result: ServiceServerResult | null,
  values: ServiceFormValues,
): ServiceFieldErrors {
  if (!result) return {};
  const codes: ServiceFieldErrors = {};
  for (const [field, code] of Object.entries(result.fieldErrors) as [
    keyof ServiceFieldErrors,
    ServiceFieldError,
  ][]) {
    if (field === "amount" || field === "chargeCost") continue;
    if (values[field] === result.submitted[field]) codes[field] = code;
  }
  return codes;
}

function tooLong(maxLength: number) {
  return `Máximo ${maxLength} caracteres.`;
}

const TOO_HIGH = `El monto no puede superar ${formatCLP(SERVICE_MAX_AMOUNT)}.`;

// El alta y la edición solo cambian los textos del nombre y del cobro.
const MODE_TEXTS = {
  create: {
    name: "Ponle un nombre al servicio.",
    charge: "Indica cuánto cobras.",
  },
  edit: {
    name: "El nombre no puede quedar vacío.",
    charge: "El cobro debe ser mayor a 0.",
  },
};

// Se muestran al momento; el resto, desde el primer intento (`tried`).
const IMMEDIATE_CODES: ServiceFieldError[] = [
  "tooLong",
  "tooHigh",
  "past",
  "gone",
  "archived",
  "otherCompany",
  "duplicate",
];

function translateAmount(
  code: ServiceFieldError | undefined,
  emptyText: string,
) {
  return code === "tooHigh" ? TOO_HIGH : emptyText;
}

/**
 * Traduce los códigos del esquema (o del servidor) a textos. `company` es la
 * empresa del contacto elegido, para el nombre repetido.
 */
export function translateServiceErrors(
  codes: ServiceFieldErrors,
  {
    mode,
    tried,
    company = "",
  }: { mode: "create" | "edit"; tried: boolean; company?: string },
): ServiceFormErrors {
  const errors: ServiceFormErrors = {};
  const show = (code: ServiceFieldError | undefined) =>
    code !== undefined && (tried || IMMEDIATE_CODES.includes(code));

  if (show(codes.name)) {
    errors.name =
      codes.name === "tooLong"
        ? tooLong(SERVICE_MAX_LENGTH.name)
        : codes.name === "duplicate"
          ? `Ya hay un servicio con ese nombre en ${company}.`
          : MODE_TEXTS[mode].name;
  }
  if (show(codes.provider)) {
    errors.provider =
      codes.provider === "tooLong"
        ? tooLong(SERVICE_MAX_LENGTH.provider)
        : "Indica el proveedor.";
  }
  if (show(codes.clientId)) {
    errors.clientId =
      codes.clientId === "gone"
        ? "Ese contacto ya no existe."
        : codes.clientId === "archived"
          ? "Ese contacto está archivado."
          : "Elige a qué cliente se le cobra.";
  }
  if (show(codes.projectId)) {
    errors.projectId =
      codes.projectId === "gone"
        ? "Ese proyecto ya no existe."
        : codes.projectId === "archived"
          ? "Ese proyecto está archivado."
          : "Ese proyecto no es de la empresa del contacto.";
  }
  if (show(codes.charge)) {
    errors.charge = translateAmount(codes.charge, MODE_TEXTS[mode].charge);
  }
  if (show(codes.cost)) errors.cost = TOO_HIGH;
  if (show(codes.renewDate)) {
    errors.renewDate =
      codes.renewDate === "past"
        ? "La fecha ya pasó: usa la próxima renovación."
        : "Indica la fecha.";
  }
  if (show(codes.notes)) errors.notes = tooLong(SERVICE_MAX_LENGTH.notes);
  if (show(codes.endDate)) errors.endDate = "Indica el último día.";
  if (show(codes.cancelReason)) {
    errors.cancelReason = tooLong(SERVICE_MAX_LENGTH.cancelReason);
  }
  // El monto de un cobro usa el texto del cobro de la edición.
  if (show(codes.amount)) {
    errors.amount = translateAmount(codes.amount, MODE_TEXTS.edit.charge);
  }
  if (show(codes.chargeCost)) errors.chargeCost = TOO_HIGH;
  // Tipo, periodicidad, aviso, renovación automática y estado solo fallan con
  // una entrada manipulada: no tienen texto en el formulario.
  return errors;
}
