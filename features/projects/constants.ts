import type { Tone } from "@/components/tone";
import type {
  ProjectPriority,
  ProjectStatus,
} from "@/features/projects/types/project";

// En el orden en que se ordenan y se filtran en el listado.
export const PROJECT_STATUSES: ProjectStatus[] = [
  "En curso",
  "Planificado",
  "En pausa",
  "Completado",
];

// El alta no ofrece "Completado".
export const CREATE_PROJECT_STATUSES: ProjectStatus[] = [
  "Planificado",
  "En curso",
  "En pausa",
];

// Largo máximo de los textos: el de sus columnas en la base.
export const PROJECT_MAX_LENGTH = {
  name: 40,
  description: 1000,
  milestoneName: 100,
  reason: 150,
} as const;

export const PROJECT_MAX_MILESTONES = 50;

/**
 * Texto de la entrada `created` del historial, con el nombre completo del
 * usuario de la sesión al crear. El autor no se guarda aparte.
 */
export function getCreatedActivityText(name: string) {
  return `Proyecto creado por ${name}`;
}
export const ARCHIVED_ACTIVITY_TEXT = "Proyecto archivado";
export const RESTORED_ACTIVITY_TEXT = "Proyecto restaurado";

export const PROJECT_STATUS_TONES: Record<ProjectStatus, Tone> = {
  Planificado: "gray",
  "En curso": "blue",
  "En pausa": "amber",
  Completado: "green",
};

// Para el punto de color: `--color-tone-<tono>-dot`.
export const PROJECT_PRIORITIES: { value: ProjectPriority; tone: Tone }[] = [
  { value: "Baja", tone: "gray" },
  { value: "Media", tone: "blue" },
  { value: "Alta", tone: "red" },
];
