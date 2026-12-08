"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { FORBIDDEN_ERROR } from "@/features/auth/constants";
import { hasPermission } from "@/features/auth/permissions";
import { requireActionSession } from "@/features/auth/session";
import { formatProjectCode } from "@/features/projects/utils";
import { SAVED_USER_REQUESTER } from "@/features/tickets/constants";
import {
  TICKET_ACTIVITY_SELECT,
  TICKET_SELECT,
  toTicket,
  toTicketActivity,
} from "@/features/tickets/queries";
import {
  createTicketSchema,
  getTicketFieldErrors,
  hasTicketFieldErrors,
  isMissingResolution,
  ticketIdSchema,
  ticketNoteSchema,
  ticketStatusSchema,
  updateTicketSchema,
  type CreateTicketInput,
  type TicketFieldErrors,
  type TicketFields,
  type TicketNoteInput,
  type TicketStatusInput,
  type UpdateTicketInput,
} from "@/features/tickets/schemas";
import type {
  Ticket,
  TicketActionResult,
  TicketActivity,
} from "@/features/tickets/types/ticket";
import { getUpdateEntries, toTicketFormValues } from "@/features/tickets/utils";
import { db } from "@/lib/db";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";
const TICKET_GONE = "Este ticket ya no existe.";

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

/** Lanzado dentro de una transacción si el ticket ya no existe. */
class TicketGoneError extends Error {}

/**
 * Los errores de campo, el ticket que ya no existe (`P2025`: la fila
 * desapareció entre la lectura y la escritura) o el genérico, que se
 * registra.
 */
function handleWriteError(action: string, error: unknown): TicketActionResult {
  if (error instanceof FieldErrorsThrown) {
    return { ok: false, fieldErrors: error.fieldErrors };
  }
  if (
    error instanceof TicketGoneError ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025")
  ) {
    return { ok: false, formError: TICKET_GONE };
  }
  logError(action, error);
  return { ok: false, formError: SAVE_ERROR };
}

/** Una fecha "AAAA-MM-DD" como columna DATE (medianoche UTC). */
function toDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

/**
 * Las columnas del solicitante: "Yo" (`null`) es el usuario de la sesión con
 * `id_client` nulo, y un contacto deja nulo el usuario. `SAVED_USER_REQUESTER`
 * no toca las columnas: conserva el usuario guardado, vigente o eliminado.
 */
function toRequesterData(requesterId: string | null, sessionUserId: string) {
  if (requesterId === SAVED_USER_REQUESTER) return {};
  return {
    id_client: requesterId,
    id_user_requester: requesterId === null ? sessionUserId : null,
    requester_name: null,
  };
}

/**
 * Las columnas de `tickets` desde los campos ya validados; la espera solo se
 * guarda en espera.
 */
