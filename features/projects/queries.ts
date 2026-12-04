import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { requireSession } from "@/features/auth/session";
import { projectIdSchema } from "@/features/projects/schemas";
import type {
  Project,
  ProjectActivity,
  ProjectActivityAction,
  ProjectPriority,
  ProjectStatus,
} from "@/features/projects/types/project";
import { formatProjectCode } from "@/features/projects/utils";
import { db } from "@/lib/db";

// Lecturas de `project`, `project_milestone` y `project_activity`.

export const PROJECT_SELECT = {
  id_project: true,
  number_project: true,
  name_project: true,
  id_client: true,
  description: true,
  state: true,
  priority: true,
  initial_date: true,
  deadline: true,
  created_at: true,
  archived_at: true,
  project_milestone: {
    select: { name: true, due_date: true, done: true },
    orderBy: { position: "asc" },
  },
} satisfies Prisma.projectSelect;

type ProjectRow = Prisma.projectGetPayload<{ select: typeof PROJECT_SELECT }>;

export const PROJECT_ACTIVITY_SELECT = {
  id_activity: true,
  action: true,
  text: true,
  created_at: true,
} satisfies Prisma.project_activitySelect;

type ActivityRow = Prisma.project_activityGetPayload<{
  select: typeof PROJECT_ACTIVITY_SELECT;
}>;

/** Una columna DATE como "AAAA-MM-DD": Prisma la entrega a medianoche UTC. */
function toDateString(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** `description` nula vuelve como `""`; Zod valida estado y prioridad al escribir. */
export function toProject(row: ProjectRow): Project {
  return {
    id: row.id_project,
    code: formatProjectCode(row.number_project),
    name: row.name_project,
    clientId: row.id_client,
    description: row.description ?? "",
    status: row.state as ProjectStatus,
    priority: row.priority as ProjectPriority,
    startDate: toDateString(row.initial_date),
    endDate: toDateString(row.deadline),
    createdAt: row.created_at.toISOString(),
    archivedAt: row.archived_at?.toISOString() ?? null,
    milestones: row.project_milestone.map((milestone) => ({
      name: milestone.name,
      dueDate: toDateString(milestone.due_date),
      done: milestone.done,
    })),
  };
}

export function toProjectActivity(row: ActivityRow): ProjectActivity {
  return {
    id: row.id_activity,
    action: row.action as ProjectActivityAction,
    text: row.text,
    createdAt: row.created_at.toISOString(),
  };
}

/** Todos, también los archivados, con sus hitos. */
export async function listProjects(): Promise<Project[]> {
  await requireSession();
  const rows = await db.project.findMany({
    select: PROJECT_SELECT,
    orderBy: { number_project: "asc" },
  });
  return rows.map(toProject);
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getProjectById = cache(
  async (id: string): Promise<Project | null> => {
    await requireSession();
    const parsed = projectIdSchema.safeParse(id);
    if (!parsed.success) return null;
    const row = await db.project.findUnique({
      where: { id_project: parsed.data },
      select: PROJECT_SELECT,
    });
    return row ? toProject(row) : null;
  },
);

/** De la entrada más reciente a la más antigua. */
export async function listProjectActivity(
  id: string,
): Promise<ProjectActivity[]> {
  await requireSession();
  const parsed = projectIdSchema.safeParse(id);
  if (!parsed.success) return [];
  const rows = await db.project_activity.findMany({
    where: { id_project: parsed.data },
    select: PROJECT_ACTIVITY_SELECT,
    orderBy: [{ created_at: "desc" }, { id_activity: "desc" }],
  });
  return rows.map(toProjectActivity);
}
