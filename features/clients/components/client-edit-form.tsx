"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon, MailIcon, PhoneIcon } from "@/components/icons";
import { READ_ONLY_TEXT } from "@/features/auth/constants";
import { can } from "@/features/auth/utils";
import {
  archiveClient,
  deleteClient,
  unarchiveClient,
  updateClient,
} from "@/features/clients/actions";
import { AddressFields } from "@/features/clients/components/address-fields";
import { ClientDangerZone } from "@/features/clients/components/client-danger-zone";
import { ClientSidebar } from "@/features/clients/components/client-sidebar";
import { ContactFields } from "@/features/clients/components/contact-fields";
import {
  getServerErrors,
  translateClientErrors,
  type ClientErrorMessages,
  type ClientFieldsProps,
  type ClientFormErrors,
  type ClientServerResult,
} from "@/features/clients/components/form-field";
import { NotesField } from "@/features/clients/components/notes-field";
import { RoleBadge } from "@/features/clients/components/role-badge";
import { RoleFields } from "@/features/clients/components/role-fields";
import {
  getClientFieldErrors,
  type ClientFieldErrors,
} from "@/features/clients/schemas";
import type {
  Client,
  ClientActivity,
  ClientFormValues,
} from "@/features/clients/types/client";
import {
  formatPhone,
  formatSince,
  getChangedGroups,
  getPhoneDigits,
  getPhoneLengthError,
} from "@/features/clients/utils";
import type { PermissionKey } from "@/features/roles/types/role";
import type { Ticket } from "@/features/tickets/types/ticket";
import { getInitials } from "@/lib/text";

function getMessages(values: ClientFormValues): ClientErrorMessages {
  const phoneError = getPhoneLengthError(values.phonePrefix, values.phone);
  return {
    firstName: { empty: "El nombre no puede quedar vacío." },
    lastName: { empty: "El apellido no puede quedar vacío." },
    company: { empty: "Indica la empresa del contacto." },
    phone: { empty: phoneError, invalid: phoneError },
    email: { empty: "Ese correo no parece válido." },
    street: { empty: "Escribe la calle y el número." },
    city: { empty: "Escribe la comuna o ciudad." },
    region: { empty: "Elige la región." },
    role: { empty: "Elige el rol del contacto." },
  };
}

function getErrors(values: ClientFormValues): ClientFormErrors {
  return translateClientErrors(
    getClientFieldErrors(values),
    getMessages(values),
  );
}

/** Los campos editables de un cliente guardado. */
function toFormValues(client: Client): ClientFormValues {
  return {
    firstName: client.firstName,
    lastName: client.lastName,
    company: client.company,
    phonePrefix: client.phonePrefix,
    phone: client.phone,
    email: client.email,
    street: client.street,
    unit: client.unit,
    city: client.city,
    region: client.region,
    role: client.role,
    notes: client.notes,
  };
}

/** Nombres de los cambios para el aviso; el rol muestra el antes y el después. */
function getChanges(values: ClientFormValues, original: ClientFormValues) {
  return getChangedGroups(values, original).map((group) =>
    group === "rol" ? `rol (${original.role} → ${values.role})` : group,
  );
}

