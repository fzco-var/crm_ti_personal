import { z } from "zod";
import {
  CREATE_PROJECT_STATUSES,
  PROJECT_MAX_LENGTH,
  PROJECT_MAX_MILESTONES,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
} from "@/features/projects/constants";
import type {
  ProjectFormValues,
  ProjectPriority,
  ProjectStatus,
} from "@/features/projects/types/project";

// Esquemas compartidos por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error, que los formularios traducen a texto.

export type ProjectFieldError =
  | "empty"
  | "invalid"
  | "tooLong"
  | "endBeforeStart"
  | "outOfRange"
  | "tooMany"
  // Fuera del esquema: nombre repetido y contacto eliminado o archivado.
  | "duplicate"
  | "gone"
  | "archived";

const isoDate = z.iso.date();

function isIsoDate(value: unknown): value is string {
  return isoDate.safeParse(value).success;
}

/** Fecha "AAAA-MM-DD" obligatoria. */
function requiredDate() {
  return z.string().min(1, "empty").pipe(z.iso.date("invalid"));
}

const PRIORITY_VALUES = PROJECT_PRIORITIES.map(({ value }) => value) as [
  ProjectPriority,
  ...ProjectPriority[],
];

/**
 * Un hito sin nombre y sin fecha es un renglón en blanco: no da error y se
 * descarta al final (`withProjectRules`). Con solo uno de los dos, falta el
 * otro.
 */
const milestoneSchema = z
  .strictObject({
    name: z.string().trim().max(PROJECT_MAX_LENGTH.milestoneName, "tooLong"),
    date: z.string(),
    done: z.boolean(),
  })
  .superRefine(({ name, date }, ctx) => {
    if (!name && !date) return;
    if (!name)
      ctx.addIssue({ code: "custom", message: "empty", path: ["name"] });
    if (!date) {
      ctx.addIssue({ code: "custom", message: "empty", path: ["date"] });
    } else if (!isIsoDate(date)) {
      ctx.addIssue({ code: "custom", message: "invalid", path: ["date"] });
    }
  });

function getProjectFieldsShape(statuses: ProjectStatus[]) {
  return {
    name: z
      .string()
      .trim()
      .min(1, "empty")
      .max(PROJECT_MAX_LENGTH.name, "tooLong"),
    clientId: z.string().min(1, "empty").pipe(z.uuid("invalid")),
    description: z
      .string()
      .trim()
      .max(PROJECT_MAX_LENGTH.description, "tooLong"),
    status: z.enum(statuses as [ProjectStatus, ...ProjectStatus[]], "invalid"),
    priority: z.enum(PRIORITY_VALUES, "invalid"),
    startDate: requiredDate(),
    endDate: requiredDate(),
    milestones: z
      .array(milestoneSchema, "invalid")
      .max(PROJECT_MAX_MILESTONES, "tooMany"),
  };
}

const projectFieldsShape = getProjectFieldsShape(PROJECT_STATUSES);

interface ProjectRuleValues {
  startDate: string;
  endDate: string;
  milestones: { name: string; date: string; done: boolean }[];
}

/**
 * Término no anterior al inicio e hitos entre las dos fechas. `when` la
 * ejecuta aunque fallen otros campos, para mostrar todos los errores a la
 * vez, salvo con un error en la raíz (claves desconocidas o un valor que no
 * es objeto). Solo compara fechas válidas. Al final descarta los hitos en
 * blanco: van después para que los errores lleven la posición del formulario.
 */
function withProjectRules<T extends z.ZodType<ProjectRuleValues>>(schema: T) {
  return schema
    .superRefine(
      ({ startDate, endDate, milestones }, ctx) => {
        const start = isIsoDate(startDate) ? startDate : "";
        const end = isIsoDate(endDate) ? endDate : "";
        if (start && end && end < start) {
          ctx.addIssue({
            code: "custom",
            message: "endBeforeStart",
            path: ["endDate"],
          });
        }
        if (!Array.isArray(milestones)) return;
        milestones.forEach((milestone, index) => {
          const date = milestone?.date;
          if (!isIsoDate(date)) return;
          if ((start && date < start) || (end && date > end)) {
            ctx.addIssue({
              code: "custom",
              message: "outOfRange",
              path: ["milestones", index, "date"],
            });
          }
        });
      },
      {
        when: ({ issues }) =>
          issues.every(({ path }) => path !== undefined && path.length > 0),
      },
    )
    .transform((values) => ({
      ...values,
      milestones: values.milestones.filter(({ name, date }) => name || date),
    }));
}

