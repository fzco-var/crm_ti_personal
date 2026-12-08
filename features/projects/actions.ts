"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  ARCHIVED_ACTIVITY_TEXT,
  getCreatedActivityText,
  RESTORED_ACTIVITY_TEXT,
} from "@/features/projects/constants";
import {
  PROJECT_ACTIVITY_SELECT,
  PROJECT_SELECT,
  toProject,
  toProjectActivity,
} from "@/features/projects/queries";
import {
  createProjectSchema,
  getProjectFieldErrors,
  hasProjectFieldErrors,
  projectIdSchema,
  updateProjectSchema,
  type CreateProjectInput,
  type ProjectFieldErrors,
  type ProjectFields,
  type UpdateProjectInput,
} from "@/features/projects/schemas";
import type {
  Project,
  ProjectActionResult,
  ProjectActivity,
} from "@/features/projects/types/project";
import { FORBIDDEN_ERROR } from "@/features/auth/constants";
import { hasPermission } from "@/features/auth/permissions";
import { getSessionUser, requireActionSession } from "@/features/auth/session";
import { getUpdateEntries, hasProjectChanges } from "@/features/projects/utils";
import { normalizeText } from "@/lib/text";
import { db } from "@/lib/db";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";
const PROJECT_GONE = "Este proyecto ya no existe.";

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

/** Lanzado dentro de una transacción si el proyecto ya no existe. */
class ProjectGoneError extends Error {}

/**
 * Los errores de campo, el proyecto que ya no existe (`P2025`: la fila
 * desapareció entre la lectura y la escritura), el nombre repetido
 * (`P2002`) o el genérico.
 */