function toTicketData(values: TicketFields, sessionUserId: string) {
  return {
    name_ticket: values.title,
    type_ticket: values.type,
    description: values.description || null,
    id_project: values.projectId,
    ...toRequesterData(values.requesterId, sessionUserId),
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
 * ya guardado. "Yo" (`null`) y el usuario guardado no se comprueban.
 */
async function checkRequester(
  tx: Prisma.TransactionClient,
  requesterId: string | null,
  savedRequesterId?: string | null,
) {
  if (requesterId === null || requesterId === SAVED_USER_REQUESTER) return;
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
  const session = await requireActionSession();
  if (!(await hasPermission("tickets.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = createTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(getTicketFieldErrors(parsed.error));
  const { createAnother, ...values } = parsed.data;
  // Un ticket nuevo no tiene usuario solicitante que conservar.
  if (values.requesterId === SAVED_USER_REQUESTER) {
    return invalid({ requesterId: "invalid" });
  }

  let ticket;
  try {
    ticket = await db.$transaction(async (tx) => {
      await checkProject(tx, values.projectId);
      await checkRequester(tx, values.requesterId);
      const row = await tx.tickets.create({
        data: toTicketData(values, session.userId),
        select: TICKET_SELECT,
      });
      await tx.ticket_activity.create({
        data: {
          id_ticket: row.id_ticket,
          id_user: session.userId,
          kind: "opened",
          action: "abrió el ticket",
          created_at: row.created_at,
        },
        select: { id_activity: true },
      });
      return toTicket(row, session.userId);
    });
  } catch (error) {
    return handleWriteError("createTicket", error);
  }

  revalidateTickets();
  // Fuera del try: `redirect` lanza para navegar.
  if (!createAnother) redirect(`/tickets/${ticket.id}?created=1`);
  return { ok: true, ticket };
}

/** Los códigos de los proyectos guardado y elegido, para "movió el ticket…". */
async function findProjectCodes(tx: Prisma.TransactionClient, ids: string[]) {
  const rows = await tx.project.findMany({
    where: { id_project: { in: ids.filter(Boolean) } },
    select: { id_project: true, number_project: true },
  });
  return rows.map((row) => ({
    id: row.id_project,
    code: formatProjectCode(row.number_project),
  }));
}

/**
 * Compara con lo guardado, no con lo que el formulario cree que había: la
 * actividad solo dice lo que de verdad cambió. Si nada cambió, devuelve el
 * ticket sin escribir. Si no, en una transacción escribe las entradas, cada
 * una un milisegundo antes que la anterior para que el orden por fecha sea
 * el de la pantalla, y actualiza el ticket. Al cerrar, también escribe
 * "Se cerró el ticket …" en el historial del solicitante.
 */
export async function updateTicket(
  input: UpdateTicketInput,
): Promise<TicketActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("tickets.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = ticketIdSchema.safeParse(
    (input as { id?: unknown } | null)?.id,
  );
  if (!parsedId.success) return { ok: false, formError: TICKET_GONE };
  const parsed = updateTicketSchema.safeParse(input);
  if (!parsed.success) return invalid(getTicketFieldErrors(parsed.error));
  const { id, ...values } = parsed.data;

  // `wrote` es falso si nada cambió: sin escritura no hay que revalidar.
  let result: { ticket: Ticket; entries: TicketActivity[]; wrote: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.tickets.findUnique({
        where: { id_ticket: id },
        select: TICKET_SELECT,
      });
      if (!row) throw new TicketGoneError();
      const current = toTicket(row, session.userId);
      const saved = toTicketFormValues(current);
      // Solo se conserva el usuario solicitante de otro que ya está guardado.
      if (
        values.requesterId === SAVED_USER_REQUESTER &&
        saved.requesterId !== SAVED_USER_REQUESTER
      ) {
        throw new FieldErrorsThrown({ requesterId: "invalid" });
      }
      if (isMissingResolution(values, saved.status)) {
        throw new FieldErrorsThrown({ resolution: "tooShort" });
      }
      const projects = await findProjectCodes(tx, [
        saved.projectId,
        values.projectId,
      ]);
      const changes = getUpdateEntries(projects, saved, values);
      if (changes.length === 0) {
        return { ticket: current, entries: [], wrote: false };
      }

      await checkProject(tx, values.projectId, current.projectId);
      await checkRequester(tx, values.requesterId, current.requesterId);

      const now = Date.now();
      const entries: TicketActivity[] = [];
      for (const [position, change] of changes.entries()) {
        const entry = await tx.ticket_activity.create({
          data: {
            id_ticket: id,
            id_user: session.userId,
            kind: change.kind,
            action: change.action,
            text: change.text || null,
            created_at: new Date(now - position),
          },
          select: TICKET_ACTIVITY_SELECT,
        });
        entries.push(toTicketActivity(entry, session.userId));
      }

      const closing = values.status === "Cerrado" && saved.status !== "Cerrado";
      const updated = await tx.tickets.update({
        where: { id_ticket: id },
        data: {
          ...toTicketData(values, session.userId),
          // La del último cierre; reabrir la borra.
          ...(closing
            ? { resolution: values.resolution }
            : values.status !== "Cerrado" && { resolution: null }),
        },
        select: TICKET_SELECT,
      });
      const ticket = toTicket(updated, session.userId);

      // Solo si el solicitante es un contacto.
      if (closing && ticket.requesterId) {
        await tx.client_activity.create({
          data: {
            id_client: ticket.requesterId,
            action: "ticket_closed",
            text: `Se cerró el ticket ${current.code}`,
            created_at: new Date(now),
          },
          select: { id_activity: true },
        });
      }
      return { ticket, entries, wrote: true };
    });
  } catch (error) {
    return handleWriteError("updateTicket", error);
  }

  if (result.wrote) revalidateTickets();
  return { ok: true, ticket: result.ticket, entries: result.entries };
}

/** Escribe la nota como entrada propia, sin tocar el ticket. */
export async function addTicketNote(
  input: TicketNoteInput,
): Promise<TicketActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("tickets.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = ticketIdSchema.safeParse(
    (input as { id?: unknown } | null)?.id,
  );
  if (!parsedId.success) return { ok: false, formError: TICKET_GONE };
  const parsed = ticketNoteSchema.safeParse(input);
  if (!parsed.success) return invalid(getTicketFieldErrors(parsed.error));
  const { id, note } = parsed.data;

  let entry: TicketActivity;
  try {
    entry = await db.$transaction(async (tx) => {
      const ticket = await tx.tickets.findUnique({
        where: { id_ticket: id },
        select: { id_ticket: true },
      });
      if (!ticket) throw new TicketGoneError();
      const row = await tx.ticket_activity.create({
        data: {
          id_ticket: id,
          id_user: session.userId,
          kind: "note",
          action: "agregó una nota",
          text: note,
          created_at: new Date(),
        },
        select: TICKET_ACTIVITY_SELECT,
      });
      return toTicketActivity(row, session.userId);
    });
  } catch (error) {
    return handleWriteError("addTicketNote", error);
  }

  revalidateTickets();
  return { ok: true, entries: [entry] };
}

/**
 * El cambio de estado del listado, sin resolución: solo cambia el estado y
 * escribe la entrada `status_changed`. Con el estado ya guardado, devuelve
 * el ticket sin escribir. Al cerrar, también escribe "Se cerró el ticket …"
 * en el historial del solicitante.
 */
export async function updateTicketStatus(
  input: TicketStatusInput,
): Promise<TicketActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("tickets.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = ticketIdSchema.safeParse(
    (input as { id?: unknown } | null)?.id,
  );
  if (!parsedId.success) return { ok: false, formError: TICKET_GONE };
  const parsed = ticketStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(getTicketFieldErrors(parsed.error));
  const { id, status } = parsed.data;

  let result: { ticket: Ticket; entries: TicketActivity[]; wrote: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.tickets.findUnique({
        where: { id_ticket: id },
        select: TICKET_SELECT,
      });
      if (!row) throw new TicketGoneError();
      const current = toTicket(row, session.userId);
      if (current.status === status) {
        return { ticket: current, entries: [], wrote: false };
      }

      const now = new Date();
      const entry = await tx.ticket_activity.create({
        data: {
          id_ticket: id,
          id_user: session.userId,
          kind: "status_changed",
          action: `cambió el estado de ${current.status} a ${status}`,
          created_at: now,
        },
        select: TICKET_ACTIVITY_SELECT,
      });
      const updated = await tx.tickets.update({
        where: { id_ticket: id },
        data: {
          state_ticket: status,
          // Salir de "En espera" borra la espera; sin resolución, cerrar o
          // reabrir deja `resolution` nula.
          ...(status !== "En espera" && { waiting_for: null }),
          resolution: null,
        },
        select: TICKET_SELECT,
      });

      if (status === "Cerrado" && current.requesterId) {
        await tx.client_activity.create({
          data: {
            id_client: current.requesterId,
            action: "ticket_closed",
            text: `Se cerró el ticket ${current.code}`,
            created_at: now,
          },
          select: { id_activity: true },
        });
      }
      return {
        ticket: toTicket(updated, session.userId),
        entries: [toTicketActivity(entry, session.userId)],
        wrote: true,
      };
    });
  } catch (error) {
    return handleWriteError("updateTicketStatus", error);
  }

  if (result.wrote) revalidateTickets();
  return { ok: true, ticket: result.ticket, entries: result.entries };
}

/**
 * Borra el ticket para siempre. Las relaciones son `NoAction`: en una
 * transacción borra su actividad y después el ticket. No revalida: Next
 * volvería a pedir la edición del ticket borrado, que mostraría "no
 * encontrado" en vez del aviso.
 */
export async function deleteTicket(id: string): Promise<TicketActionResult> {
  await requireActionSession();
  if (!(await hasPermission("tickets.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = ticketIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: TICKET_GONE };
  const ticketId = parsedId.data;

  try {
    await db.$transaction(async (tx) => {
      const where = { id_ticket: ticketId };
      await tx.ticket_activity.deleteMany({ where });
      await tx.tickets.delete({ where, select: { id_ticket: true } });
    });
  } catch (error) {
    return handleWriteError("deleteTicket", error);
  }
  return { ok: true };
}
