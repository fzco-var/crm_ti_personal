"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon, MailIcon, PhoneIcon } from "@/components/icons";
import { AddressFields } from "@/features/clients/components/address-fields";
import { ClientDangerZone } from "@/features/clients/components/client-danger-zone";
import { ClientSidebar } from "@/features/clients/components/client-sidebar";
import { ContactFields } from "@/features/clients/components/contact-fields";
import {
  translateClientErrors,
  type ClientFieldsProps,
  type ClientFormErrors,
} from "@/features/clients/components/form-field";
import { NotesField } from "@/features/clients/components/notes-field";
import { RoleBadge } from "@/features/clients/components/role-badge";
import { RoleFields } from "@/features/clients/components/role-fields";
import { getClientFieldErrors } from "@/features/clients/schemas";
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
import { getTicketsByRequester } from "@/features/tickets/utils";
import { getInitials } from "@/lib/text";

function getErrors(values: ClientFormValues): ClientFormErrors {
  const phoneError = getPhoneLengthError(values.phonePrefix, values.phone);
  return translateClientErrors(getClientFieldErrors(values), {
    firstName: { empty: "El nombre no puede quedar vacío." },
    lastName: { empty: "El apellido no puede quedar vacío." },
    company: { empty: "Indica la empresa del contacto." },
    phone: { empty: phoneError, invalid: phoneError },
    email: { empty: "Ese correo no parece válido." },
    street: { empty: "Escribe la calle y el número." },
    city: { empty: "Escribe la comuna o ciudad." },
    region: { empty: "Elige la región." },
    role: { empty: "Elige el rol del contacto." },
  });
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
  /** Viene del alta (`?created=1`): muestra "… quedó guardado en …". */
  created?: boolean;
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
  created = false,
}: ClientEditFormProps) {
  const [values, setValues] = useState<ClientFormValues>(client);
  const [original, setOriginal] = useState<ClientFormValues>(client);
  const [tried, setTried] = useState(false);
  const [notice, setNotice] = useState("");
  // El aviso del alta se cierra al cambiar cualquier campo.
  const [createdOpen, setCreatedOpen] = useState(created);
  const [archived, setArchived] = useState(client.archivedAt !== null);
  const [deleted, setDeleted] = useState(false);

  const errors = tried ? getErrors(values) : {};
  const changes = getChanges(values, original);

  function save() {
    if (Object.keys(getErrors(values)).length > 0) {
      setTried(true);
      return;
    }
    setOriginal(values);
    setTried(false);
    setNotice(`Cambios guardados (${changes.length}).`);
  }

  function discard() {
    setValues(original);
    setTried(false);
  }

  function toggleArchived() {
    setArchived(!archived);
    setNotice(archived ? "Contacto restaurado." : "Contacto archivado.");
  }

  function deleteClient() {
    setDeleted(true);
    setNotice(`${original.firstName} ${original.lastName} fue eliminado.`);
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
        canSave={changes.length > 0 && !deleted}
      />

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

      {Object.keys(errors).length > 0 && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <fieldset
            role="presentation"
            disabled={deleted}
            className="flex min-w-0 flex-col gap-6"
          >
            <ContactFields {...fieldsProps} />
            <AddressFields {...fieldsProps} />
            <RoleFields {...fieldsProps} />
            <NotesField {...fieldsProps} />
          </fieldset>
          <ClientDangerZone
            ticketCount={getTicketsByRequester(client.id).length}
            archived={archived}
            disabled={deleted}
            onToggleArchived={toggleArchived}
            onDelete={deleteClient}
          />
        </div>
        <ClientSidebar
          client={client}
          clients={clients}
          activity={activity}
          company={original.company}
          deleted={deleted}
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
  canSave,
}: {
  original: ClientFormValues;
  initials: string;
  since: string;
  archived: boolean;
  canSave: boolean;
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
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={!canSave}
          >
            <CheckIcon />
            Guardar cambios
          </button>
        </div>
      </div>
    </div>
  );
}
