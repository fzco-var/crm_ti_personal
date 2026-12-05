import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import { SAVED_USER_REQUESTER } from "@/features/tickets/constants";
import type {
  Ticket,
  TicketActivity,
  TicketActivityKind,
  TicketFormValues,
  TicketStatus,
} from "@/features/tickets/types/ticket";
import { normalizeText } from "@/lib/text";

/*
 * Las listas de tickets las pasa la página, siempre las de la base
 * (`listTickets()`, `listTicketsByClient()` o `listTicketsByProject()`). Las
 * búsquedas aceptan cualquier ticket con los campos que comparan.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Códigos

/** 1048 → "#T-1048". */
export function formatTicketCode(number: number) {
  return `#T-${number}`;
}

/** El código siguiente al mayor de la lista. Orientativo: lo asigna la base. */
export function getNextTicketCode(tickets: Pick<Ticket, "code">[]) {
  const max = tickets.reduce(
    (current, { code }) => Math.max(current, Number(code.slice(3)) || 0),
    0,
  );
  return formatTicketCode(max + 1);
}

// Búsquedas

export function getTicketsByRequester<T extends Pick<Ticket, "requesterId">>(
  tickets: T[],
  clientId: string,
) {
  return tickets.filter(({ requesterId }) => requesterId === clientId);
}

export function getTicketsByProject<T extends { projectId: string | null }>(
  tickets: T[],
  projectId: string,
) {
  return tickets.filter((ticket) => ticket.projectId === projectId);
}

/** La apertura es la entrada `opened` más antigua; la lista va de la más reciente a la más antigua. */
export function findOpening(activity: TicketActivity[]) {
  return activity.findLast(({ kind }) => kind === "opened");
}

/** "Yo" (`null`), el usuario solicitante de otro, el contacto o `""` sin él. */
function toRequesterValue(
  ticket: Pick<Ticket, "reportedByMe" | "requesterUser" | "requesterId">,
) {
  if (ticket.reportedByMe) return null;
  if (ticket.requesterUser) return SAVED_USER_REQUESTER;
  return ticket.requesterId ?? "";
}

/** `projectId` nulo pasa a `""`; el solicitante, según `toRequesterValue`. */
export function toTicketFormValues(ticket: Ticket): TicketFormValues {
  return {
    title: ticket.title,
    type: ticket.type,
    description: ticket.description,
    projectId: ticket.projectId ?? "",
    requesterId: toRequesterValue(ticket),
    status: ticket.status,
    priority: ticket.priority,
    dueDate: ticket.dueDate,
    waitingFor: ticket.waitingFor,
    resolution: "",
  };
}

// Actividad de un guardado

/** Una entrada que escribe `updateTicket`; el autor es el usuario del CRM. */
export interface TicketUpdateEntry {
  kind: TicketActivityKind;
  action: string;
  text: string;
}

// Los campos de "editó …", en el orden de la frase.
const EDITED_FIELDS: [keyof TicketFormValues, string][] = [
  ["title", "nombre"],
  ["type", "tipo"],
  ["description", "descripción"],
  ["requesterId", "solicitante"],
  ["dueDate", "fecha límite"],
];

/** La espera solo cuenta como cambio si el ticket sigue en espera. */
export function isWaitingChanged(
  saved: TicketFormValues,
  values: TicketFormValues,
) {
  return (
    values.status === saved.status &&
    values.status === "En espera" &&
    values.waitingFor !== saved.waitingFor
  );
}

function getStatusText(values: TicketFormValues) {
  if (values.status === "Cerrado") {
    return `Resolución: ${values.resolution.trim()}`;
  }
  if (values.status === "En espera" && values.waitingFor.trim()) {
    return `Esperando: ${values.waitingFor.trim()}`;
  }
  return "";
}

/**
 * Las entradas de guardar `values` sobre lo guardado (`saved`), de arriba
 * abajo: estado, prioridad, proyecto y edición. Vacía si nada cambió.
 */
