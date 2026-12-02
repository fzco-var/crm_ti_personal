"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CREATED_ACTIVITY_TEXT } from "@/features/projects/constants";
import {
  PROJECT_ACTIVITY_SELECT,
  PROJECT_SELECT,
} from "@/features/projects/queries";
import {
  createProjectSchema,
  getProjectFieldErrors,
  hasProjectFieldErrors,
  type CreateProjectInput,
  type ProjectFieldErrors,
  type ProjectFields,
} from "@/features/projects/schemas";
import type { ProjectActionResult } from "@/features/projects/types/project";
import { normalizeText } from "@/lib/text";
import { db } from "@/lib/db";

// Endpoints POST públicos: hasta el spec de autenticación no comprueban la
// sesión, así que solo se usan en local y en preview.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

/**
 * Los errores de campo van como códigos. Uno sin campo (una clave de más o
 * un valor que no es objeto) solo llega manipulando la llamada.
 */
function invalid(fieldErrors: ProjectFieldErrors): ProjectActionResult {
  return hasProjectFieldErrors(fieldErrors)
    ? { ok: false, fieldErrors }
    : { ok: false, formError: SAVE_ERROR };
}

/** Registra el error sin los valores del formulario ni la consulta. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[projects] ${action} falló: ${detail}`);
}

/** Lanzado dentro de una transacción con un error de campo. */
class FieldErrorsThrown extends Error {
  constructor(readonly fieldErrors: ProjectFieldErrors) {
    super("FieldErrorsThrown");
  }
}

/** La única restricción única que puede romper un alta es `name_project`. */
function isUniqueError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/** Una fecha "AAAA-MM-DD" como columna DATE (medianoche UTC). */
function toDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

/** Las columnas de `project` desde los campos ya validados. */
function toProjectData(values: ProjectFields) {
  return {
    name_project: values.name,
    id_client: values.clientId,
    description: values.description || null,
    state: values.status,
    priority: values.priority,
    initial_date: toDate(values.startDate),
    deadline: toDate(values.endDate),
  };
}

/** Los hitos en el orden del formulario, con `position` desde 0. */
function toMilestoneData(values: ProjectFields) {
  return values.milestones.map((milestone, position) => ({
    name: milestone.name,
    due_date: toDate(milestone.date),
    done: milestone.done,
    position,
  }));
}

/**
 * El contacto existe y está activo; uno archivado solo se acepta si es el ya
 * guardado en el proyecto (`savedClientId`).
 */
async function checkClient(
  tx: Prisma.TransactionClient,
  clientId: string,
  savedClientId?: string | null,
) {
  const client = await tx.client.findUnique({
    where: { id_client: clientId },
    select: { archived_at: true },
  });
  if (!client) throw new FieldErrorsThrown({ clientId: "gone" });
  if (client.archived_at && clientId !== savedClientId) {
    throw new FieldErrorsThrown({ clientId: "archived" });
  }
}

/** Otro proyecto con el mismo nombre, sin tildes ni mayúsculas, archivados incluidos. */
async function checkName(
  tx: Prisma.TransactionClient,
  name: string,
  excludeId?: string,
) {
  const rows = await tx.project.findMany({
    select: { id_project: true, name_project: true },
  });
  const text = normalizeText(name);
  if (
    rows.some(
      (row) =>
        row.id_project !== excludeId &&
        normalizeText(row.name_project) === text,
    )
  ) {
    throw new FieldErrorsThrown({ name: "duplicate" });
  }
}

/** Los errores de campo, el nombre repetido (`P2002`) o el genérico. */
function handleWriteError(action: string, error: unknown): ProjectActionResult {
  if (error instanceof FieldErrorsThrown) {
    return { ok: false, fieldErrors: error.fieldErrors };
  }
  if (isUniqueError(error)) {
    return { ok: false, fieldErrors: { name: "duplicate" } };
  }
  logError(action, error);
  return { ok: false, formError: SAVE_ERROR };
}

function revalidateProjects() {
  revalidatePath("/projects", "layout");
}

/**
 * Inserta el proyecto, sus hitos y la entrada `created` en una transacción,
 * y redirige a su edición con `?created=1`.
 */
export async function createProject(
  input: CreateProjectInput,
): Promise<ProjectActionResult> {
  const parsed = createProjectSchema.safeParse(input);
  if (!parsed.success) return invalid(getProjectFieldErrors(parsed.error));
  const values = parsed.data;

  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      await checkClient(tx, values.clientId);
      await checkName(tx, values.name);
      const row = await tx.project.create({
        data: {
          ...toProjectData(values),
          project_milestone: { create: toMilestoneData(values) },
        },
        select: PROJECT_SELECT,
      });
      await tx.project_activity.create({
        data: {
          id_project: row.id_project,
          action: "created",
          text: CREATED_ACTIVITY_TEXT,
          created_at: row.created_at,
        },
        select: PROJECT_ACTIVITY_SELECT,
      });
      return row.id_project;
    });
  } catch (error) {
    return handleWriteError("createProject", error);
  }

  revalidateProjects();
  // Fuera del try: `redirect` lanza para navegar.
  redirect(`/projects/${id}?created=1`);
}
