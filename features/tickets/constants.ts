import type { Tone } from "@/components/tone";
import type {
  TicketPriority,
  TicketStatus,
  TicketType,
} from "@/features/tickets/types/ticket";

// En el orden en que se ordenan y se muestran.
export const TICKET_STATUSES: TicketStatus[] = [
  "Abierto",
  "En curso",
  "En espera",
  "Cerrado",
];

// Un ticket nuevo no empieza cerrado.
export const CREATE_TICKET_STATUSES: TicketStatus[] = [
  "Abierto",
  "En curso",
  "En espera",
];

// Largos de las columnas de `tickets` y `ticket_activity`; también son los
// `maxLength` de los campos.
export const TICKET_MAX_LENGTH = {
  title: 100,
  description: 2000,
  waitingFor: 255,
  resolution: 1000,
  note: 1000,
} as const;

export const TICKET_MIN_LENGTH = {
  title: 6,
  resolution: 10, // solo al cerrar
} as const;

// `requesterId` que conserva el usuario solicitante guardado, vigente o
// eliminado. Solo vale en la edición de un ticket cuyo solicitante es un
// usuario distinto del de la sesión.
export const SAVED_USER_REQUESTER = "saved-user";

export const TICKET_STATUS_TONES: Record<TicketStatus, Tone> = {
  Abierto: "orange",
  "En curso": "blue",
  "En espera": "amber",
  Cerrado: "gray",
};

export const TICKET_TYPES: TicketType[] = [
  "Bug",
  "Mejora",
  "Cambio",
  "Consulta",
];

// Para el punto de color: `--color-tone-<tono>-dot`.
export const TICKET_PRIORITIES: { value: TicketPriority; tone: Tone }[] = [
  { value: "Baja", tone: "gray" },
  { value: "Media", tone: "blue" },
  { value: "Alta", tone: "amber" },
  { value: "Urgente", tone: "red" },
];