interface ClientEditFormProps {
  client: Client;
  /** Todos los clientes: otros contactos, sugerencias y correo repetido. */
  clients: Client[];
  /** De la entrada más reciente a la más antigua. */
  activity: ClientActivity[];
  /** Los tickets que solicitó, de `listTicketsByClient`. */
  tickets: Ticket[];
  /** Viene del alta (`?created=1`): muestra "… quedó guardado en …". */
  created?: boolean;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

/** `bfcacheId` reinicia la edición al entrar por un enlace, no con atrás. */
export function ClientEditForm(props: ClientEditFormProps) {
  const { bfcacheId } = useRouter();
  return <EditForm key={bfcacheId} {...props} />;
}

function EditForm({
  client,
  clients,
  activity,
  tickets,
  created = false,
  permissions,
}: ClientEditFormProps) {
  const canEdit = can(permissions, "clientes.editar");
  const canSeeTickets = can(permissions, "tickets.ver");
  const [values, setValues] = useState(() => toFormValues(client));
  // Lo guardado: la referencia de los cambios. Pasa a ser el cliente que
  // devuelve `updateClient`.
  const [original, setOriginal] = useState(() => toFormValues(client));
  const [entries, setEntries] = useState(activity);
  const [tried, setTried] = useState(false);
  const [notice, setNotice] = useState("");
  // El aviso del alta se cierra al cambiar cualquier campo.
  const [createdOpen, setCreatedOpen] = useState(created);
  const [archived, setArchived] = useState(client.archivedAt !== null);
  const [deleted, setDeleted] = useState(false);
  const [serverResult, setServerResult] = useState<ClientServerResult | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  // Archivar, restaurar y eliminar: su error no depende de los campos.
  const [actionError, setActionError] = useState("");
  const [archivePending, startArchive] = useTransition();
  const [deletePending, startDelete] = useTransition();

  const errors = {
    ...getServerErrors(serverResult, values, getMessages(values)),
    ...(tried ? getErrors(values) : {}),
  };
  const changes = getChanges(values, original);

  /**
   * El servidor compara con lo guardado. Si escribió, devuelve la entrada del
   * historial; si los cambios solo eran espacios o el formato del teléfono,
   * no escribe y el formulario toma los valores guardados.
   */
  function save() {
    if (pending) return;
    if (Object.keys(getErrors(values)).length > 0) {
      setTried(true);
      return;
    }
    const submitted = values;
    const previous = original;
    setTried(false);
    setServerResult(null);
    startTransition(async () => {
      const result = await updateClient({ ...submitted, id: client.id });
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: (result.fieldErrors ?? {}) as ClientFieldErrors,
          formError: result.formError ?? "",
        });
        return;
      }
      if (!result.client) return;
      const saved = toFormValues(result.client);
      setOriginal(saved);
      // Lo escrito mientras esperaba se conserva.
      setValues((current) => (current === submitted ? saved : current));
      if (result.entry) {
        const entry = result.entry;
        setEntries((current) => [entry, ...current]);
        setNotice(
          `Cambios guardados (${getChangedGroups(saved, previous).length}).`,
        );
      }
    });
  }

  function discard() {
    setValues(original);
    setTried(false);
    setServerResult(null);
  }

  /** Conserva los cambios sin guardar del formulario. */
  function toggleArchived() {
    if (archivePending) return;
    const restoring = archived;
    setActionError("");
    startArchive(async () => {
      const result = await (restoring ? unarchiveClient : archiveClient)(
        client.id,
      );
      if (!result.ok) {
        setActionError(result.formError ?? "");
        return;
      }
      if (!result.client) return;
      setArchived(result.client.archivedAt !== null);
      const entry = result.entry;
      if (entry) setEntries((current) => [entry, ...current]);
      setNotice(restoring ? "Contacto restaurado." : "Contacto archivado.");
    });
  }

  /** Tras eliminar, la pantalla queda bloqueada con el aviso de eliminado. */
  function removeClient() {
    if (deletePending) return;
    setActionError("");
    startDelete(async () => {
      const result = await deleteClient(client.id);
      if (!result.ok) {
        setActionError(result.formError ?? "");
        return;
      }
      setDeleted(true);
      setCreatedOpen(false);
      setNotice(`${original.firstName} ${original.lastName} fue eliminado.`);
    });
  }

  const fieldsProps: ClientFieldsProps = {
    values,
    errors,
    clients,
    original: { ...original, id: client.id },
    onChange: (patch) => {
      setValues((current) => ({ ...current, ...patch }));
      setCreatedOpen(false);
    },
  };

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
        original={original}
        initials={getInitials(values.firstName, values.lastName)}
        since={formatSince(client.createdAt)}
        archived={archived}
        canEdit={canEdit}
        canSave={changes.length > 0 && !deleted && !pending}
        pending={pending}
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
          {client.firstName} {client.lastName} quedó guardado en{" "}
          {client.company}.
        </Alert>
      )}

      {notice && (
        <Alert
          variant="success"
          action={
            deleted && (
              <Link
                href="/clients"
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

      {actionError && !archivePending && !deletePending && (
        <Alert variant="danger" onClose={() => setActionError("")}>
          {actionError}
        </Alert>
      )}

      {Object.keys(errors).length > 0 && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <fieldset
            role="presentation"
            disabled={deleted || !canEdit}
            className="flex min-w-0 flex-col gap-6"
          >
            <ContactFields {...fieldsProps} />
            <AddressFields {...fieldsProps} />
            <RoleFields {...fieldsProps} />
            <NotesField {...fieldsProps} />
          </fieldset>
          <ClientDangerZone
            ticketCount={canSeeTickets ? tickets.length : null}
            archived={archived}
            disabled={deleted}
            canArchive={canEdit}
            canDelete={can(permissions, "clientes.eliminar")}
            archivePending={archivePending}
            deletePending={deletePending}
            onToggleArchived={toggleArchived}
            onDelete={removeClient}
          />
        </div>
        <ClientSidebar
          client={client}
          clients={clients}
          activity={entries}
          tickets={tickets}
          company={original.company}
          deleted={deleted}
          showTickets={canSeeTickets}
          canCreateTicket={can(permissions, "tickets.crear")}
        />
      </div>
    </form>
  );
}

function EditHeader({
  original,
  initials,
  since,
  archived,
  canEdit,
  canSave,
  pending,
}: {
  original: ClientFormValues;
  initials: string;
  since: string;
  archived: boolean;
  /** Sin `clientes.editar` no hay "Guardar cambios". */
  canEdit: boolean;
  canSave: boolean;
  pending: boolean;
}) {
  const fullName = `${original.firstName} ${original.lastName}`;
  const { phonePrefix, phone, email, company, role } = original;

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumb
        items={[
          { label: "Operación" },
          { label: "Clientes", href: "/clients" },
          { label: fullName },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex size-14 flex-none items-center justify-center rounded-full border border-line bg-surface font-mono text-brand font-medium text-ink-soft">
            {initials}
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="crm-title">Editar cliente</h1>
              {role && <RoleBadge role={role} />}
              {archived && (
                <span className="crm-badge crm-badge-gray">Archivado</span>
              )}
            </div>
            <span className="text-sm text-ink-muted">
              {[fullName, company, `cliente desde ${since}`].join(" · ")}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`tel:${phonePrefix}${getPhoneDigits(phone)}`}
            className="crm-btn crm-btn-secondary"
            aria-label={`Llamar a ${fullName} al ${formatPhone(phonePrefix, phone)}`}
          >
            <PhoneIcon />
            Llamar
          </a>
          <a
            href={`mailto:${email}`}
            className="crm-btn crm-btn-secondary"
            aria-label={`Escribir a ${email}`}
          >
            <MailIcon />
            Correo
          </a>
          {canEdit && (
            <button
              type="submit"
              className="crm-btn crm-btn-primary"
              disabled={!canSave}
            >
              <CheckIcon />
              {pending ? "Guardando…" : "Guardar cambios"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
