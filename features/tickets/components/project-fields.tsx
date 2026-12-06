"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import { Alert } from "@/components/alert";
import { FieldError, FieldLabel } from "@/components/form-field";
import { TONE_CLASSES } from "@/components/tone";
import type { Client } from "@/features/clients/types/client";
import { PROJECT_STATUS_TONES } from "@/features/projects/constants";
import type { Project } from "@/features/projects/types/project";
import {
  getProjectCompany,
  getProjectContacts,
} from "@/features/projects/utils";
import { SAVED_USER_REQUESTER } from "@/features/tickets/constants";
import type {
  Ticket,
  TicketFormErrors,
  TicketFormValues,
} from "@/features/tickets/types/ticket";
import {
  findDuplicateTicket,
  formatDays,
  getDaysUntil,
  getRequesterUserName,
  getTicketsByProject,
} from "@/features/tickets/utils";

// Valor del `select` para `requesterId: null`.
const ME = "me";

function getProjectNotice({ status, endDate }: Project, today: string | null) {
  if (status === "Completado") {
    return "Este proyecto ya está completado. Si es un bug nuevo, quizás corresponde a la mantención del cliente o a un proyecto nuevo.";
  }
  const days = today ? getDaysUntil(endDate, today) : 0;
  if (days < 0) {
    return `Este proyecto está atrasado ${formatDays(-days)}.`;
  }
  if (status === "En pausa") {
    return "Este proyecto está en pausa. El ticket se creará igual, pero tenlo en cuenta al priorizar.";
  }
  return "";
}

export function findProject(projects: Project[], projectId: string) {
  return projectId ? projects.find(({ id }) => id === projectId) : undefined;
}

/**
 * Los no archivados, más el guardado aunque esté archivado, por código.
 */
function getProjectOptions(projects: Project[], savedProjectId = "") {
  return projects
    .filter(({ id, archivedAt }) => !archivedAt || id === savedProjectId)
    .sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Los contactos no archivados de la empresa del proyecto, con el principal
 * primero, más el solicitante guardado aunque esté archivado.
 */
export function getRequesterOptions(
  clients: Client[],
  project: Project,
  savedRequesterId: string | null = null,
) {
  return getProjectContacts(clients, project).filter(
    ({ id, archivedAt }) => !archivedAt || id === savedRequesterId,
  );
}

/** El primer contacto no archivado del proyecto, o ninguno. */
function getDefaultRequester(clients: Client[], project: Project) {
  return getRequesterOptions(clients, project)[0]?.id ?? "";
}

interface ProjectFieldsProps {
  values: TicketFormValues;
  errors: TicketFormErrors;
  projects: Project[];
  clients: Client[];
  tickets: Ticket[];
  today: string | null;
  onChange: (changes: Partial<TicketFormValues>) => void;
  /** Solo en el alta: el cliente de `?client=`. */
  clientId?: string;
  /** Valores guardados. Solo en la edición: marca los cambios. */
  original?: TicketFormValues;
  /**
   * Solo en la edición: el usuario solicitante guardado, que el selector
   * ofrece si es de otro (`SAVED_USER_REQUESTER`).
   */
  savedRequesterUser?: Ticket["requesterUser"];
  /** El rol tiene `proyectos.ver`: muestra "Ver proyecto …". */
  linkProject: boolean;
}

/**
 * Proyecto y solicitante. En el alta, con `clientId`, los proyectos de su
 * empresa van primero y él pasa a ser el solicitante. En la edición solo hay
 * dos campos, dentro de la sección "Detalle".
 */
export function ProjectFields(props: ProjectFieldsProps) {
  return props.original ? (
    <EditProjectFields {...props} original={props.original} />
  ) : (
    <NewProjectFields {...props} />
  );
}

function NewProjectFields({
  values,
  errors,
  projects,
  clients,
  tickets,
  today,
  clientId,
  linkProject,
  onChange,
}: ProjectFieldsProps) {
  const id = useId();
  const project = findProject(projects, values.projectId);
  const client = clients.find(({ id: other }) => other === clientId);
  const options = getProjectOptions(projects);

  function changeProject(projectId: string) {
    const newProject = findProject(projects, projectId);
    if (!newProject) {
      onChange({ projectId, requesterId: null });
      return;
    }
    const isClientProject =
      client && getProjectCompany(clients, newProject) === client.company;
    onChange({
      projectId,
      requesterId: isClientProject
        ? client.id
        : getDefaultRequester(clients, newProject),
    });
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-heading`} className="crm-heading">
          Proyecto vinculado
        </h2>
        <p className="text-sm text-ink-muted">
          El ticket queda asociado al ID del proyecto.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-project`}>Proyecto</FieldLabel>
        <select
          id={`${id}-project`}
          className="crm-field px-3"
          value={values.projectId}
          aria-invalid={errors.projectId ? true : undefined}
          aria-describedby={errors.projectId ? `${id}-error` : undefined}
          onChange={(event) => changeProject(event.target.value)}
        >
          <option value="">Elige un proyecto</option>
          {client ? (
            <ClientProjectOptions
              projects={options}
              clients={clients}
              company={client.company}
            />
          ) : (
            <ProjectOptions projects={options} />
          )}
        </select>
        <FieldError id={`${id}-error`}>{errors.projectId}</FieldError>
        {project && linkProject && <ProjectLink project={project} />}
      </div>

      {project && (
        <ProjectSummary project={project} clients={clients} tickets={tickets} />
      )}
      {project && getProjectNotice(project, today) && (
        <Alert variant="warning">{getProjectNotice(project, today)}</Alert>
      )}
      <DuplicateNotice
        tickets={tickets}
        title={values.title}
        projectId={values.projectId}
      />

      {project && (
        <RequesterField
          contacts={getRequesterOptions(clients, project)}
          requesterId={values.requesterId}
          error={errors.requesterId}
          onChange={(requesterId) => onChange({ requesterId })}
        />
      )}
    </section>
  );
}

