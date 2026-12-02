"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon, WarningIcon } from "@/components/icons";
import { TONE_CLASSES } from "@/components/tone";
import { useToday } from "@/components/use-today";
import { ProjectDangerZone } from "@/features/projects/components/project-danger-zone";
import { ProjectDataFields } from "@/features/projects/components/project-data-fields";
import { ProjectDateFields } from "@/features/projects/components/project-date-fields";
import { translateProjectErrors } from "@/features/projects/components/project-errors";
import { ProjectMilestones } from "@/features/projects/components/project-milestones";
import { ProjectSidebar } from "@/features/projects/components/project-sidebar";
import { ProjectStatusBadge } from "@/features/projects/components/project-status-badge";
import { ProjectStatusFields } from "@/features/projects/components/project-status-fields";
import type { Client } from "@/features/clients/types/client";
import type {
  Project,
  ProjectActivity,
  ProjectActivityAction,
  ProjectFormValues,
} from "@/features/projects/types/project";
import {
  hasProjectFieldErrors,
  validateUpdateProject,
} from "@/features/projects/schemas";
import {
  areMilestonesEqual,
  findProjectClient,
  formatDayDelta,
  toProjectFormValues,
} from "@/features/projects/utils";
import {
  formatDate,
  getDaysUntil,
  getTicketsByProject,
} from "@/features/tickets/utils";

type ChangeKey =
  | "name"
  | "clientId"
  | "description"
  | "status"
  | "priority"
  | "dates"
  | "milestones";

// En el orden en que se listan los cambios sin guardar.
const CHANGE_LABELS: [ChangeKey, string][] = [
  ["name", "nombre"],
  ["clientId", "cliente"],
  ["description", "descripción"],
  ["status", "estado"],
  ["priority", "prioridad"],
  ["dates", "fechas"],
  ["milestones", "hitos"],
];

function hasChanged(
  key: ChangeKey,
  values: ProjectFormValues,
  original: ProjectFormValues,
) {
  if (key === "dates") {
    return (
      values.startDate !== original.startDate ||
      values.endDate !== original.endDate
    );
  }
  if (key === "milestones") {
    return !areMilestonesEqual(values.milestones, original.milestones);
  }
  return values[key] !== original[key];
}

function getChanges(values: ProjectFormValues, original: ProjectFormValues) {
  return CHANGE_LABELS.filter(([key]) => hasChanged(key, values, original)).map(
    ([key, label]) =>
      key === "status"
        ? `estado (${original.status} → ${values.status})`
        : label,
  );
}

/** Una entrada local del historial, hasta que guardar escriba en la base. */
function createEntry(
  action: ProjectActivityAction,
  text: string,
): ProjectActivity {
  return {
    id: crypto.randomUUID(),
    action,
    text,
    createdAt: new Date().toISOString(),
  };
}

/** Entradas que añade guardar: cambio de estado y término movido. */
function getSaveEntries(
  values: ProjectFormValues,
  original: ProjectFormValues,
  reason: string,
): ProjectActivity[] {
  const entries: ProjectActivity[] = [];
  if (values.status !== original.status) {
    entries.push(
      createEntry(
        "status_changed",
        `Estado: ${original.status} → ${values.status}`,
      ),
    );
  }
  if (values.endDate && values.endDate !== original.endDate) {
    const delta = getDaysUntil(values.endDate, original.endDate);
    const motive = reason.trim() ? ` · motivo: ${reason.trim()}` : "";
    entries.push(
      createEntry(
        "end_moved",
        `Término movido ${formatDayDelta(delta)}${motive}`,
      ),
    );
  }
  return entries;
}

interface ProjectEditFormProps {
  project: Project;
  /** Todos los proyectos. */
  projects: Project[];
  /** Todos los contactos, también los archivados. */
  clients: Client[];
  /** De la entrada más reciente a la más antigua. */
  activity: ProjectActivity[];
  /** Viene del alta (`?created=1`): muestra "Proyecto … creado para …". */
  created?: boolean;
}

/** "Proyecto PRJ-026 «Migración a la nube» creado para Andrea Valdés (…)". */
function getCreatedText(project: Project, clients: Client[]) {
  const client = findProjectClient(clients, project.clientId);
  const owner = client
    ? ` para ${client.firstName} ${client.lastName} (${client.company})`
    : "";
  return `Proyecto ${project.code} «${project.name}» creado${owner}. Termina el ${formatDate(project.endDate)}.`;
}

/**
 * `bfcacheId` reinicia la edición al entrar por un enlace, no con atrás.
 * Las fechas dependen del día del navegador: sin él, no hay formulario.
 */
export function ProjectEditForm(props: ProjectEditFormProps) {
  const { bfcacheId } = useRouter();
  const today = useToday();

  if (!today) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando proyecto…
        </p>
      </div>
    );
  }
  return <EditForm key={bfcacheId} {...props} today={today} />;
}

