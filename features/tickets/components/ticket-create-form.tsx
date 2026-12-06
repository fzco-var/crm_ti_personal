"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { FieldError, FieldLabel, TextField } from "@/components/form-field";
import { CheckIcon } from "@/components/icons";
import { can } from "@/features/auth/utils";
import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import { PillRadioGroup } from "@/components/pill-radio-group";
import {
  findProject,
  ProjectFields,
} from "@/features/tickets/components/project-fields";
import { StatusFields } from "@/features/tickets/components/status-fields";
import { TicketPreview } from "@/features/tickets/components/ticket-preview";
import { useToday } from "@/components/use-today";
import type { PermissionKey } from "@/features/roles/types/role";
import {
  getTicketServerCodes,
  translateTicketErrors,
  type TicketServerResult,
} from "@/features/tickets/components/ticket-errors";
import { createTicket } from "@/features/tickets/actions";
import { TICKET_MAX_LENGTH, TICKET_TYPES } from "@/features/tickets/constants";
import {
  hasTicketFieldErrors,
  toTicketInput,
  validateCreateTicket,
} from "@/features/tickets/schemas";
import type {
  Ticket,
  TicketFormErrors,
  TicketFormValues,
} from "@/features/tickets/types/ticket";
import {
  formatTicketCode,
  getNextTicketCode,
  isPastDate,
} from "@/features/tickets/utils";

const EMPTY_VALUES: TicketFormValues = {
  title: "",
  type: "Bug",
  description: "",
  projectId: "",
  requesterId: null,
  status: "Abierto",
  priority: "Media",
  dueDate: "",
  waitingFor: "",
  resolution: "",
};

const TYPE_OPTIONS = TICKET_TYPES.map((value) => ({ value }));

/** Los códigos del esquema, más la fecha pasada, que solo ve el navegador. */
function getCodes(values: TicketFormValues, today: string | null) {
  const codes = validateCreateTicket(values);
  if (isPastDate(values.dueDate, today)) codes.dueDate = "past";
  return codes;
}

