import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { requireSession } from "@/features/auth/session";
import { ticketIdSchema } from "@/features/tickets/schemas";
import type {
  Ticket,
  TicketActivity,
  TicketActivityKind,
  TicketPriority,
  TicketStatus,
  TicketType,
} from "@/features/tickets/types/ticket";
import { formatTicketCode } from "@/features/tickets/utils";
import { db } from "@/lib/db";
import { getInitials } from "@/lib/text";

// Lecturas de `tickets` y `ticket_activity`. "Yo" y las entradas propias se
// calculan con el usuario de la sesión.

const PERSON_SELECT = { first_name: true, last_name: true } as const;

export const TICKET_SELECT = {
  id_ticket: true,
  number_ticket: true,
  name_ticket: true,
  type_ticket: true,
  description: true,
  id_project: true,
  id_client: true,
  id_user_requester: true,
  requester_name: true,
  requester_user: { select: PERSON_SELECT },
  priority: true,
  state_ticket: true,
  due_date: true,
  waiting_for: true,
  resolution: true,
  created_at: true,
  // Solo la más reciente: da `updatedAt`.
  activity: {
    select: { created_at: true },
    orderBy: [{ created_at: "desc" }, { id_activity: "desc" }],
    take: 1,
  },
} satisfies Prisma.ticketsSelect;

type TicketRow = Prisma.ticketsGetPayload<{ select: typeof TICKET_SELECT }>;

export const TICKET_ACTIVITY_SELECT = {
  id_activity: true,
  kind: true,
  action: true,
  text: true,
  created_at: true,
  id_user: true,
  author_name: true,
  users: { select: PERSON_SELECT },
  client: { select: PERSON_SELECT },
} satisfies Prisma.ticket_activitySelect;

type ActivityRow = Prisma.ticket_activityGetPayload<{
  select: typeof TICKET_ACTIVITY_SELECT;
}>;

const ORDER_BY_NUMBER = { number_ticket: "desc" } as const;

/**
 * El usuario solicitante: el vigente, o el eliminado con su nombre guardado
 * (`""` si no se conoce). `null` si el solicitante no es un usuario.
 */
function toRequesterUser(row: TicketRow): Ticket["requesterUser"] {
  if (row.id_user_requester && row.requester_user) {
    const { first_name, last_name } = row.requester_user;
    return { id: row.id_user_requester, name: `${first_name} ${last_name}` };
  }
  if (row.requester_name !== null) {
    return { id: null, name: row.requester_name };
  }
  return null;
}

/**
 * Columnas opcionales nulas vuelven como `""`; Zod valida tipo, estado y
 * prioridad al escribir. `reportedByMe` compara con `sessionUserId`.
 */
export function toTicket(row: TicketRow, sessionUserId: string): Ticket {
  return {
    id: row.id_ticket,
    code: formatTicketCode(row.number_ticket),
    title: row.name_ticket,
    type: row.type_ticket as TicketType,
    description: row.description ?? "",
    projectId: row.id_project,
    requesterId: row.id_client,
    reportedByMe: row.id_user_requester === sessionUserId,
    requesterUser: toRequesterUser(row),
    status: row.state_ticket as TicketStatus,
    priority: row.priority as TicketPriority,
    // Una columna DATE llega a medianoche UTC.
    dueDate: row.due_date?.toISOString().slice(0, 10) ?? "",
    waitingFor: row.waiting_for ?? "",
    resolution: row.resolution ?? "",
    createdAt: row.created_at.toISOString(),
    updatedAt: (row.activity[0]?.created_at ?? row.created_at).toISOString(),
  };
}

/**
 * El autor y sus iniciales: el usuario del CRM, si no el contacto, si no el
 * usuario eliminado con su nombre guardado ("Martín Vidal (eliminado)"), y si
 * no "Contacto eliminado" con "?".
 */
function getActivityAuthor(row: ActivityRow) {
  const person = row.users ?? row.client;
  if (person) {
    return {
      author: `${person.first_name} ${person.last_name}`,
      initials: getInitials(person.first_name, person.last_name),
    };
  }
  if (row.author_name) {
    // Solo se guarda el nombre completo: primera y última palabra.
    const words = row.author_name.trim().split(/\s+/);
    const last = words.length > 1 ? (words.at(-1) ?? "") : "";
    return {
      author: `${row.author_name} (eliminado)`,
      initials: getInitials(words[0] ?? "", last),
    };
  }
  return { author: "Contacto eliminado", initials: "?" };
}

/** Solo las entradas del usuario de la sesión son propias. */
export function toTicketActivity(
  row: ActivityRow,
  sessionUserId: string,
): TicketActivity {
  return {
    id: row.id_activity,
    kind: row.kind as TicketActivityKind,
    ...getActivityAuthor(row),
    isOwn: row.id_user !== null && row.id_user === sessionUserId,
    action: row.action,
    text: row.text ?? "",
    createdAt: row.created_at.toISOString(),
  };
}

async function findTickets(
  sessionUserId: string,
  where: Prisma.ticketsWhereInput = {},
) {
  const rows = await db.tickets.findMany({
    where,
    select: TICKET_SELECT,
    orderBy: ORDER_BY_NUMBER,
  });
  return rows.map((row) => toTicket(row, sessionUserId));
}

/** Todos, del más nuevo al más antiguo. */
export async function listTickets(): Promise<Ticket[]> {
  const session = await requireSession();
  return findTickets(session.userId);
}

/** Los que solicitó el contacto; `[]` si el `id` no es un UUID. */
export async function listTicketsByClient(clientId: string): Promise<Ticket[]> {
  const session = await requireSession();
  const parsed = ticketIdSchema.safeParse(clientId);
  return parsed.success
    ? findTickets(session.userId, { id_client: parsed.data })
    : [];
}

/** Los del proyecto; `[]` si el `id` no es un UUID. */
export async function listTicketsByProject(
  projectId: string,
): Promise<Ticket[]> {
  const session = await requireSession();
  const parsed = ticketIdSchema.safeParse(projectId);
  return parsed.success
    ? findTickets(session.userId, { id_project: parsed.data })
    : [];
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getTicketById = cache(
  async (id: string): Promise<Ticket | null> => {
    const session = await requireSession();
    const parsed = ticketIdSchema.safeParse(id);
    if (!parsed.success) return null;
    const row = await db.tickets.findUnique({
      where: { id_ticket: parsed.data },
      select: TICKET_SELECT,
    });
    return row ? toTicket(row, session.userId) : null;
  },
);

/** De la entrada más reciente a la más antigua, con su autor. */
export async function listTicketActivity(
  id: string,
): Promise<TicketActivity[]> {
  const session = await requireSession();
  const parsed = ticketIdSchema.safeParse(id);
  if (!parsed.success) return [];
  const rows = await db.ticket_activity.findMany({
    where: { id_ticket: parsed.data },
    select: TICKET_ACTIVITY_SELECT,
    orderBy: [{ created_at: "desc" }, { id_activity: "desc" }],
  });
  return rows.map((row) => toTicketActivity(row, session.userId));
}
