"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Breadcrumb } from "@/components/breadcrumb";
import { PlusIcon, ProjectsIcon, SearchIcon } from "@/components/icons";
import { TONE_DOT_CLASSES, type Tone } from "@/components/tone";
import { useToday } from "@/components/use-today";
import { can } from "@/features/auth/utils";
import {
  PROJECT_COLUMNS,
  ProjectsTable,
} from "@/features/projects/components/projects-table";
import { PROJECT_STATUSES } from "@/features/projects/constants";
import type { Client } from "@/features/clients/types/client";
import type { Project, ProjectStatus } from "@/features/projects/types/project";
import {
  type ProjectsSort,
  formatProjectCount,
  isDueSoon,
  isOverdue,
  matchesProjectSearch,
} from "@/features/projects/utils";
import type { PermissionKey } from "@/features/roles/types/role";

type StatusFilter = ProjectStatus | "Todos";

const STATUS_FILTERS: StatusFilter[] = ["Todos", ...PROJECT_STATUSES];

const SUMMARY_TILES: {
  label: string;
  tone: Tone;
  count: (projects: Project[], today: string) => number;
}[] = [
  {
    label: "En curso",
    tone: "blue",
    count: (list) => filterByStatus(list, "En curso").length,
  },
  {
    label: "Atrasados",
    tone: "red",
    count: (list, today) =>
      list.filter((project) => isOverdue(project, today)).length,
  },
  {
    label: "Vencen en 7 días",
    tone: "amber",
    count: (list, today) =>
      list.filter((project) => isDueSoon(project, today)).length,
  },
  {
    label: "Completados",
    tone: "green",
    count: (list) => filterByStatus(list, "Completado").length,
  },
];

function filterByStatus(projects: Project[], filter: StatusFilter) {
  if (filter === "Todos") return projects;
  return projects.filter(({ status }) => status === filter);
}

function isArchived({ archivedAt }: Project) {
  return archivedAt !== null;
}

/** Cuenta solo los no archivados: "8 proyectos · 6 activos". */
function getSummary(projects: Project[], total: number) {
  if (total === 0) return "Todavía no hay proyectos.";
  const active = projects.filter(({ status }) => status !== "Completado");
  return `${formatProjectCount(projects.length)} · ${active.length} ${active.length === 1 ? "activo" : "activos"}`;
}

/**
 * Atrasado y próximo dependen de hoy, que solo se conoce en el navegador:
 * hasta entonces, el listado muestra que está cargando.
 */
export function ProjectsList({
  projects,
  clients,
  permissions,
}: {
  projects: Project[];
  clients: Client[];
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}) {
  const today = useToday();

  if (!today) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando proyectos…
        </p>
      </div>
    );
  }
  return (
    <List
      projects={projects}
      clients={clients}
      permissions={permissions}
      today={today}
    />
  );
}

/**
 * Por defecto muestra los no archivados; el chip "Archivados" cambia la
 * vista a los archivados. Los chips de estado, "Solo atrasados", la
 * búsqueda, el pie y el orden trabajan sobre la vista actual, pero el resumen
 * y los totales cuentan siempre los no archivados. Activity conserva
 * búsqueda, filtros y orden al volver al listado.
 */