function handleWriteError(action: string, error: unknown): ProjectActionResult {
  if (error instanceof FieldErrorsThrown) {
    return { ok: false, fieldErrors: error.fieldErrors };
  }
  if (
    error instanceof ProjectGoneError ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025")
  ) {
    return { ok: false, formError: PROJECT_GONE };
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
 * Inserta el proyecto, sus hitos y la entrada `created`, con el nombre del
 * usuario de la sesión, en una transacción, y redirige a su edición con
 * `?created=1`. Si ese usuario ya no existe, no escribe.
 */
export async function createProject(
  input: CreateProjectInput,
): Promise<ProjectActionResult> {
  await requireActionSession();
  if (!(await hasPermission("proyectos.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = createProjectSchema.safeParse(input);
  if (!parsed.success) return invalid(getProjectFieldErrors(parsed.error));
  const values = parsed.data;

  let id: string;
  try {
    const author = await getSessionUser();
    if (!author) return { ok: false, formError: SAVE_ERROR };
    const authorName = `${author.firstName} ${author.lastName}`;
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
          text: getCreatedActivityText(authorName),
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

/**
 * Compara con lo guardado, no con lo que el formulario cree que había: el
 * historial solo dice lo que de verdad cambió. Si nada cambió, devuelve el
 * proyecto sin escribir. Si no, en una transacción actualiza el proyecto,
 * borra y recrea sus hitos y escribe las entradas, cada una un milisegundo
 * antes que la anterior para que el orden por fecha sea el de la pantalla.
 */
export async function updateProject(
  input: UpdateProjectInput,
): Promise<ProjectActionResult> {
  await requireActionSession();
  if (!(await hasPermission("proyectos.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = projectIdSchema.safeParse(
    (input as { id?: unknown } | null)?.id,
  );
  if (!parsedId.success) return { ok: false, formError: PROJECT_GONE };
  const parsed = updateProjectSchema.safeParse(input);
  if (!parsed.success) return invalid(getProjectFieldErrors(parsed.error));
  const { id, reason, ...values } = parsed.data;

  // `wrote` es falso si nada cambió: sin escritura no hay que revalidar.
  let result: { project: Project; entries: ProjectActivity[]; wrote: boolean };
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.project.findUnique({
        where: { id_project: id },
        select: PROJECT_SELECT,
      });
      if (!row) throw new ProjectGoneError();
      const original = toProject(row);
      if (!hasProjectChanges(original, values)) {
        return { project: original, entries: [], wrote: false };
      }

      await checkClient(tx, values.clientId, original.clientId);
      await checkName(tx, values.name, id);
      await tx.project_milestone.deleteMany({ where: { id_project: id } });
      const updated = await tx.project.update({
        where: { id_project: id },
        data: {
          ...toProjectData(values),
          project_milestone: { create: toMilestoneData(values) },
        },
        select: PROJECT_SELECT,
      });

      const now = Date.now();
      const entries: ProjectActivity[] = [];
      for (const [index, entry] of getUpdateEntries(
        original,
        values,
        reason,
      ).entries()) {
        const created = await tx.project_activity.create({
          data: {
            id_project: id,
            action: entry.action,
            text: entry.text,
            created_at: new Date(now - index),
          },
          select: PROJECT_ACTIVITY_SELECT,
        });
        entries.push(toProjectActivity(created));
      }
      return { project: toProject(updated), entries, wrote: true };
    });
  } catch (error) {
    return handleWriteError("updateProject", error);
  }

  if (result.wrote) revalidateProjects();
  return { ok: true, project: result.project, entries: result.entries };
}

/**
 * Archiva o restaura, con su entrada en el historial, en una transacción.
 * Si ya estaba en ese estado, devuelve el proyecto sin escribir.
 */
async function setArchived(
  action: string,
  id: string,
  archive: boolean,
): Promise<ProjectActionResult> {
  const parsedId = projectIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: PROJECT_GONE };
  const projectId = parsedId.data;

  let result: { project: Project; entries: ProjectActivity[] };
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.project.findUnique({
        where: { id_project: projectId },
        select: PROJECT_SELECT,
      });
      if (!row) throw new ProjectGoneError();
      if ((row.archived_at !== null) === archive) {
        return { project: toProject(row), entries: [] };
      }

      const now = new Date();
      const updated = await tx.project.update({
        where: { id_project: projectId },
        data: { archived_at: archive ? now : null },
        select: PROJECT_SELECT,
      });
      const entry = await tx.project_activity.create({
        data: {
          id_project: projectId,
          action: archive ? "archived" : "restored",
          text: archive ? ARCHIVED_ACTIVITY_TEXT : RESTORED_ACTIVITY_TEXT,
          created_at: now,
        },
        select: PROJECT_ACTIVITY_SELECT,
      });
      return {
        project: toProject(updated),
        entries: [toProjectActivity(entry)],
      };
    });
  } catch (error) {
    return handleWriteError(action, error);
  }

  if (result.entries.length > 0) revalidateProjects();
  return { ok: true, ...result };
}

export async function archiveProject(id: string): Promise<ProjectActionResult> {
  await requireActionSession();
  if (!(await hasPermission("proyectos.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  return setArchived("archiveProject", id, true);
}

export async function unarchiveProject(
  id: string,
): Promise<ProjectActionResult> {
  await requireActionSession();
  if (!(await hasPermission("proyectos.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  return setArchived("unarchiveProject", id, false);
}

/**
 * Borra el proyecto para siempre. Las relaciones son `NoAction`: en una
 * transacción deja sin proyecto sus tickets y servicios, borra sus hitos y
 * su historial, y después el proyecto. No revalida: Next volvería a pedir la
 * edición del proyecto borrado, que mostraría "no encontrado" en vez del aviso.
 */
export async function deleteProject(id: string): Promise<ProjectActionResult> {
  await requireActionSession();
  if (!(await hasPermission("proyectos.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = projectIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: PROJECT_GONE };
  const projectId = parsedId.data;

  try {
    await db.$transaction(async (tx) => {
      const where = { id_project: projectId };
      await tx.tickets.updateMany({ where, data: { id_project: null } });
      await tx.services.updateMany({ where, data: { id_project: null } });
      await tx.project_milestone.deleteMany({ where });
      await tx.project_activity.deleteMany({ where });
      await tx.project.delete({ where, select: { id_project: true } });
    });
  } catch (error) {
    return handleWriteError("deleteProject", error);
  }
  return { ok: true };
}
