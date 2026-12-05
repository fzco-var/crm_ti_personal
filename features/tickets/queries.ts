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
import { CURRENT_USER_ID } from "@/features/users/constants";
import { db } from "@/lib/db";
import { getInitials } from "@/lib/text";

// Lecturas de `tickets` y `ticket_activity`.

export const TICKET_SELECT = {
  id_ticket: true,
  number_ticket: true,
  name_ticket: true,
  type_ticket: true,
  description: true,
  id_project: true,
  id_client: true,
  id_user_requester: true,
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

const PERSON_SELECT = { first_name: true, last_name: true } as const;

export const TICKET_ACTIVITY_SELECT = {
  id_activity: true,
  kind: true,
  action: true,
  text: true,
  created_at: true,
  id_user: true,
  users: { select: PERSON_SELECT },
  client: { select: PERSON_SELECT },
} satisfies Prisma.ticket_activitySelect;

type ActivityRow = Prisma.ticket_activityGetPayload<{
  select: typeof TICKET_ACTIVITY_SELECT;
}>;

const ORDER_BY_NUMBER = { number_ticket: "desc" } as const;

/** Columnas opcionales nulas vuelven como `""`; Zod valida tipo, estado y prioridad al escribir. */
export function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id_ticket,
    code: formatTicketCode(row.number_ticket),
    title: row.name_ticket,
    type: row.type_ticket as TicketType,
    description: row.description ?? "",
    projectId: row.id_project,
    requesterId: row.id_client,
    // Hasta el paso 3 del SPEC 23, "Yo" sigue siendo `CURRENT_USER_ID`.
    reportedByMe: row.id_user_requester === CURRENT_USER_ID,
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

/** El autor es el usuario del CRM o, si no, el contacto; sin ninguno, se eliminó. */
export function toTicketActivity(row: ActivityRow): TicketActivity {
  const person = row.users ?? row.client;
  return {
    id: row.id_activity,
    kind: row.kind as TicketActivityKind,
    author: person
      ? `${person.first_name} ${person.last_name}`
      : "Contacto eliminado",
    initials: person ? getInitials(person.first_name, person.last_name) : "?",
    isOwn: row.id_user !== null,
    action: row.action,
    text: row.text ?? "",
    createdAt: row.created_at.toISOString(),
  };
}

async function findTickets(where: Prisma.ticketsWhereInput = {}) {
  const rows = await db.tickets.findMany({
    where,
    select: TICKET_SELECT,
    orderBy: ORDER_BY_NUMBER,
  });
  return rows.map(toTicket);
}

/** Todos, del más nuevo al más antiguo. */
export async function listTickets(): Promise<Ticket[]> {
  await requireSession();
  return findTickets();
}

/** Los que solicitó el contacto; `[]` si el `id` no es un UUID. */
export async function listTicketsByClient(clientId: string): Promise<Ticket[]> {
  await requireSession();
  const parsed = ticketIdSchema.safeParse(clientId);
  return parsed.success ? findTickets({ id_client: parsed.data }) : [];
}

/** Los del proyecto; `[]` si el `id` no es un UUID. */
export async function listTicketsByProject(
  projectId: string,
): Promise<Ticket[]> {
  await requireSession();
  const parsed = ticketIdSchema.safeParse(projectId);
  return parsed.success ? findTickets({ id_project: parsed.data }) : [];
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getTicketById = cache(
  async (id: string): Promise<Ticket | null> => {
    await requireSession();
    const parsed = ticketIdSchema.safeParse(id);
    if (!parsed.success) return null;
    const row = await db.tickets.findUnique({
      where: { id_ticket: parsed.data },
      select: TICKET_SELECT,
    });
    return row ? toTicket(row) : null;
  },
);

/** De la entrada más reciente a la más antigua, con su autor. */
export async function listTicketActivity(
  id: string,
): Promise<TicketActivity[]> {
  await requireSession();
  const parsed = ticketIdSchema.safeParse(id);
  if (!parsed.success) return [];
  const rows = await db.ticket_activity.findMany({
    where: { id_ticket: parsed.data },
    select: TICKET_ACTIVITY_SELECT,
    orderBy: [{ created_at: "desc" }, { id_activity: "desc" }],
  });
  return rows.map(toTicketActivity);
}