function List({
  projects,
  clients,
  permissions,
  today,
}: {
  projects: Project[];
  clients: Client[];
  permissions: PermissionKey[];
  today: string;
}) {
  const searchId = useId();
  const overdueId = useId();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("Todos");
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [sort, setSort] = useState<ProjectsSort>({
    key: "end",
    direction: "ascending",
  });

  const activeProjects = projects.filter((project) => !isArchived(project));
  const archivedProjects = projects.filter(isArchived);
  const viewProjects = showArchived ? archivedProjects : activeProjects;
  const visibleProjects = filterByStatus(viewProjects, statusFilter).filter(
    (project) =>
      (!onlyOverdue || isOverdue(project, today)) &&
      matchesProjectSearch(clients, project, search),
  );
  const emptyKind: EmptyKind =
    projects.length === 0
      ? "empty"
      : showArchived && archivedProjects.length === 0
        ? "noArchived"
        : "noResults";
  const sortLabel = PROJECT_COLUMNS.find(
    ({ sortKey }) => sortKey === sort.key,
  )?.label.toLowerCase();

  return (
    <div className="crm-content">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[{ label: "Operación" }, { label: "Proyectos" }]}
          />
          <h1 className="crm-title">Proyectos</h1>
          <p className="text-sm text-ink-muted">
            {getSummary(activeProjects, projects.length)}
          </p>
        </div>
        {can(permissions, "proyectos.crear") && (
          <Link href="/projects/new" className="crm-btn crm-btn-primary">
            <PlusIcon />
            Nuevo proyecto
          </Link>
        )}
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        {SUMMARY_TILES.map(({ label, tone, count }) => (
          <div key={label} className="crm-tile">
            <span className="flex items-center gap-2 text-compact font-semibold text-ink-soft">
              <span
                className={`size-2 rounded-full ${TONE_DOT_CLASSES[tone]}`}
              />
              {label}
            </span>
            <span className="font-mono text-[28px] leading-none font-medium">
              {count(activeProjects, today)}
            </span>
          </div>
        ))}
      </div>

      <section
        aria-label="Listado de proyectos"
        className="flex flex-col overflow-hidden rounded-card border border-line bg-surface"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-4">
          <div className="relative flex max-w-[380px] flex-[1_1_280px]">
            <SearchIcon className="pointer-events-none absolute top-[13px] left-3.5 text-ink-muted" />
            <label htmlFor={searchId} className="sr-only">
              Buscar proyectos
            </label>
            <input
              id={searchId}
              type="search"
              className="crm-field crm-field-sm pl-[42px]"
              placeholder="Buscar por proyecto o cliente"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Filtrar por estado"
              className="flex flex-wrap gap-1.5"
            >
              {STATUS_FILTERS.map((filter) => (
                <button
                  key={filter}
                  type="button"
                  className="crm-chip"
                  aria-pressed={filter === statusFilter}
                  onClick={() => setStatusFilter(filter)}
                >
                  {filter}
                  <span className="font-mono text-xs opacity-75">
                    {filterByStatus(viewProjects, filter).length}
                  </span>
                </button>
              ))}
              <button
                type="button"
                className="crm-chip"
                aria-pressed={showArchived}
                onClick={() => setShowArchived(!showArchived)}
              >
                Archivados
                <span className="font-mono text-xs opacity-75">
                  {archivedProjects.length}
                </span>
              </button>
            </div>
            <label
              htmlFor={overdueId}
              className="flex min-h-9 cursor-pointer items-center gap-2 text-compact font-semibold"
            >
              <input
                id={overdueId}
                type="checkbox"
                className="size-[18px] accent-danger"
                checked={onlyOverdue}
                onChange={(event) => setOnlyOverdue(event.target.checked)}
              />
              Solo atrasados
            </label>
          </div>
        </div>

        {visibleProjects.length > 0 ? (
          <ProjectsTable
            projects={visibleProjects}
            clients={clients}
            sort={sort}
            today={today}
            linkClients={can(permissions, "clientes.ver")}
            onSortChange={setSort}
          />
        ) : (
          <EmptyState kind={emptyKind} />
        )}

        <div className="border-t border-line-soft px-5 py-3.5 text-compact text-ink-muted">
          Mostrando {visibleProjects.length} de {viewProjects.length} proyectos
          · ordenados por {sortLabel}
        </div>
      </section>
    </div>
  );
}

type EmptyKind = "empty" | "noArchived" | "noResults";

const EMPTY_TEXTS: Record<EmptyKind, { title: string; text: string }> = {
  empty: {
    title: "Aún no hay proyectos",
    text: "Crea el primero con “Nuevo proyecto” y asígnalo a un cliente.",
  },
  noArchived: {
    title: "Sin proyectos archivados.",
    text: "Los proyectos que archives desde su ficha aparecen aquí.",
  },
  noResults: {
    title: "Sin resultados",
    text: "Ningún proyecto coincide con la búsqueda o los filtros.",
  },
};

/** "Aún no hay proyectos" solo sin ningún proyecto, activo ni archivado. */
function EmptyState({ kind }: { kind: EmptyKind }) {
  const { title, text } = EMPTY_TEXTS[kind];
  return (
    <div className="flex flex-col items-center gap-2.5 px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-xl bg-canvas text-ink-muted">
        <ProjectsIcon size={22} />
      </span>
      <span className="text-base font-bold">{title}</span>
      <span className="max-w-[380px] text-sm leading-normal text-ink-muted">
        {text}
      </span>
    </div>
  );
}