export const projectIdSchema = z.uuid("invalid");

// Solo se usa si cambió el término.
const reasonSchema = z
  .string()
  .trim()
  .max(PROJECT_MAX_LENGTH.reason, "tooLong");

export const projectFieldsSchema = withProjectRules(
  z.strictObject(projectFieldsShape),
);

export const createProjectSchema = withProjectRules(
  z.strictObject(getProjectFieldsShape(CREATE_PROJECT_STATUSES)),
);

export const updateProjectSchema = withProjectRules(
  z.strictObject({
    id: projectIdSchema,
    ...projectFieldsShape,
    reason: reasonSchema,
  }),
);

export type ProjectFields = z.output<typeof projectFieldsSchema>;
export type CreateProjectInput = z.input<typeof createProjectSchema>;
export type UpdateProjectInput = z.input<typeof updateProjectSchema>;

export type ProjectErrorField =
  | "name"
  | "clientId"
  | "description"
  | "status"
  | "priority"
  | "startDate"
  | "endDate"
  | "milestones"
  | "reason";

export type MilestoneFieldErrors = Partial<
  Record<"name" | "date", ProjectFieldError>
>;

export type ProjectFieldErrors = Partial<
  Record<ProjectErrorField, ProjectFieldError>
> & {
  /** Por posición del hito en el formulario. */
  milestoneErrors?: Record<number, MilestoneFieldErrors>;
};

/** El código del primer error de cada campo, y de cada campo de cada hito. */
export function getProjectFieldErrors(error: z.ZodError): ProjectFieldErrors {
  const errors: ProjectFieldErrors = {};
  for (const { path, message } of error.issues) {
    const [field, index, milestoneField] = path;
    const code = message as ProjectFieldError;
    if (
      field === "milestones" &&
      typeof index === "number" &&
      (milestoneField === "name" || milestoneField === "date")
    ) {
      const milestoneErrors = (errors.milestoneErrors ??= {});
      const row = (milestoneErrors[index] ??= {});
      row[milestoneField] ??= code;
    } else if (typeof field === "string" && path.length === 1) {
      errors[field as ProjectErrorField] ??= code;
    }
  }
  return errors;
}

export function hasProjectFieldErrors(errors: ProjectFieldErrors) {
  return Object.keys(errors).length > 0;
}

/** Los valores del formulario como entrada de los esquemas: sin `key`. */
export function toProjectInput(values: ProjectFormValues) {
  return {
    name: values.name,
    clientId: values.clientId,
    description: values.description,
    status: values.status,
    priority: values.priority,
    startDate: values.startDate,
    endDate: values.endDate,
    milestones: values.milestones.map(({ name, date, done }) => ({
      name,
      date,
      done,
    })),
  };
}

/** Errores del alta según `createProjectSchema`. */
export function validateCreateProject(
  values: ProjectFormValues,
): ProjectFieldErrors {
  const result = createProjectSchema.safeParse(toProjectInput(values));
  return result.success ? {} : getProjectFieldErrors(result.error);
}

/** Errores de la edición según `projectFieldsSchema`, más los del motivo. */
export function validateUpdateProject(
  values: ProjectFormValues,
  reason: string,
): ProjectFieldErrors {
  const result = projectFieldsSchema.safeParse(toProjectInput(values));
  const errors: ProjectFieldErrors = result.success
    ? {}
    : getProjectFieldErrors(result.error);
  if (!reasonSchema.safeParse(reason).success) errors.reason = "tooLong";
  return errors;
}
