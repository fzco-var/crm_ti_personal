"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { FieldError, FieldLabel, TextField } from "@/components/form-field";
import { CheckIcon } from "@/components/icons";
import { TONE_DOT_CLASSES } from "@/components/tone";
import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import { PillRadioGroup } from "@/components/pill-radio-group";
import {
  findProject,
  ProjectFields,
} from "@/features/tickets/components/project-fields";
import { StatusFields } from "@/features/tickets/components/status-fields";
import { TicketStatusBadge } from "@/features/tickets/components/ticket-status-badge";
import {
  TicketActivity,
  type TicketChange,
} from "@/features/tickets/components/ticket-activity";
import { TicketDangerZone } from "@/features/tickets/components/ticket-danger-zone";
import { TicketSidebar } from "@/features/tickets/components/ticket-sidebar";
import { useNow, useToday } from "@/components/use-today";
import { READ_ONLY_TEXT } from "@/features/auth/constants";
import { can } from "@/features/auth/utils";
import type { PermissionKey } from "@/features/roles/types/role";
import {
  TICKET_MAX_LENGTH,
  TICKET_PRIORITIES,
  TICKET_STATUS_TONES,
  TICKET_TYPES,
} from "@/features/tickets/constants";
import type {
  Ticket,
  TicketActivity as ActivityEntry,
  TicketFormErrors,
  TicketFormValues,
  TicketStatus,
} from "@/features/tickets/types/ticket";
import {
  getTicketServerCodes,
  translateTicketErrors,
  type TicketServerResult,
} from "@/features/tickets/components/ticket-errors";
import { deleteTicket, updateTicket } from "@/features/tickets/actions";
import {
  hasTicketFieldErrors,
  toTicketInput,
  validateUpdateTicket,
} from "@/features/tickets/schemas";
import {
  findOpening,
  formatDuration,
  getHoursSince,
  isWaitingChanged,
  toTicketFormValues,
} from "@/features/tickets/utils";

const TYPE_OPTIONS = TICKET_TYPES.map((value) => ({ value }));

// Botones rápidos según el estado elegido: solo eligen el estado.
const QUICK_ACTIONS: Record<TicketStatus, TicketStatus[]> = {
  Abierto: ["En curso", "Cerrado"],
  "En curso": ["En espera", "Cerrado"],
  "En espera": ["En curso", "Cerrado"],
  Cerrado: ["Abierto"],
};

const QUICK_LABELS: Record<TicketStatus, string> = {
  "En curso": "Tomar",
  "En espera": "Poner en espera",
  Cerrado: "Resolver y cerrar",
  Abierto: "Reabrir",
};

const CHANGE_LABELS: [keyof TicketFormValues, string][] = [
  ["title", "nombre"],
  ["type", "tipo"],
  ["description", "descripción"],
  ["projectId", "proyecto"],
  ["requesterId", "solicitante"],
  ["status", "estado"],
  ["priority", "prioridad"],
  ["dueDate", "fecha límite"],
];

function getChanges(
  values: TicketFormValues,
  original: TicketFormValues,
): TicketChange[] {
  const changes = CHANGE_LABELS.filter(
    ([field]) => values[field] !== original[field],
  ).map(([field, label]) => ({
    field,
    label:
      field === "status"
        ? `estado (${original.status} → ${values.status})`
        : label,
  }));
  // Si cambia el estado, la espera no cuenta como cambio aparte.
  return isWaitingChanged(original, values)
    ? [...changes, { field: "waitingFor", label: "espera" }]
    : changes;
}

interface TicketEditFormProps {
  ticket: Ticket;
  /** De la entrada más reciente a la más antigua. */
  activity: ActivityEntry[];
  tickets: Ticket[];
  projects: Project[];
  clients: Client[];
  /** Viene del alta (`?created=1`): muestra "Ticket #T-1052 creado.". */
  created?: boolean;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

/**
 * `bfcacheId` reinicia la edición al entrar por un enlace, no con atrás.
 * Los textos de fechas y horas dependen del navegador: sin ellos, no hay
 * formulario.
 */
export function TicketEditForm(props: TicketEditFormProps) {
  const { bfcacheId } = useRouter();
  const today = useToday();
  const now = useNow();

  if (!today || now === null) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando ticket…
        </p>
      </div>
    );
  }
  return <EditForm key={bfcacheId} {...props} today={today} now={now} />;
}

