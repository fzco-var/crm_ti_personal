import type { ProjectFieldErrors } from "@/features/projects/schemas";

export type ProjectStatus =
  "Planificado" | "En curso" | "En pausa" | "Completado";
export type ProjectPriority = "Baja" | "Media" | "Alta";

export interface ProjectMilestone {
  name: string;
  dueDate: string; // "2026-11-26"
  done: boolean;
}

// Proyecto de la base, tal como lo recibe el frontend.
export interface Project {
  id: string; // UUID
  code: string; // "PRJ-021", de number_project
  name: string;
  clientId: string | null; // null tras eliminar el contacto
  description: string; // puede ser ""
  status: ProjectStatus;
  priority: ProjectPriority;
  startDate: string; // "2026-11-01"
  endDate: string;
  createdAt: string; // ISO 8601
  archivedAt: string | null; // ISO 8601; null es activo
  milestones: ProjectMilestone[]; // en orden de `position`
}

export type ProjectActivityAction =
  | "created"
  | "status_changed"
  | "end_moved"
  | "milestone_done"
  | "archived"
  | "restored";

export interface ProjectActivity {
  id: string; // UUID
  action: ProjectActivityAction;
  text: string; // sin la fecha
  createdAt: string; // ISO 8601
}

// Proyecto de data/projects.ts: el seed, tickets, servicios y dashboard.
export interface SampleProject {
  id: string; // UUID
  code: string; // "PRJ-021"
  name: string;
  clientId: string; // contacto principal, en data/clients.ts
  description: string; // puede ser ""
  status: ProjectStatus;
  priority: ProjectPriority;
  startInDays: number; // desfase respecto a hoy
  endInDays: number;
  createdDaysAgo: number;
  milestones: { name: string; dueInDays: number; done: boolean }[]; // en orden de fecha
  history: { text: string; daysAgo: number }[]; // de la más reciente a la más antigua
}

export interface MilestoneFormValues {
  key: string; // estable mientras se edita
  name: string;
  date: string; // "2026-11-26" o ""
  done: boolean;
}

// Resultado de las acciones de features/projects/actions.ts. `fieldErrors`
// lleva códigos que traduce cada formulario; `formError`, un texto listo
// para mostrar.
export type ProjectActionResult =
  | { ok: true; project?: Project; entries?: ProjectActivity[] }
  | { ok: false; fieldErrors?: ProjectFieldErrors; formError?: string };

// Valores editables; el alta admite `clientId` y `endDate` vacíos, y la
// edición `clientId` vacío si el contacto se eliminó.
export interface ProjectFormValues {
  name: string;
  clientId: string;
  description: string;
  status: ProjectStatus;
  priority: ProjectPriority;
  startDate: string;
  endDate: string;
  milestones: MilestoneFormValues[];
}
