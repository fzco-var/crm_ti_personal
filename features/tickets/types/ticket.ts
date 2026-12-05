import type { TicketFieldErrors } from "@/features/tickets/schemas";

export type TicketStatus = "Abierto" | "En curso" | "En espera" | "Cerrado";
export type TicketType = "Bug" | "Mejora" | "Cambio" | "Consulta";
export type TicketPriority = "Baja" | "Media" | "Alta" | "Urgente";

// La columna `kind` de ticket_activity.
export type TicketActivityKind =
  | "opened"
  | "status_changed"
  | "priority_changed"
  | "moved"
  | "edited"
  | "note";

// Una entrada del panel "Actividad", con su autor calculado al leer.
export interface TicketActivity {
  id: string; // UUID
  kind: TicketActivityKind;
  author: string; // "Martín Vidal", el contacto o "Contacto eliminado"
  initials: string; // "MV", "AV" o "?"
  isOwn: boolean; // id_user es el usuario de la sesión
  action: string; // "cambió la prioridad de Media a Alta"
  text: string; // puede ser ""
  createdAt: string; // ISO 8601
}

// Ticket de la base, tal como lo recibe el frontend.
export interface Ticket {
  id: string; // UUID
  code: string; // "#T-1048", de number_ticket
  title: string;
  type: TicketType;
  description: string; // puede ser ""
  projectId: string | null; // null tras eliminar el proyecto
  requesterId: string | null; // contacto; null si no hay contacto
  reportedByMe: boolean; // id_user_requester = usuario de la sesión; se calcula al leer
  requesterUser: {
    // null si el solicitante no es un usuario del CRM
    id: string | null; // null si el usuario se eliminó
    name: string; // nombre completo; "" si se eliminó sin nombre conocido
  } | null;
  status: TicketStatus;
  priority: TicketPriority;
  dueDate: string; // "2026-11-26" o ""
  waitingFor: string;
  resolution: string; // la del último cierre; "" si no está cerrado
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601; la entrada de actividad más reciente
}

// Entrada de actividad de data/tickets.ts, con desfase en horas.
export interface SampleTicketActivity {
  author: string;
  initials: string;
  isOwn: boolean; // la escribió el usuario del CRM
  action: string;
  hoursAgo: number;
  text: string; // puede ser ""
}

// Ticket de data/tickets.ts: solo el seed.
export interface SampleTicket {
  id: string; // UUID
  code: string; // "#T-1048"
  title: string;
  type: TicketType;
  description: string;
  projectId: string; // UUID de un proyecto
  requesterId: string | null; // UUID de un cliente; null es "Yo"
  status: TicketStatus;
  priority: TicketPriority;
  dueInDays: number | null; // desfase respecto a hoy
  waitingFor: string;
  activity: SampleTicketActivity[]; // de la más reciente a la más antigua
}

// Valores editables. `requesterId`: UUID de un contacto, null es "Yo" (el
// usuario de la sesión), "" es sin solicitante y `SAVED_USER_REQUESTER`
// conserva el usuario solicitante guardado.
export interface TicketFormValues {
  title: string;
  type: TicketType;
  description: string;
  projectId: string; // "" sin proyecto
  requesterId: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  dueDate: string; // "2026-11-26" o ""
  waitingFor: string;
  resolution: string;
}

// Resultado de las acciones de features/tickets/actions.ts. `fieldErrors`
// lleva códigos que traduce cada formulario; `formError`, un texto listo
// para mostrar.
export type TicketActionResult =
  | { ok: true; ticket?: Ticket; entries?: TicketActivity[] }
  | { ok: false; fieldErrors?: TicketFieldErrors; formError?: string };

// Textos de error por campo; `note` es "Agregar nota".
export type TicketFormErrors = Partial<
  Record<keyof TicketFormValues | "note", string>
>;
