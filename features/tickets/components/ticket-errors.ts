import { TICKET_MAX_LENGTH } from "@/features/tickets/constants";
import type {
  TicketFieldError,
  TicketFieldErrors,
} from "@/features/tickets/schemas";
import type {
  TicketFormErrors,
  TicketFormValues,
} from "@/features/tickets/types/ticket";

// Lo que respondió el servidor, junto con los valores que se le enviaron.
export interface TicketServerResult {
  submitted: TicketFormValues;
  fieldErrors: TicketFieldErrors;
  formError: string;
}

/**
 * Los errores de campo del servidor, mientras el campo conserve el valor
 * enviado: al cambiarlo, el error desaparece.
 */
export function getTicketServerCodes(
  result: TicketServerResult | null,
  values: TicketFormValues,
): TicketFieldErrors {
  if (!result) return {};
  const codes: TicketFieldErrors = {};
  for (const [field, code] of Object.entries(result.fieldErrors) as [
    keyof TicketFieldErrors,
    TicketFieldError,
  ][]) {
    if (field === "note") continue;
    if (values[field] === result.submitted[field]) codes[field] = code;
  }
  return codes;
}

function tooLong(maxLength: number) {
  return `Máximo ${maxLength} caracteres.`;
}

// El alta y la edición solo cambian los textos del nombre.
const TITLE_TEXTS = {
  create: {
    empty: "Ponle un nombre al ticket.",
    tooShort: "Usa al menos 6 caracteres para que se entienda.",
  },
  edit: {
    empty: "Usa al menos 6 caracteres.",
    tooShort: "Usa al menos 6 caracteres.",
  },
};

function translateReference(
  code: TicketFieldError | undefined,
  texts: { gone: string; archived: string; empty: string },
) {
  if (code === "gone") return texts.gone;
  if (code === "archived") return texts.archived;
  return texts.empty;
}

/**
 * Traduce los códigos del esquema (o del servidor) a textos. "Máximo N
 * caracteres.", la fecha pasada y los del servidor se muestran al momento;
 * el resto, desde el primer intento (`tried`).
 */
export function translateTicketErrors(
  codes: TicketFieldErrors,
  { mode, tried }: { mode: "create" | "edit"; tried: boolean },
): TicketFormErrors {
  const errors: TicketFormErrors = {};
  const show = (code: TicketFieldError | undefined) =>
    code !== undefined &&
    (tried || ["tooLong", "gone", "archived"].includes(code));

  if (codes.title === "tooLong") {
    errors.title = tooLong(TICKET_MAX_LENGTH.title);
  } else if (show(codes.title)) {
    errors.title =
      codes.title === "empty"
        ? TITLE_TEXTS[mode].empty
        : TITLE_TEXTS[mode].tooShort;
  }
  if (codes.description) {
    errors.description = tooLong(TICKET_MAX_LENGTH.description);
  }
  if (show(codes.projectId)) {
    errors.projectId = translateReference(codes.projectId, {
      gone: "Ese proyecto ya no existe.",
      archived: "Ese proyecto está archivado.",
      empty: "Elige a qué proyecto pertenece.",
    });
  }
  if (show(codes.requesterId)) {
    errors.requesterId = translateReference(codes.requesterId, {
      gone: "Ese contacto ya no existe.",
      archived: "Ese contacto está archivado.",
      empty: "Elige quién lo solicitó.",
    });
  }
  // Tipo, estado, prioridad y una fecha con otro formato solo fallan con una
  // entrada manipulada: no tienen texto en el formulario.
  if (codes.dueDate === "past") {
    errors.dueDate = "La fecha límite no puede ser anterior a hoy.";
  }
  if (codes.waitingFor) {
    errors.waitingFor = tooLong(TICKET_MAX_LENGTH.waitingFor);
  }
  if (codes.resolution === "tooLong") {
    errors.resolution = tooLong(TICKET_MAX_LENGTH.resolution);
  } else if (show(codes.resolution)) {
    errors.resolution = "Escribe la resolución para cerrar el ticket.";
  }
  if (codes.note === "tooLong") errors.note = tooLong(TICKET_MAX_LENGTH.note);
  return errors;
}
