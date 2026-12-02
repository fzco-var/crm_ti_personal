import type { Client } from "@/features/clients/types/client";
import { PROJECT_STATUSES } from "@/features/projects/constants";
import type {
  MilestoneFormValues,
  Project,
  ProjectActivity,
  ProjectFormValues,
  ProjectPriority,
  ProjectStatus,
} from "@/features/projects/types/project";
import { formatDate, formatDays, getDaysUntil } from "@/features/tickets/utils";
import { normalizeText } from "@/lib/text";

/*
 * Las fechas son textos "2026-11-26", como en tickets: se comparan con < y >,
 * y los cálculos usan UTC para que el cambio de hora no altere los días.
 * Los contactos son los de `listClients()`, que la página pasa como lista.
 */

export type ProjectSortKey = "name" | "client" | "status" | "end";

export interface ProjectsSort {
  key: ProjectSortKey;
  direction: "ascending" | "descending";
}

function getStatusOrder(status: ProjectStatus) {
  return PROJECT_STATUSES.indexOf(status);
}

// Códigos

/** 21 → "PRJ-021"; 1234 → "PRJ-1234". */
export function formatProjectCode(number: number) {
  return `PRJ-${String(number).padStart(3, "0")}`;
}

/** El código siguiente al mayor de la lista, contando los archivados. */
export function getNextProjectCode(projects: Pick<Project, "code">[]) {
  const max = projects.reduce(
    (current, { code }) => Math.max(current, Number(code.slice(4)) || 0),
    0,
  );
  return formatProjectCode(max + 1);
}

/** Proyecto con el mismo nombre, sin tildes ni mayúsculas, archivados incluidos. */
export function findProjectByName(
  projects: Project[],
  name: string,
  excludeId?: string,
) {
  const text = normalizeText(name.trim());
  return projects.find(
    (project) =>
      project.id !== excludeId && normalizeText(project.name) === text,
  );
}

// Contactos

/** Un contacto nulo o que no está en la lista no se encuentra. */
export function findProjectClient(clients: Client[], clientId: string | null) {
  return clientId ? clients.find(({ id }) => id === clientId) : undefined;
}

export function getClientName(clients: Client[], clientId: string | null) {
  const client = findProjectClient(clients, clientId);
  return client ? `${client.firstName} ${client.lastName}` : "";
}

/** La empresa del proyecto es la de su contacto principal. */
export function getProjectCompany(
  clients: Client[],
  { clientId }: Pick<Project, "clientId">,
) {
  return findProjectClient(clients, clientId)?.company ?? "";
}

/** Clientes de la empresa del proyecto, con el contacto principal primero. */
export function getProjectContacts(
  clients: Client[],
  project: Pick<Project, "clientId">,
) {
  const company = getProjectCompany(clients, project);
  if (!company) return [];
  const contacts = clients.filter((client) => client.company === company);
  return [
    ...contacts.filter(({ id }) => id === project.clientId),
    ...contacts.filter(({ id }) => id !== project.clientId),
  ];
}

/** Los proyectos no archivados del contacto. */
export function getProjectsByClient(projects: Project[], clientId: string) {
  return projects.filter(
    (project) => project.clientId === clientId && !project.archivedAt,
  );
}

export function formatProjectCount(count: number) {
  return count === 1 ? "1 proyecto" : `${count} proyectos`;
}

// Atrasado y próximo cuentan los días desde hoy hasta el término.

export function isOverdue({ status, endDate }: Project, today: string) {
  return status !== "Completado" && getDaysUntil(endDate, today) < 0;
}

export function isDueSoon({ status, endDate }: Project, today: string) {
  const days = getDaysUntil(endDate, today);
  return status !== "Completado" && days >= 0 && days <= 7;
}

/** "Terminado", "Vence hoy", "Atrasado 3 días" o "En 4 días". */
export function getEndText({ status, endDate }: Project, today: string) {
  if (status === "Completado") return "Terminado";
  const days = getDaysUntil(endDate, today);
  if (days === 0) return "Vence hoy";
  if (days < 0) return `Atrasado ${formatDays(-days)}`;
  return `En ${formatDays(days)}`;
}

