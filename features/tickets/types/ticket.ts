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

// Entrada de actividad de data/tickets.ts, con desfase en horas.
export interface SampleTicketActivity {
  author: string;
  initials: string;
  isOwn: boolean; // la escribió el usuario del CRM
  action: string;
  hoursAgo: number;
  text: string; // puede ser ""
}

// Ticket de data/tickets.ts: el seed y el dashboard.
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

// Valores editables; el alta admite `projectId` vacío.
export interface TicketFormValues {
  title: string;
  type: TicketType;
  description: string;
  projectId: string;
  requesterId: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  dueDate: string; // "2026-11-26" o ""
  waitingFor: string;
  resolution: string;
}

// Textos de error por campo; `note` es "Agregar nota".
export type TicketFormErrors = Partial<
  Record<keyof TicketFormValues | "note", string>
>;
