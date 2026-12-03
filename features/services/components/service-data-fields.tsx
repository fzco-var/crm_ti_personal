"use client";

import { useId } from "react";
import { FieldError, FieldLabel, TextField } from "@/components/form-field";
import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import {
  SERVICE_MAX_LENGTH,
  SERVICE_TYPES,
} from "@/features/services/constants";
import type {
  ServiceFormErrors,
  ServiceFormValues,
} from "@/features/services/types/service";
import {
  getCompanyProjects,
  getContactGroups,
  getFormProvider,
  getServiceCompany,
} from "@/features/services/utils";

interface ServiceDataFieldsProps {
  values: ServiceFormValues;
  clients: Client[];
  projects: Project[];
  errors: ServiceFormErrors;
  onChange: (changes: Partial<ServiceFormValues>) => void;
  /** Valores guardados. Solo en la edición: marca los cambios. */
  original?: ServiceFormValues;
  disabled?: boolean;
}

/** Nombre, proveedor, cliente y proyecto. */
export function ServiceDataFields({
  values,
  clients,
  projects,
  errors,
  onChange,
  original,
  disabled,
}: ServiceDataFieldsProps) {
  const id = useId();
  const isMaintenance = values.type === "Mantención";
  const namePlaceholder = SERVICE_TYPES.find(
    ({ value }) => value === values.type,
  )?.placeholder;

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card">
      <h2 id={`${id}-heading`} className="crm-heading">
        Datos del servicio
      </h2>

      <TextField
        label="Nombre del servicio"
        placeholder={original ? undefined : namePlaceholder}
        maxLength={SERVICE_MAX_LENGTH.name}
        value={values.name}
        error={errors.name}
        modified={original && values.name !== original.name}
        disabled={disabled}
        onChange={(event) => onChange({ name: event.target.value })}
      />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-5">
        <TextField
          label="Proveedor"
          placeholder={
            original || isMaintenance
              ? undefined
              : "Ej. Vercel, DigitalOcean, NIC Chile"
          }
          className={`crm-field ${isMaintenance ? "border-line bg-surface-muted" : ""}`}
          maxLength={SERVICE_MAX_LENGTH.provider}
          value={getFormProvider(values)}
          readOnly={isMaintenance}
          error={errors.provider}
          modified={original && values.provider !== original.provider}
          disabled={disabled}
          onChange={(event) => onChange({ provider: event.target.value })}
        >
          {isMaintenance && (
            <span className="text-compact text-ink-muted">
              Las mantenciones las prestas tú.
            </span>
          )}
        </TextField>

        <ClientField
          values={values}
          clients={clients}
          error={errors.clientId}
          original={original}
          disabled={disabled}
          onChange={onChange}
        />
      </div>

      <ProjectField
        values={values}
        clients={clients}
        projects={projects}
        error={errors.projectId}
        original={original}
        disabled={disabled}
        onChange={onChange}
      />
    </section>
  );
}

/**
 * Contactos no archivados agrupados por empresa, más el guardado aunque esté
 * archivado. En el alta, cambiar de cliente vacía el proyecto; en la edición,
 * solo si el contacto es de otra empresa. La opción vacía solo está en el
 * alta y en un servicio sin contacto.
 */
function ClientField({
  values,
  clients,
  error,
  original,
  disabled,
  onChange,
}: {
  values: ServiceFormValues;
  clients: Client[];
  error?: string;
  original?: ServiceFormValues;
  disabled?: boolean;
  onChange: (changes: Partial<ServiceFormValues>) => void;
}) {
  const id = useId();

  function pick(clientId: string) {
    const sameCompany =
      Boolean(original) &&
      Boolean(clientId) &&
      getServiceCompany(clients, { clientId }) ===
        getServiceCompany(clients, values);
    onChange(sameCompany ? { clientId } : { clientId, projectId: "" });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel
        htmlFor={`${id}-client`}
        modified={original && values.clientId !== original.clientId}
      >
        Cliente
      </FieldLabel>
      <select
        id={`${id}-client`}
        className="crm-field px-3"
        value={values.clientId}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => pick(event.target.value)}
      >
        {(!original || !original.clientId) && (
          <option value="">Elige un cliente</option>
        )}
        {getContactGroups(clients, original?.clientId).map(
          ({ company, contacts }) => (
            <optgroup key={company} label={company}>
              {contacts.map((contact) => (
                <option key={contact.id} value={contact.id}>
                  {contact.firstName} {contact.lastName} · {contact.role}
                  {contact.archivedAt ? " (archivado)" : ""}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

/**
 * Proyectos no archivados de la empresa, más el guardado aunque esté
 * archivado. En el alta, deshabilitado hasta elegir cliente.
 */
function ProjectField({
  values,
  clients,
  projects,
  error,
  original,
  disabled,
  onChange,
}: {
  values: ServiceFormValues;
  clients: Client[];
  projects: Project[];
  error?: string;
  original?: ServiceFormValues;
  disabled?: boolean;
  onChange: (changes: Partial<ServiceFormValues>) => void;
}) {
  const id = useId();
  const hasClient = Boolean(values.clientId);
  const hintId = original ? undefined : `${id}-hint`;
  const describedBy =
    [error ? `${id}-error` : "", hintId ?? ""].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel
        htmlFor={`${id}-project`}
        modified={original && values.projectId !== original.projectId}
      >
        Proyecto
        {!original && (
          <span className="font-medium text-ink-muted"> (opcional)</span>
        )}
      </FieldLabel>
      <select
        id={`${id}-project`}
        className="crm-field px-3"
        value={values.projectId}
        disabled={disabled || (!hasClient && !original)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange({ projectId: event.target.value })}
      >
        <option value="">
          {original
            ? "Sin proyecto"
            : "Sin proyecto (servicio general del cliente)"}
        </option>
        {getCompanyProjects(
          clients,
          projects,
          values.clientId,
          original?.projectId,
        ).map((project) => (
          <option key={project.id} value={project.id}>
            {project.code} · {project.name}
            {project.archivedAt ? " (archivado)" : ""}
          </option>
        ))}
      </select>
      <FieldError id={`${id}-error`}>{error}</FieldError>
      {!original && (
        <span id={`${id}-hint`} className="text-compact text-ink-muted">
          {hasClient
            ? "Vincúlalo si el servicio nació de un proyecto, por ejemplo el hosting de una app que entregaste."
            : "Primero elige el cliente."}
        </span>
      )}
    </div>
  );
}