/** Nombre, código, contacto y empresa, sin mayúsculas ni tildes. */
export function matchesProjectSearch(
  clients: Client[],
  project: Project,
  query: string,
) {
  const text = normalizeText(query);
  if (!text) return true;
  return normalizeText(
    [
      project.name,
      project.code,
      getClientName(clients, project.clientId),
      getProjectCompany(clients, project),
    ].join(" "),
  ).includes(text);
}

/** Por cliente, los proyectos sin contacto van al final en ambos sentidos. */
export function sortProjects(
  clients: Client[],
  list: Project[],
  { key, direction }: ProjectsSort,
) {
  const sign = direction === "ascending" ? 1 : -1;
  const names = new Map(
    list.map((project) => [
      project.id,
      getClientName(clients, project.clientId),
    ]),
  );
  const compare: Record<ProjectSortKey, (a: Project, b: Project) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, "es") * sign,
    client: (a, b) => {
      const nameA = names.get(a.id) ?? "";
      const nameB = names.get(b.id) ?? "";
      if (!nameA || !nameB) return Number(!nameA) - Number(!nameB);
      return nameA.localeCompare(nameB, "es") * sign;
    },
    status: (a, b) =>
      (getStatusOrder(a.status) - getStatusOrder(b.status)) * sign,
    end: (a, b) => a.endDate.localeCompare(b.endDate) * sign,
  };
  return [...list].sort(compare[key]);
}

// Fechas

/** Como `Date#setMonth`: el 31 de enero + 1 mes es el 3 de marzo. */
export function addMonths(date: string, months: number) {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result.toISOString().slice(0, 10);
}

/** Días entre inicio y término, o nula si falta alguna fecha. */
export function getDurationDays(startDate: string, endDate: string) {
  if (!startDate || !endDate) return null;
  return getDaysUntil(endDate, startDate);
}

/** "10 días", "6 semanas (42 días)" o "3 meses (90 días)". */
export function formatDurationText(days: number) {
  if (days < 14) return formatDays(days);
  const rounded =
    days < 70
      ? `${Math.round(days / 7)} semanas`
      : `${Math.round(days / 30)} meses`;
  return `${rounded} (${days} días)`;
}

export function isWeekend(date: string) {
  const day = new Date(date).getUTCDay();
  return day === 0 || day === 6;
}

/** Término de la vista previa: "Vence hoy", "Hace 5 días" o "En 30 días". */
export function getPreviewEndText(endDate: string, today: string) {
  const days = getDaysUntil(endDate, today);
  if (days === 0) return "Vence hoy";
  if (days < 0) return `Hace ${formatDays(-days)}`;
  return `En ${formatDays(days)}`;
}

/** "+7 días" o "-1 día". */
export function formatDayDelta(days: number) {
  return `${days > 0 ? "+" : ""}${days} ${Math.abs(days) === 1 ? "día" : "días"}`;
}