interface TicketCreateFormProps {
  tickets: Ticket[];
  projects: Project[];
  clients: Client[];
  /** De `?client=`, ya validado: existe y no está archivado. */
  clientId?: string;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

/** `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. */
export function TicketCreateForm(props: TicketCreateFormProps) {
  const { bfcacheId } = useRouter();
  return <CreateForm key={bfcacheId} {...props} />;
}

function CreateForm({
  tickets,
  projects,
  clients,
  clientId,
  permissions,
}: TicketCreateFormProps) {
  const today = useToday();
  const [values, setValues] = useState(EMPTY_VALUES);
  const [tried, setTried] = useState(false);
  const [savedText, setSavedText] = useState("");
  const [serverResult, setServerResult] = useState<TicketServerResult | null>(
    null,
  );
  // El botón pulsado: solo ese dice "Creando…".
  const [pendingMode, setPendingMode] = useState<"open" | "another" | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  // Orientativo: el número real lo asigna la base.
  const [codeNumber, setCodeNumber] = useState(() =>
    Number(getNextTicketCode(tickets).slice(3)),
  );

  const code = formatTicketCode(codeNumber);
  const project = findProject(projects, values.projectId);
  const codes = getCodes(values, today);
  const errors = translateTicketErrors(
    { ...getTicketServerCodes(serverResult, values), ...codes },
    { mode: "create", tried },
  );
  const isValid = !hasTicketFieldErrors(codes) && Boolean(project);

  function change(changes: Partial<TicketFormValues>) {
    setValues((current) => ({ ...current, ...changes }));
    setSavedText("");
  }

  /**
   * Valida en el navegador y, si pasa, guarda. "Crear ticket" redirige a la
   * edición con `?created=1`; "Crear y abrir otro" se queda con el aviso y
   * el código real. Si falla, los valores se quedan.
   */
  function create(createAnother: boolean) {
    if (pending) return;
    if (!isValid || !project) {
      setTried(true);
      setSavedText("");
      return;
    }
    const submitted = values;
    const projectCode = project.code;
    setTried(false);
    setSavedText("");
    setServerResult(null);
    setPendingMode(createAnother ? "another" : "open");
    startTransition(async () => {
      const result = await createTicket({
        ...toTicketInput(submitted),
        createAnother,
      });
      setPendingMode(null);
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: result.fieldErrors ?? {},
          formError: result.formError ?? "",
        });
        return;
      }
      const ticket = result.ticket;
      if (!ticket) return;
      const { projectId, requesterId, type } = submitted;
      setValues({ ...EMPTY_VALUES, projectId, requesterId, type });
      setCodeNumber(Number(ticket.code.slice(3)) + 1);
      setSavedText(
        `${ticket.code} «${ticket.title}» creado en ${projectCode} · ${ticket.status}, prioridad ${ticket.priority.toLowerCase()}. Listo para el siguiente en el mismo proyecto.`,
      );
    });
  }

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        create(false);
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[
              { label: "Operación" },
              { label: "Tickets", href: "/tickets" },
              { label: "Nuevo ticket" },
            ]}
          />
          <h1 className="crm-title">Nuevo ticket</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/tickets" className="crm-btn crm-btn-secondary">
            Cancelar
          </Link>
          <button
            type="button"
            className="crm-btn crm-btn-secondary"
            disabled={pending}
            onClick={() => create(true)}
          >
            {pendingMode === "another" ? "Creando…" : "Crear y abrir otro"}
          </button>
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={pending}
          >
            <CheckIcon />
            {pendingMode === "open" ? "Creando…" : "Crear ticket"}
          </button>
        </div>
      </div>

      {savedText && (
        <Alert
          variant="success"
          action={
            <Link
              href="/tickets"
              className="crm-hit font-bold text-tone-green-fg underline"
            >
              Ver listado
            </Link>
          }
        >
          {savedText}
        </Alert>
      )}

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {tried && !isValid && (
        <Alert variant="danger">
          Revisa los campos marcados antes de crear el ticket.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <TicketSection
            code={code}
            values={values}
            errors={errors}
            onChange={change}
          />
          <ProjectFields
            values={values}
            errors={errors}
            projects={projects}
            clients={clients}
            tickets={tickets}
            today={today}
            clientId={clientId}
            linkProject={can(permissions, "proyectos.ver")}
            onChange={change}
          />
          <StatusFields
            values={values}
            errors={errors}
            project={project}
            today={today}
            onChange={change}
          />
        </div>
        <TicketPreview
          code={code}
          values={values}
          projects={projects}
          clients={clients}
        />
      </div>
    </form>
  );
}

function TicketSection({
  code,
  values,
  errors,
  onChange,
}: {
  code: string;
  values: TicketFormValues;
  errors: TicketFormErrors;
  onChange: (changes: Partial<TicketFormValues>) => void;
}) {
  const id = useId();

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card">
      <h2 id={`${id}-heading`} className="crm-heading">
        Ticket
      </h2>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(130px,1fr)] gap-5">
        <TextField
          label="Nombre del ticket"
          placeholder="Ej. El formulario de contacto no envía el correo"
          value={values.title}
          maxLength={TICKET_MAX_LENGTH.title}
          error={errors.title}
          onChange={(event) => onChange({ title: event.target.value })}
        >
          {!errors.title && (
            <span className="text-compact text-ink-muted">
              Describe el problema o la tarea en una línea.
            </span>
          )}
        </TextField>
        <div className="flex flex-col gap-1.5">
          <span className="crm-label">ID</span>
          <span className="flex h-[46px] items-center rounded-control border border-line bg-surface-muted px-3.5 font-mono text-sm text-ink-soft">
            {code}
          </span>
        </div>
      </div>

      <PillRadioGroup
        label="Tipo"
        options={TYPE_OPTIONS}
        value={values.type}
        onChange={(type) => onChange({ type })}
      />

      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-description`}>
          Descripción{" "}
          <span className="font-medium text-ink-muted">(opcional)</span>
        </FieldLabel>
        <textarea
          id={`${id}-description`}
          rows={4}
          className="crm-textarea"
          placeholder="Qué pasa, pasos para reproducirlo, en qué navegador o dispositivo y qué ya probaste."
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
    </section>
  );
}
