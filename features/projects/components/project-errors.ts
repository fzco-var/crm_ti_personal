import {
  PROJECT_MAX_LENGTH,
  PROJECT_MAX_MILESTONES,
} from "@/features/projects/constants";
import type {
  MilestoneFieldErrors,
  ProjectFieldError,
  ProjectFieldErrors,
} from "@/features/projects/schemas";

export interface MilestoneErrorTexts {
  name?: string;
  date?: string;
}

export interface ProjectFormErrors {
  name?: string;
  clientId?: string;
  description?: string;
  status?: string;
  priority?: string;
  startDate?: string;
  endDate?: string;
  milestones?: string;
  reason?: string;
  /** Por posición del hito en el formulario. */
  milestoneErrors: Record<number, MilestoneErrorTexts>;
}

function tooLong(maxLength: number) {
  return `Máximo ${maxLength} caracteres.`;
}

// El alta y la edición solo cambian los textos de vacío del nombre y el término.
const EMPTY_TEXTS = {
  create: {
    name: "Ponle un nombre al proyecto.",
    endDate: "Indica cuándo debería terminar.",
  },
  edit: {
    name: "El nombre no puede quedar vacío.",
    endDate: "Indica la fecha de término.",
  },
};

function translateMilestone(
  codes: MilestoneFieldErrors,
  tried: boolean,
): MilestoneErrorTexts {
  const texts: MilestoneErrorTexts = {};
  if (codes.name === "tooLong") {
    texts.name = tooLong(PROJECT_MAX_LENGTH.milestoneName);
  } else if (codes.name && tried) {
    texts.name = "Ponle nombre al hito.";
  }
  if (codes.date === "outOfRange") {
    texts.date = "Fuera del rango del proyecto.";
  } else if (codes.date && tried) {
    texts.date = "Indica la fecha del hito.";
  }
  return texts;
}

/**
 * Traduce los códigos del esquema (o del servidor) a textos. Los campos
 * vacíos se marcan al primer intento (`tried`); el resto, al momento. En la
 * edición, el término vacío también se marca al momento.
 */
export function translateProjectErrors(
  codes: ProjectFieldErrors,
  { mode, tried }: { mode: "create" | "edit"; tried: boolean },
): ProjectFormErrors {
  const errors: ProjectFormErrors = { milestoneErrors: {} };
  const show = (code: ProjectFieldError | undefined) =>
    code !== undefined && (code !== "empty" || tried);

  if (codes.name === "tooLong") {
    errors.name = tooLong(PROJECT_MAX_LENGTH.name);
  } else if (show(codes.name)) {
    errors.name = EMPTY_TEXTS[mode].name;
  }
  if (show(codes.clientId)) errors.clientId = "Elige a qué cliente pertenece.";
  if (codes.description) {
    errors.description = tooLong(PROJECT_MAX_LENGTH.description);
  }
  if (codes.status) errors.status = "Elige un estado de la lista.";
  if (codes.priority) errors.priority = "Elige una prioridad de la lista.";
  if (show(codes.startDate)) errors.startDate = "Indica cuándo empieza.";
  if (codes.endDate === "endBeforeStart") {
    errors.endDate = "Termina antes de empezar: revisa las fechas.";
  } else if (codes.endDate && (tried || mode === "edit")) {
    errors.endDate = EMPTY_TEXTS[mode].endDate;
  }
  if (codes.milestones) {
    errors.milestones = `Máximo ${PROJECT_MAX_MILESTONES} hitos.`;
  }
  if (codes.reason) errors.reason = tooLong(PROJECT_MAX_LENGTH.reason);

  for (const [index, milestoneCodes] of Object.entries(
    codes.milestoneErrors ?? {},
  )) {
    const texts = translateMilestone(milestoneCodes, tried);
    if (texts.name || texts.date) errors.milestoneErrors[Number(index)] = texts;
  }
  return errors;
}