/** Posición en la línea de tiempo, entre 0 y 100. */
export function getTimelinePercent(
  date: string,
  startDate: string,
  endDate: string,
) {
  const total = getDurationDays(startDate, endDate);
  if (!total || total <= 0) return 0;
  const percent = (getDaysUntil(date, startDate) / total) * 100;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/** Fecha local del navegador de un instante ISO, como "2026-11-26". */
function toLocalDate(iso: string) {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * "Hito «MVP» completado · 16 nov 2026", o "… · ahora" si es de hoy. Usa la
 * fecha local de `createdAt`, como `useToday`: lo recién guardado siempre es
 * de hoy, también de noche en Chile, cuando en UTC ya es el día siguiente.
 * Solo se llama en el navegador.
 */
export function formatHistoryEntry(
  { text, createdAt }: Pick<ProjectActivity, "text" | "createdAt">,
  today: string,
) {
  const date = toLocalDate(createdAt);
  const when = getDaysUntil(today, date) === 0 ? "ahora" : formatDate(date);
  return `${text} · ${when}`;
}

/** Los campos de un guardado, ya validados: los hitos con `date`. */
export interface ProjectSaveValues {
  name: string;
  clientId: string;
  description: string;
  status: ProjectStatus;
  priority: ProjectPriority;
  startDate: string;
  endDate: string;
  milestones: { name: string; date: string; done: boolean }[];
}

/** Si el guardado cambia algo respecto a lo guardado. */
export function hasProjectChanges(
  original: Project,
  values: ProjectSaveValues,
) {
  return (
    original.name !== values.name ||
    original.clientId !== values.clientId ||
    original.description !== values.description ||
    original.status !== values.status ||
    original.priority !== values.priority ||
    original.startDate !== values.startDate ||
    original.endDate !== values.endDate ||
    original.milestones.length !== values.milestones.length ||
    original.milestones.some(
      (milestone, index) =>
        milestone.name !== values.milestones[index].name ||
        milestone.dueDate !== values.milestones[index].date ||
        milestone.done !== values.milestones[index].done,
    )
  );
}

/**
 * Las entradas del historial de un guardado, comparando con lo guardado, en
 * el orden en que se muestran: estado, término e hitos completados (en el
 * orden del formulario). Un hito cuenta si está hecho y ningún hito hecho de
 * lo guardado tenía su nombre. El motivo solo se usa si cambió el término.
 */
export function getUpdateEntries(
  original: Project,
  values: ProjectSaveValues,
  reason: string,
): Pick<ProjectActivity, "action" | "text">[] {
  const entries: Pick<ProjectActivity, "action" | "text">[] = [];
  if (values.status !== original.status) {
    entries.push({
      action: "status_changed",
      text: `Estado: ${original.status} → ${values.status}`,
    });
  }
  if (values.endDate !== original.endDate) {
    const delta = getDaysUntil(values.endDate, original.endDate);
    const motive = reason ? ` · motivo: ${reason}` : "";
    entries.push({
      action: "end_moved",
      text: `Término movido ${formatDayDelta(delta)}${motive}`,
    });
  }
  const doneNames = new Set(
    original.milestones.filter(({ done }) => done).map(({ name }) => name),
  );
  for (const milestone of values.milestones) {
    if (milestone.done && !doneNames.has(milestone.name)) {
      entries.push({
        action: "milestone_done",
        text: `Hito «${milestone.name}» completado`,
      });
    }
  }
  return entries;
}

/** "Vencido hace 2 días", o nulo si está hecho o no ha vencido. */
export function getMilestoneOverdueText(
  { date, done }: MilestoneFormValues,
  today: string,
) {
  if (done || !date || date >= today) return null;
  return `Vencido hace ${formatDays(getDaysUntil(today, date))}`;
}

// Validación: el resto está en `features/projects/schemas.ts`.

export function isEndBeforeStart(startDate: string, endDate: string) {
  return Boolean(startDate && endDate && endDate < startDate);
}

// Formularios

/** Valores de edición de un proyecto guardado; sin contacto, `clientId` es "". */
export function toProjectFormValues(project: Project): ProjectFormValues {
  return {
    name: project.name,
    clientId: project.clientId ?? "",
    description: project.description,
    status: project.status,
    priority: project.priority,
    startDate: project.startDate,
    endDate: project.endDate,
    milestones: project.milestones.map((milestone, index) => ({
      key: `m${index + 1}`,
      name: milestone.name,
      date: milestone.dueDate,
      done: milestone.done,
    })),
  };
}

/** Compara los hitos sin tener en cuenta su `key`. */
export function areMilestonesEqual(
  a: MilestoneFormValues[],
  b: MilestoneFormValues[],
) {
  return (
    a.length === b.length &&
    a.every(
      (milestone, index) =>
        milestone.name === b[index].name &&
        milestone.date === b[index].date &&
        milestone.done === b[index].done,
    )
  );
}