/**
 * Un solicitante ajeno a la empresa del nuevo proyecto pasa al principal; "Yo"
 * y el usuario solicitante guardado se conservan. Sin proyecto o sin
 * solicitante guardados, el selector ofrece la opción vacía, que no se puede
 * guardar.
 */
function EditProjectFields({
  values,
  errors,
  projects,
  clients,
  original,
  savedRequesterUser,
  linkProject,
  onChange,
}: ProjectFieldsProps & { original: TicketFormValues }) {
  const id = useId();
  const project = findProject(projects, values.projectId);
  const originalProject = findProject(projects, original.projectId);
  const moved = values.projectId !== original.projectId;
  const contacts = project
    ? getRequesterOptions(clients, project, original.requesterId)
    : [];

  function changeProject(projectId: string) {
    const newProject = findProject(projects, projectId);
    if (!newProject) return;
    const keepsRequester =
      values.requesterId === null ||
      values.requesterId === SAVED_USER_REQUESTER ||
      getRequesterOptions(clients, newProject, original.requesterId).some(
        ({ id: contactId }) => contactId === values.requesterId,
      );
    onChange({
      projectId,
      requesterId: keepsRequester
        ? values.requesterId
        : getDefaultRequester(clients, newProject),
    });
  }

  function getMoveText() {
    if (!project) return "";
    if (!originalProject) return `Se moverá a ${project.code}.`;
    const from = getProjectCompany(clients, originalProject);
    const to = getProjectCompany(clients, project);
    const companyText =
      from === to ? "" : ` (cambia de cliente: ${from} → ${to})`;
    return `Se moverá de ${originalProject.code} a ${project.code}${companyText}.`;
  }

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-5">
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-project`} modified={moved}>
          Proyecto
        </FieldLabel>
        <select
          id={`${id}-project`}
          className="crm-field px-3 text-sm"
          value={values.projectId}
          aria-invalid={errors.projectId ? true : undefined}
          aria-describedby={
            [errors.projectId && `${id}-error`, moved && `${id}-move`]
              .filter(Boolean)
              .join(" ") || undefined
          }
          onChange={(event) => changeProject(event.target.value)}
        >
          {!original.projectId && <option value="">Sin proyecto</option>}
          <ProjectOptions
            projects={getProjectOptions(projects, original.projectId)}
          />
        </select>
        <FieldError id={`${id}-error`}>{errors.projectId}</FieldError>
        {moved && (
          <span
            id={`${id}-move`}
            className="text-compact leading-[1.45] text-tone-amber-fg"
          >
            {getMoveText()}
          </span>
        )}
        {project && linkProject && <ProjectLink project={project} />}
      </div>
      {project && (
        <RequesterField
          contacts={contacts}
          requesterId={values.requesterId}
          allowEmpty={original.requesterId === ""}
          savedUser={
            original.requesterId === SAVED_USER_REQUESTER
              ? savedRequesterUser
              : null
          }
          error={errors.requesterId}
          modified={values.requesterId !== original.requesterId}
          onChange={(requesterId) => onChange({ requesterId })}
        />
      )}
    </div>
  );
}

function ProjectOptions({ projects }: { projects: Project[] }) {
  return projects.map(({ id, code, name, archivedAt }) => (
    <option key={id} value={id}>
      {code} · {name}
      {archivedAt ? " (archivado)" : ""}
    </option>
  ));
}

function ClientProjectOptions({
  projects,
  clients,
  company,
}: {
  projects: Project[];
  clients: Client[];
  company: string;
}) {
  const own = projects.filter(
    (project) => getProjectCompany(clients, project) === company,
  );
  const others = projects.filter((project) => !own.includes(project));

  return (
    <>
      <optgroup label={`Proyectos de ${company}`}>
        <ProjectOptions projects={own} />
      </optgroup>
      <optgroup label="Otros proyectos">
        <ProjectOptions projects={others} />
      </optgroup>
    </>
  );
}

function ProjectLink({ project }: { project: Project }) {
  return (
    <Link
      href={`/projects/${project.id}`}
      className="crm-link self-start text-compact font-bold"
    >
      Ver proyecto {project.code}
    </Link>
  );
}

function ProjectSummary({
  project,
  clients,
  tickets,
}: {
  project: Project;
  clients: Client[];
  tickets: Ticket[];
}) {
  const openCount = getTicketsByProject(tickets, project.id).filter(
    ({ status }) => status !== "Cerrado",
  ).length;

  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-4 rounded-xl bg-surface-muted p-4">
      <SummaryItem label="Cliente" className="flex-[1_1_200px]">
        <span className="text-sm font-bold">
          {getProjectCompany(clients, project) || "Sin contacto"}
        </span>
      </SummaryItem>
      <SummaryItem label="Estado" className="flex-[1_1_140px]">
        <span
          className={`crm-badge self-start ${TONE_CLASSES[PROJECT_STATUS_TONES[project.status]]}`}
        >
          <span className="size-1.5 rounded-full bg-current" />
          {project.status}
        </span>
      </SummaryItem>
      <SummaryItem label="Tickets sin cerrar" className="flex-[1_1_140px]">
        <span className="font-mono text-sm">{openCount}</span>
      </SummaryItem>
    </dl>
  );
}

function SummaryItem({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <dt className="text-xs font-bold tracking-[0.04em] text-ink-muted uppercase">
        {label}
      </dt>
      <dd className="flex flex-col">{children}</dd>
    </div>
  );
}

function DuplicateNotice({
  tickets,
  title,
  projectId,
}: {
  tickets: Ticket[];
  title: string;
  projectId: string;
}) {
  const duplicate = findDuplicateTicket(tickets, title, projectId);
  if (!duplicate) return null;

  return (
    <Alert variant="warning">
      ¿Es el mismo que <strong className="font-mono">{duplicate.code}</strong> «
      {duplicate.title}» ({duplicate.status.toLowerCase()})? Revísalo antes de
      duplicar.
    </Alert>
  );
}

/** "<Nombre> (usuario)", "<Nombre> (eliminado)" o "Usuario eliminado". */
function getSavedUserLabel({ id, name }: NonNullable<Ticket["requesterUser"]>) {
  return id ? `${name} (usuario)` : getRequesterUserName({ id, name });
}

/**
 * `allowEmpty`: el solicitante guardado se eliminó; la opción vacía no se
 * puede guardar. `savedUser`: el usuario solicitante guardado de otro, que
 * elegido no cambia nada.
 */
function RequesterField({
  contacts,
  requesterId,
  allowEmpty,
  savedUser,
  error,
  modified,
  onChange,
}: {
  contacts: Client[];
  requesterId: string | null;
  allowEmpty?: boolean;
  savedUser?: Ticket["requesterUser"];
  error?: string;
  modified?: boolean;
  onChange: (requesterId: string | null) => void;
}) {
  const id = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id} modified={modified}>
        Solicitado por
      </FieldLabel>
      <select
        id={id}
        className="crm-field px-3"
        value={requesterId ?? ME}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) =>
          onChange(event.target.value === ME ? null : event.target.value)
        }
      >
        {(allowEmpty || requesterId === "") && (
          <option value="">Sin solicitante</option>
        )}
        {savedUser && (
          <option value={SAVED_USER_REQUESTER}>
            {getSavedUserLabel(savedUser)}
          </option>
        )}
        {contacts.map((contact) => (
          <option key={contact.id} value={contact.id}>
            {contact.firstName} {contact.lastName} · {contact.role}
            {contact.archivedAt ? " (archivado)" : ""}
          </option>
        ))}
        <option value={ME}>Yo (lo detecté yo)</option>
      </select>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}
