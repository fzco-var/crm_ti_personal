"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { TICKET_SELECT, toTicket } from "@/features/tickets/queries";
import {
  createTicketSchema,
  getTicketFieldErrors,
  hasTicketFieldErrors,
  type CreateTicketInput,
  type TicketFieldErrors,
  type TicketFields,
} from "@/features/tickets/schemas";
import type { TicketActionResult } from "@/features/tickets/types/ticket";
import { CURRENT_USER_ID } from "@/features/users/constants";
import { db } from "@/lib/db";

// Endpoints POST públicos: hasta el spec de autenticación no comprueban la
// sesión, así que solo se usan en local y en preview.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

/**
 * Los errores de campo van como códigos. Uno sin campo (una clave de más o
 * un valor que no es objeto) solo llega manipulando la llamada.
 */
function invalid(fieldErrors: TicketFieldErrors): TicketActionResult {
  return hasTicketFieldErrors(fieldErrors)
    ? { ok: false, fieldErrors }
    : { ok: false, formError: SAVE_ERROR };
}

/** Registra el error sin los valores del formulario ni la consulta. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[tickets] ${action} falló: ${detail}`);
}

/** Lanzado dentro de una transacción con un error de campo. */
class FieldErrorsThrown extends Error {
  constructor(readonly fieldErrors: TicketFieldErrors) {
    super("FieldErrorsThrown");
  }
}

/** Los errores de campo o el genérico, que se registra. */
function handleWriteError(action: string, error: unknown): TicketActionResult {
  if (error instanceof FieldErrorsThrown) {
    return { ok: false, fieldErrors: error.fieldErrors };
  }
  logError(action, error);
  return { ok: false, formError: SAVE_ERROR };
}

/** Una fecha "AAAA-MM-DD" como columna DATE (medianoche UTC). */
function toDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

/**
 * Las columnas de `tickets` desde los campos ya validados. "Yo" es
 * `reported_by_me` con `id_client` nulo; la espera solo se guarda en espera.
 */
function toTicketData(values: TicketFields) {
  return {
    name_ticket: values.title,
    type_ticket: values.type,
    description: values.description || null,
    id_project: values.projectId,
    id_client: values.requesterId,
    reported_by_me: values.requesterId === null,
    priority: values.priority,
    state_ticket: values.status,
    due_date: values.dueDate ? toDate(values.dueDate) : null,
    waiting_for:
      values.status === "En espera" ? values.waitingFor || null : null,
  };
}

/**
 * El proyecto existe; uno archivado solo se acepta si es el ya guardado en
 * el ticket (`savedProjectId`).
 */
async function checkProject(
  tx: Prisma.TransactionClient,
  projectId: string,
  savedProjectId?: string | null,
) {
  const project = await tx.project.findUnique({
    where: { id_project: projectId },
    select: { archived_at: true },
  });
  if (!project) throw new FieldErrorsThrown({ projectId: "gone" });
  if (project.archived_at && projectId !== savedProjectId) {
    throw new FieldErrorsThrown({ projectId: "archived" });
  }
}

/**
 * El solicitante existe y está activo; uno archivado solo se acepta si es el
 * ya guardado. "Yo" (`null`) no se comprueba.
 */
async function checkRequester(
  tx: Prisma.TransactionClient,
  requesterId: string | null,
  savedRequesterId?: string | null,
) {
  if (requesterId === null) return;
  const client = await tx.client.findUnique({
    where: { id_client: requesterId },
    select: { archived_at: true },
  });
  if (!client) throw new FieldErrorsThrown({ requesterId: "gone" });
  if (client.archived_at && requesterId !== savedRequesterId) {
    throw new FieldErrorsThrown({ requesterId: "archived" });
  }
}

/** Los paneles de clientes y proyectos también muestran tickets. */
function revalidateTickets() {
  revalidatePath("/tickets", "layout");
  revalidatePath("/clients", "layout");
  revalidatePath("/projects", "layout");
}

/**
 * Inserta el ticket y su entrada `opened`, propia, en una transacción. Con
 * `createAnother`, devuelve el ticket para seguir en el alta; si no,
 * redirige a su edición con `?created=1`.
 */
export async function createTicket(
  input: CreateTicketInput,
): Promise<TicketActionResult> {
  const parsed = createTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(getTicketFieldErrors(parsed.error));
  const { createAnother, ...values } = parsed.data;

  let ticket;
  try {
    ticket = await db.$transaction(async (tx) => {
      await checkProject(tx, values.projectId);
      await checkRequester(tx, values.requesterId);
      const row = await tx.tickets.create({
        data: toTicketData(values),
        select: TICKET_SELECT,
      });
      await tx.ticket_activity.create({
        data: {
          id_ticket: row.id_ticket,
          id_user: CURRENT_USER_ID,
          kind: "opened",
          action: "abrió el ticket",
          created_at: row.created_at,
        },
        select: { id_activity: true },
      });
      return toTicket(row);
    });
  } catch (error) {
    return handleWriteError("createTicket", error);
  }

  revalidateTickets();
  // Fuera del try: `redirect` lanza para navegar.
  if (!createAnother) redirect(`/tickets/${ticket.id}?created=1`);
  return { ok: true, ticket };
}