export function getUpdateEntries(
  projects: Pick<Project, "id" | "code">[],
  saved: TicketFormValues,
  values: TicketFormValues,
): TicketUpdateEntry[] {
  const entries: TicketUpdateEntry[] = [];
  if (values.status !== saved.status) {
    entries.push({
      kind: "status_changed",
      action: `cambió el estado de ${saved.status} a ${values.status}`,
      text: getStatusText(values),
    });
  }
  if (values.priority !== saved.priority) {
    entries.push({
      kind: "priority_changed",
      action: `cambió la prioridad de ${saved.priority} a ${values.priority}`,
      text: "",
    });
  }
  if (values.projectId !== saved.projectId) {
    const codeOf = (id: string) =>
      projects.find((project) => project.id === id)?.code;
    const from = codeOf(saved.projectId);
    const to = codeOf(values.projectId);
    entries.push({
      kind: "moved",
      action: from
        ? `movió el ticket de ${from} a ${to}`
        : `movió el ticket a ${to}`,
      text: "",
    });
  }
  const edited = EDITED_FIELDS.filter(
    ([field]) => values[field] !== saved[field],
  ).map(([, label]) => label);
  if (isWaitingChanged(saved, values)) edited.push("espera");
  if (edited.length > 0) {
    entries.push({
      kind: "edited",
      action: `editó ${edited.join(", ")}`,
      text: "",
    });
  }
  return entries;
}

/** "<Nombre>", "<Nombre> (eliminado)" o "Usuario eliminado". */
export function getRequesterUserName({
  id,
  name,
}: NonNullable<Ticket["requesterUser"]>) {
  if (id) return name;
  return name ? `${name} (eliminado)` : "Usuario eliminado";
}

/**
 * "Yo" si lo reportó el usuario de la sesión; si el solicitante es otro
 * usuario, su nombre (o eliminado); si no, el contacto o "Sin solicitante"
 * (contacto eliminado).
 */
export function getRequesterName(
  clients: Pick<Client, "id" | "firstName" | "lastName">[],
  {
    requesterId,
    reportedByMe,
    requesterUser,
  }: Pick<Ticket, "requesterId" | "reportedByMe" | "requesterUser">,
) {
  if (reportedByMe) return "Yo";
  if (requesterUser) return getRequesterUserName(requesterUser);
  const client = clients.find(({ id }) => id === requesterId);
  return client ? `${client.firstName} ${client.lastName}` : "Sin solicitante";
}

// Tiempos

/** Horas enteras desde `iso` hasta `now` (milisegundos), nunca negativas. */
export function getHoursSince(iso: string, now: number) {
  return Math.max(0, Math.floor((now - Date.parse(iso)) / HOUR_MS));
}

export function formatDays(days: number) {
  return days === 1 ? "1 día" : `${days} días`;
}

function formatHours(hours: number) {
  return hours === 1 ? "1 hora" : `${hours} horas`;
}

/** Redondea a días desde las 24 horas. */
export function formatHoursAgo(hours: number) {
  if (hours < 1) return "recién";
  return `hace ${hours < 24 ? formatHours(hours) : formatDays(Math.round(hours / 24))}`;
}

/** Días y horas, sin las partes en cero: "1 día y 2 horas". */
export function formatDuration(totalHours: number) {
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days === 0) return formatHours(hours);
  if (hours === 0) return formatDays(days);
  return `${formatDays(days)} y ${formatHours(hours)}`;
}

/*
 * Las fechas son textos "2026-11-26", que se comparan con < y >. Los cálculos
 * usan UTC para que el cambio de hora no altere la cantidad de días.
 */

export function addDays(date: string, days: number) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** "26 nov 2026" */
export function formatDate(date: string) {
  return new Date(date)
    .toLocaleDateString("es-CL", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    })
    .replaceAll(".", "")
    .replaceAll("-", " ");
}

export function getDueText(
  dueDate: string,
  status: TicketStatus,
  today: string,
) {
  if (!dueDate) return "Sin fecha límite.";
  if (status === "Cerrado") return formatDate(dueDate);

  const days = getDaysUntil(dueDate, today);
  if (days < 0) return `Vencida hace ${formatDays(-days)}`;
  if (days === 0) return "Vence hoy";
  return days === 1 ? "Vence mañana" : `Vence en ${formatDays(days)}`;
}

export function getDaysUntil(date: string, today: string) {
  return Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
}

/** `today` es nula durante el prerender. */
export function isPastDate(date: string, today: string | null) {
  return Boolean(date && today && date < today);
}

function getWords(text: string) {
  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Mismo proyecto y mismo nombre, o dos palabras en común de más de 3 letras. */
export function findDuplicateTicket(
  tickets: Ticket[],
  title: string,
  projectId: string,
): Ticket | undefined {
  const words = getWords(title);
  const keywords = words.filter((word) => word.length > 3);
  if (keywords.length === 0) return undefined;

  return getTicketsByProject(tickets, projectId).find((ticket) => {
    const ticketWords = getWords(ticket.title);
    if (ticketWords.join(" ") === words.join(" ")) return true;

    const ticketKeywords = ticketWords.filter((word) => word.length > 3);
    const shared = keywords.filter((word) => ticketKeywords.includes(word));
    return shared.length >= Math.min(2, ticketKeywords.length);
  });
}
