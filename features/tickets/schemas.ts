import { z } from "zod";
import {
  CREATE_TICKET_STATUSES,
  SAVED_USER_REQUESTER,
  TICKET_MAX_LENGTH,
  TICKET_MIN_LENGTH,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
} from "@/features/tickets/constants";
import type {
  TicketFormValues,
  TicketPriority,
  TicketStatus,
  TicketType,
} from "@/features/tickets/types/ticket";

// Esquemas compartidos por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error, que los formularios traducen a texto.

export type TicketFieldError =
  | "empty"
  | "tooShort"
  | "tooLong"
  | "invalid"
  // Fuera del esquema: fecha pasada (solo el navegador), y proyecto o
  // contacto eliminado o archivado (solo el servidor).
  | "past"
  | "gone"
  | "archived";

const TYPE_VALUES = TICKET_TYPES as [TicketType, ...TicketType[]];

const PRIORITY_VALUES = TICKET_PRIORITIES.map(({ value }) => value) as [
  TicketPriority,
  ...TicketPriority[],
];

function optionalText(maxLength: number) {
  return z.string("invalid").trim().max(maxLength, "tooLong");
}

/** UUID obligatorio: "" es un campo sin elegir. */
function requiredId() {
  return z.string("invalid").min(1, "empty").pipe(z.uuid("invalid"));
}

const uuidSchema = z.uuid();

/**
 * Un contacto (UUID) o `SAVED_USER_REQUESTER`; null es "Yo" y "" es sin
 * solicitante. Dónde vale `SAVED_USER_REQUESTER` lo comprueba la acción.
 */
function requesterIdSchema() {
  return z
    .string("invalid")
    .min(1, "empty")
    .refine(
      (value) =>
        value === SAVED_USER_REQUESTER || uuidSchema.safeParse(value).success,
      "invalid",
    )
    .nullable();
}

function getTicketFieldsShape(statuses: TicketStatus[]) {
  return {
    title: z
      .string("invalid")
      .trim()
      .min(1, "empty")
      .min(TICKET_MIN_LENGTH.title, "tooShort")
      .max(TICKET_MAX_LENGTH.title, "tooLong"),
    type: z.enum(TYPE_VALUES, "invalid"),
    description: optionalText(TICKET_MAX_LENGTH.description),
    projectId: requiredId(),
    requesterId: requesterIdSchema(),
    status: z.enum(statuses as [TicketStatus, ...TicketStatus[]], "invalid"),
    priority: z.enum(PRIORITY_VALUES, "invalid"),
    dueDate: z.union([z.literal(""), z.iso.date("invalid")], "invalid"),
    waitingFor: optionalText(TICKET_MAX_LENGTH.waitingFor),
  };
}

const ticketFieldsShape = getTicketFieldsShape(TICKET_STATUSES);

export const ticketIdSchema = z.uuid("invalid");

// El mínimo al cerrar depende del estado guardado: lo comprueban
// `isMissingResolution` en el navegador y la acción en el servidor.
const resolutionSchema = optionalText(TICKET_MAX_LENGTH.resolution);

const noteSchema = z
  .string("invalid")
  .trim()
  .min(1, "empty")
  .max(TICKET_MAX_LENGTH.note, "tooLong");

export const ticketFieldsSchema = z.strictObject(ticketFieldsShape);

const createTicketFieldsSchema = z.strictObject(
  getTicketFieldsShape(CREATE_TICKET_STATUSES),
);

export const createTicketSchema = createTicketFieldsSchema.extend({
  createAnother: z.boolean("invalid"),
});

export const updateTicketSchema = z.strictObject({
  id: ticketIdSchema,
  ...ticketFieldsShape,
  resolution: resolutionSchema,
});

export const ticketStatusSchema = z.strictObject({
  id: ticketIdSchema,
  status: z.enum(
    TICKET_STATUSES as [TicketStatus, ...TicketStatus[]],
    "invalid",
  ),
});

export const ticketNoteSchema = z.strictObject({
  id: ticketIdSchema,
  note: noteSchema,
});

export type TicketFields = z.output<typeof ticketFieldsSchema>;
export type CreateTicketInput = z.input<typeof createTicketSchema>;
export type UpdateTicketInput = z.input<typeof updateTicketSchema>;
export type TicketStatusInput = z.input<typeof ticketStatusSchema>;
export type TicketNoteInput = z.input<typeof ticketNoteSchema>;

export type TicketErrorField = keyof TicketFormValues | "note";

export type TicketFieldErrors = Partial<
  Record<TicketErrorField, TicketFieldError>
>;

/** El código del primer error de cada campo. */
export function getTicketFieldErrors(error: z.ZodError): TicketFieldErrors {
  const errors: TicketFieldErrors = {};
  for (const { path, message } of error.issues) {
    const [field] = path;
    if (typeof field === "string" && path.length === 1) {
      errors[field as TicketErrorField] ??= message as TicketFieldError;
    }
  }
  return errors;
}

export function hasTicketFieldErrors(errors: TicketFieldErrors) {
  return Object.keys(errors).length > 0;
}

/** Los valores del formulario como entrada de los esquemas: sin resolución. */
export function toTicketInput(values: TicketFormValues) {
  return {
    title: values.title,
    type: values.type,
    description: values.description,
    projectId: values.projectId,
    requesterId: values.requesterId,
    status: values.status,
    priority: values.priority,
    dueDate: values.dueDate,
    waitingFor: values.waitingFor,
  };
}

/** Cerrar exige una resolución; un ticket ya cerrado no la pide. */
export function isMissingResolution(
  { status, resolution }: Pick<TicketFormValues, "status" | "resolution">,
  savedStatus: TicketStatus,
) {
  return (
    status === "Cerrado" &&
    savedStatus !== "Cerrado" &&
    resolution.trim().length < TICKET_MIN_LENGTH.resolution
  );
}

/** Errores del alta según `createTicketSchema`, sin la fecha pasada. */
export function validateCreateTicket(
  values: TicketFormValues,
): TicketFieldErrors {
  const result = createTicketFieldsSchema.safeParse(toTicketInput(values));
  return result.success ? {} : getTicketFieldErrors(result.error);
}

/** Errores de la edición, con la resolución que pide el estado guardado. */
export function validateUpdateTicket(
  values: TicketFormValues,
  savedStatus: TicketStatus,
): TicketFieldErrors {
  const result = ticketFieldsSchema.safeParse(toTicketInput(values));
  const errors: TicketFieldErrors = result.success
    ? {}
    : getTicketFieldErrors(result.error);
  if (!resolutionSchema.safeParse(values.resolution).success) {
    errors.resolution = "tooLong";
  } else if (isMissingResolution(values, savedStatus)) {
    errors.resolution = "tooShort";
  }
  return errors;
}

/** Error de la nota según `ticketNoteSchema`. */
export function validateTicketNote(note: string): TicketFieldErrors {
  const result = noteSchema.safeParse(note);
  return result.success
    ? {}
    : { note: result.error.issues[0].message as TicketFieldError };
}