function EditForm({
  project,
  projects,
  clients,
  activity,
  created = false,
  today,
}: ProjectEditFormProps & { today: string }) {
  const [original, setOriginal] = useState(() => toProjectFormValues(project));
  const [values, setValues] = useState(original);
  const [reason, setReason] = useState("");
  const [history, setHistory] = useState(activity);
  const [tried, setTried] = useState(false);
  const [notice, setNotice] = useState("");
  const [createdOpen, setCreatedOpen] = useState(created);
  const [archived, setArchived] = useState(project.archivedAt !== null);
  const [deleted, setDeleted] = useState(false);

  const changes = getChanges(values, original);
  const codes = validateUpdateProject(values, reason);
  const errors = translateProjectErrors(codes, { mode: "edit", tried });
  const isValid = !hasProjectFieldErrors(codes);
  const pending = values.milestones.filter(({ done }) => !done).length;

  function change(patch: Partial<ProjectFormValues>) {
    setValues((current) => ({ ...current, ...patch }));
    setCreatedOpen(false);
  }

  function save() {
    if (!isValid) {
      setTried(true);
      return;
    }
    // Los hitos sin nombre ni fecha se descartan al guardar.
    const saved = {
      ...values,
      milestones: values.milestones.filter(
        ({ name, date }) => name.trim() || date,
      ),
    };
    setHistory([...getSaveEntries(values, original, reason), ...history]);
    setValues(saved);
    setOriginal(saved);
    setReason("");
    setTried(false);
    setNotice(`Cambios guardados (${changes.length}).`);
  }

  function discard() {
    setValues(original);
    setReason("");
    setTried(false);
  }

  function toggleArchive() {
    setNotice(archived ? "Proyecto restaurado." : "Proyecto archivado.");
    setArchived(!archived);
  }

  function deleteProject() {
    setDeleted(true);
    setNotice(`Proyecto ${project.code} eliminado.`);
  }

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-col gap-4">
        <Breadcrumb
          items={[
            { label: "Operación" },
            { label: "Proyectos", href: "/projects" },
            { label: project.code },
          ]}
        />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
                Editar proyecto
              </h1>
              <ProjectStatusBadge status={original.status} />
              {archived && (
                <span className={`crm-badge ${TONE_CLASSES.gray}`}>
                  Archivado
                </span>
              )}
            </div>
            <span className="text-sm text-ink-muted">
              <span className="font-mono">{project.code}</span> ·{" "}
              {original.name}
              {!findProjectClient(clients, original.clientId) &&
                " · Sin contacto"}{" "}
              · creado el {formatDate(project.createdAt.slice(0, 10))}
            </span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link href="/projects" className="crm-btn crm-btn-secondary">
              Volver
            </Link>
            <button
              type="submit"
              className="crm-btn crm-btn-primary"
              disabled={changes.length === 0 || deleted}
            >
              <CheckIcon />
              Guardar cambios
            </button>
          </div>
        </div>
      </div>

      {changes.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-control border border-line-strong bg-surface px-4 py-3 text-sm"
        >
          <span className="size-2 rounded-full bg-accent" />
          <span className="min-w-0 flex-[1_1_220px]">
            <strong>
              {changes.length === 1 ? "1 cambio" : `${changes.length} cambios`}
            </strong>{" "}
            sin guardar: {changes.join(", ")}
          </span>
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            disabled={deleted}
            onClick={discard}
          >
            Descartar
          </button>
        </div>
      )}

      {createdOpen && (
        <Alert variant="success" onClose={() => setCreatedOpen(false)}>
          {getCreatedText(project, clients)}
        </Alert>
      )}

      {notice && (
        <Alert
          variant="success"
          action={
            deleted && (
              <Link
                href="/projects"
                className="crm-hit font-bold text-tone-green-fg underline"
              >
                Ver listado
              </Link>
            )
          }
          onClose={deleted ? undefined : () => setNotice("")}
        >
          {notice}
        </Alert>
      )}

      {tried && !isValid && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <ProjectDataFields
            values={values}
            projects={projects}
            clients={clients}
            errors={errors}
            original={original}
            disabled={deleted}
            onChange={change}
          />
          <ProjectStatusFields
            values={values}
            original={original}
            disabled={deleted}
            onChange={change}
            notice={
              values.status === "Completado" &&
              pending > 0 && (
                <PendingNotice
                  pending={pending}
                  disabled={deleted}
                  onCompleteAll={() =>
                    change({
                      milestones: values.milestones.map((milestone) => ({
                        ...milestone,
                        done: true,
                      })),
                    })
                  }
                />
              )
            }
          />
          <ProjectDateFields
            values={values}
            errors={errors}
            today={today}
            original={original}
            reason={reason}
            onReasonChange={setReason}
            disabled={deleted}
            onChange={change}
          />
          <ProjectMilestones
            milestones={values.milestones}
            startDate={values.startDate}
            endDate={values.endDate}
            today={today}
            errors={errors.milestoneErrors}
            error={errors.milestones}
            original={original.milestones}
            disabled={deleted}
            onChange={(milestones) => change({ milestones })}
          />
          <ProjectDangerZone
            archived={archived}
            ticketCount={getTicketsByProject(project.id).length}
            disabled={deleted}
            onToggleArchive={toggleArchive}
            onDelete={deleteProject}
          />
        </div>
        <ProjectSidebar
          projectId={project.id}
          values={values}
          history={history}
          today={today}
        />
      </div>
    </form>
  );
}

function PendingNotice({
  pending,
  disabled,
  onCompleteAll,
}: {
  pending: number;
  disabled: boolean;
  onCompleteAll: () => void;
}) {
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-2.5 rounded-control border border-tone-amber-line bg-tone-amber-bg px-3.5 py-3 text-sm leading-[1.45] text-tone-amber-fg"
    >
      <WarningIcon className="flex-none text-warning" />
      <span className="min-w-[200px] flex-1">
        Lo marcas como completado pero quedan{" "}
        <strong>{pending === 1 ? "1 hito" : `${pending} hitos`}</strong>{" "}
        pendientes.
      </span>
      <button
        type="button"
        className="crm-btn crm-btn-sm crm-btn-secondary border-tone-amber-line text-tone-amber-fg"
        disabled={disabled}
        onClick={onCompleteAll}
      >
        Marcar todos como hechos
      </button>
    </div>
  );
}