/** La apertura: sin entrada `opened`, la creación y "Contacto eliminado". */
function getOpening(ticket: Ticket, activity: ActivityEntry[]) {
  const opening = findOpening(activity);
  return {
    at: opening?.createdAt ?? ticket.createdAt,
    by: opening?.author ?? "Contacto eliminado",
  };
}

/** "Abierto hace 1 día y 2 horas por …"; antes de la primera hora, "recién". */
function getOpenedText(opening: { at: string; by: string }, now: number) {
  const hours = getHoursSince(opening.at, now);
  const since = hours < 1 ? "recién" : `hace ${formatDuration(hours)}`;
  return `Abierto ${since} por ${opening.by}`;
}

function EditForm({
  ticket,
  activity: initialActivity,
  tickets,
  projects,
  clients,
  created = false,
  permissions,
  today,
  now,
}: TicketEditFormProps & { today: string; now: number }) {
  const canEdit = can(permissions, "tickets.editar");
  const linkProject = can(permissions, "proyectos.ver");
  const [original, setOriginal] = useState(() => toTicketFormValues(ticket));
  const [values, setValues] = useState(original);
  // El usuario solicitante guardado; "Guardar" lo reemplaza por el devuelto.
  const [requesterUser, setRequesterUser] = useState(ticket.requesterUser);
  const [tried, setTried] = useState(false);
  // El aviso del alta se cierra al cambiar cualquier campo.
  const [notice, setNotice] = useState(() =>
    created ? `Ticket ${ticket.code} creado.` : "",
  );
  const [createdNotice, setCreatedNotice] = useState(created);
  const [activity, setActivity] = useState(initialActivity);
  const [deleted, setDeleted] = useState(false);
  const [serverResult, setServerResult] = useState<TicketServerResult | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const [deletePending, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState("");
  const busy = pending || deletePending;
  const opening = getOpening(ticket, initialActivity);

  const changes = getChanges(values, original);
  const codes = validateUpdateTicket(values, original.status);
  const errors = translateTicketErrors(
    { ...getTicketServerCodes(serverResult, values), ...codes },
    { mode: "edit", tried },
  );
  const missingResolution = codes.resolution === "tooShort";
  const isValid = !hasTicketFieldErrors(codes);

  function change(patch: Partial<TicketFormValues>) {
    setValues((current) => ({ ...current, ...patch }));
    if (createdNotice) {
      setCreatedNotice(false);
      setNotice("");
    }
  }

  /**
   * Valida en el navegador y, si pasa, guarda. El ticket devuelto pasa a ser
   * lo guardado y las entradas nuevas aparecen arriba en "Actividad". Si
   * falla, lo escrito se conserva.
   */
  function save() {
    if (pending) return;
    if (!isValid) {
      setTried(true);
      return;
    }
    const submitted = values;
    const count = changes.length;
    const closed =
      submitted.status === "Cerrado" && original.status !== "Cerrado";
    setServerResult(null);
    startTransition(async () => {
      const result = await updateTicket({
        id: ticket.id,
        ...toTicketInput(submitted),
        resolution: submitted.resolution,
      });
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: result.fieldErrors ?? {},
          formError: result.formError ?? "",
        });
        return;
      }
      if (result.ticket) {
        const saved = toTicketFormValues(result.ticket);
        setOriginal(saved);
        setValues(saved);
        setRequesterUser(result.ticket.requesterUser);
      }
      const entries = result.entries ?? [];
      setActivity((current) => [...entries, ...current]);
      setTried(false);
      setCreatedNotice(false);
      setNotice(
        closed
          ? `${ticket.code} cerrado. La resolución quedó en la actividad.`
          : `Cambios guardados (${count}).`,
      );
    });
  }

  /** Al responder `ok`, el aviso y el bloqueo; si falla, el error. */
  function removeTicket() {
    if (busy) return;
    setDeleteError("");
    startDelete(async () => {
      const result = await deleteTicket(ticket.id);
      if (!result.ok) {
        setDeleteError(
          result.formError ||
            "No pudimos guardar los cambios. Inténtalo de nuevo.",
        );
        return;
      }
      setDeleted(true);
      setCreatedNotice(false);
      setNotice(`${ticket.code} eliminado.`);
    });
  }

  function discard() {
    setValues(original);
    setTried(false);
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
      <EditHeader
        ticket={ticket}
        project={findProject(projects, original.projectId)}
        openedText={getOpenedText(opening, now)}
        original={original}
        status={values.status}
        canEdit={canEdit}
        canSave={changes.length > 0 && !deleted && !busy}
        pending={pending}
        disabled={deleted || busy}
        onStatusChange={(status) => change({ status })}
      />

      {!canEdit && <Alert variant="neutral">{READ_ONLY_TEXT}</Alert>}

      {canEdit && changes.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-control border border-line-strong bg-surface px-4 py-3 text-sm"
        >
          <span className="size-2 rounded-full bg-accent" />
          <span className="min-w-0 flex-[1_1_220px]">
            <strong>
              {changes.length === 1 ? "1 cambio" : `${changes.length} cambios`}
            </strong>{" "}
            sin guardar: {changes.map(({ label }) => label).join(", ")}
          </span>
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            disabled={deleted || busy}
            onClick={discard}
          >
            Descartar
          </button>
        </div>
      )}

      {notice && (
        <Alert
          variant="success"
          action={
            deleted && (
              <Link
                href="/tickets"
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

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {deleteError && !deletePending && (
        <Alert variant="danger">{deleteError}</Alert>
      )}

      {tried && !isValid && (
        <Alert variant="danger">
          {missingResolution
            ? "Para cerrar el ticket, describe cómo se resolvió (mínimo 10 caracteres)."
            : "Revisa los campos marcados antes de guardar."}
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <fieldset
            role="presentation"
            disabled={deleted || busy || !canEdit}
            className="flex min-w-0 flex-col gap-6"
          >
            <StatusFields
              values={values}
              errors={errors}
              original={original}
              waitingModified={isWaitingChanged(original, values)}
              today={today}
              onChange={change}
            />
            <DetailSection
              values={values}
              errors={errors}
              original={original}
              savedRequesterUser={requesterUser}
              projects={projects}
              clients={clients}
              tickets={tickets}
              today={today}
              linkProject={linkProject}
              onChange={change}
            />
          </fieldset>
          <TicketActivity
            ticketId={ticket.id}
            activity={activity}
            now={now}
            disabled={deleted}
            canAddNote={canEdit}
            onAdd={(entry) => setActivity((current) => [entry, ...current])}
          />
          {can(permissions, "tickets.eliminar") && (
            <TicketDangerZone
              disabled={deleted || pending}
              pending={deletePending}
              onDelete={removeTicket}
            />
          )}
        </div>
        <TicketSidebar
          ticket={ticket}
          values={values}
          savedStatus={original.status}
          activity={activity}
          openedAt={opening.at}
          projects={projects}
          clients={clients}
          tickets={tickets}
          now={now}
          linkProject={linkProject}
        />
      </div>
    </form>
  );
}

function EditHeader({
  ticket,
  project,
  openedText,
  original,
  status,
  canEdit,
  canSave,
  pending,
  disabled,
  onStatusChange,
}: {
  ticket: Ticket;
  /** El proyecto guardado; sin él, "Sin proyecto". */
  project: Project | undefined;
  openedText: string;
  original: TicketFormValues;
  status: TicketStatus;
  /** Sin `tickets.editar` no hay acciones rápidas ni "Guardar cambios". */
  canEdit: boolean;
  canSave: boolean;
  /** Mientras guarda: "Guardando…". */
  pending: boolean;
  disabled: boolean;
  onStatusChange: (status: TicketStatus) => void;
}) {
  const priorityTone =
    TICKET_PRIORITIES.find(({ value }) => value === original.priority)?.tone ??
    "blue";

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumb
        items={[
          { label: "Operación" },
          { label: "Tickets", href: "/tickets" },
          { label: ticket.code },
        ]}
      />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-md bg-ink px-2 py-[3px] font-mono text-compact font-medium text-ink-inverse">
              {ticket.code}
            </span>
            <TicketStatusBadge status={original.status} />
            <span className="flex items-center gap-1.5 text-compact font-semibold text-ink-soft">
              <span
                className={`size-2 rounded-full ${TONE_DOT_CLASSES[priorityTone]}`}
              />
              Prioridad {original.priority.toLowerCase()}
            </span>
          </div>
          <h1 className="text-[26px] leading-tight font-bold tracking-[-0.02em]">
            {original.title}
          </h1>
          <span className="text-sm text-ink-muted">
            {openedText}
            {" · "}
            <span className="font-semibold text-ink-soft">
              {project ? (
                <>
                  <span className="font-mono">{project.code}</span>{" "}
                  {project.name}
                </>
              ) : (
                "Sin proyecto"
              )}
            </span>
          </span>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {QUICK_ACTIONS[status].map((target) => (
              <button
                key={target}
                type="button"
                className="crm-btn crm-btn-secondary"
                disabled={disabled}
                onClick={() => onStatusChange(target)}
              >
                <span
                  className={`size-2 rounded-full ${TONE_DOT_CLASSES[TICKET_STATUS_TONES[target]]}`}
                />
                {QUICK_LABELS[target]}
              </button>
            ))}
            <button
              type="submit"
              className="crm-btn crm-btn-primary"
              disabled={!canSave}
            >
              <CheckIcon />
              {pending ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function DetailSection({
  values,
  errors,
  original,
  savedRequesterUser,
  projects,
  clients,
  tickets,
  today,
  linkProject,
  onChange,
}: {
  values: TicketFormValues;
  errors: TicketFormErrors;
  original: TicketFormValues;
  savedRequesterUser: Ticket["requesterUser"];
  projects: Project[];
  clients: Client[];
  tickets: Ticket[];
  today: string;
  linkProject: boolean;
  onChange: (patch: Partial<TicketFormValues>) => void;
}) {
  const id = useId();

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card">
      <h2 id={`${id}-heading`} className="crm-heading">
        Detalle
      </h2>
      <TextField
        label="Nombre del ticket"
        value={values.title}
        maxLength={TICKET_MAX_LENGTH.title}
        error={errors.title}
        modified={values.title !== original.title}
        onChange={(event) => onChange({ title: event.target.value })}
      />
      <PillRadioGroup
        label="Tipo"
        options={TYPE_OPTIONS}
        value={values.type}
        modified={values.type !== original.type}
        onChange={(type) => onChange({ type })}
      />
      <div className="flex flex-col gap-1.5">
        <FieldLabel
          htmlFor={`${id}-description`}
          modified={values.description !== original.description}
        >
          Descripción
        </FieldLabel>
        <textarea
          id={`${id}-description`}
          rows={4}
          className="crm-textarea"
          value={values.description}
          maxLength={TICKET_MAX_LENGTH.description}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={
            errors.description ? `${id}-description-error` : undefined
          }
          onChange={(event) => onChange({ description: event.target.value })}
        />
        <FieldError id={`${id}-description-error`}>
          {errors.description}
        </FieldError>
      </div>
      <ProjectFields
        values={values}
        errors={errors}
        original={original}
        savedRequesterUser={savedRequesterUser}
        projects={projects}
        clients={clients}
        tickets={tickets}
        today={today}
        linkProject={linkProject}
        onChange={onChange}
      />
    </section>
  );
}
