"use client";

import Link from "next/link";
import { useId } from "react";
import { FieldError, FieldLabel, TextField } from "@/components/form-field";
import type { Client } from "@/features/clients/types/client";
import { PROJECT_MAX_LENGTH } from "@/features/projects/constants";
import type {
  Project,
  ProjectFormValues,
} from "@/features/projects/types/project";
import {
  findProjectClient,
  formatProjectCount,
  getProjectsByClient,
} from "@/features/projects/utils";

export type ProjectDataErrors = Partial<
  Record<"name" | "clientId" | "description", string>
>;

/**
 * Contactos activos agrupados por empresa, en el orden de `listClients()`.
 * El contacto guardado se ofrece aunque esté archivado.
 */
function getClientGroups(clients: Client[], savedClientId?: string) {
  const options = clients.filter(
    ({ id, archivedAt }) => !archivedAt || id === savedClientId,
  );
  return Object.entries(Object.groupBy(options, ({ company }) => company));
}

interface ProjectDataFieldsProps {
  values: ProjectFormValues;
  errors: ProjectDataErrors;
  onChange: (changes: Partial<ProjectFormValues>) => void;
  /** Todos los proyectos: cuántos tiene el contacto elegido. */
  projects: Project[];
  /** Todos los contactos, también los archivados. */
  clients: Client[];
  /** Solo en el alta: el código que tendrá el proyecto. */
  code?: string;
  /** Valores guardados. Solo en la edición: marca los cambios. */
  original?: ProjectFormValues;
  /** Solo en el alta, con `clientes.crear`: "¿No está? Crear un cliente nuevo". */
  linkNewClient?: boolean;
  disabled?: boolean;
}

/** Nombre, código (en el alta), cliente y descripción. */
export function ProjectDataFields({
  values,
  errors,
  onChange,
  projects,
  clients,
  code,
  original,
  linkNewClient = false,
  disabled,
}: ProjectDataFieldsProps) {
  const id = useId();
  const nameField = (
    <TextField
      label="Nombre del proyecto"
      placeholder={original ? undefined : "Ej. Portal de clientes en Next.js"}
      value={values.name}
      maxLength={PROJECT_MAX_LENGTH.name}
      error={errors.name}
      modified={original && values.name !== original.name}
      disabled={disabled}
      onChange={(event) => onChange({ name: event.target.value })}
    />
  );

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card">
      <h2 id={`${id}-heading`} className="crm-heading">
        Datos del proyecto
      </h2>

      {code ? (
        <div className="grid grid-cols-[minmax(0,3fr)_minmax(140px,1fr)] gap-5">
          {nameField}
          <div className="flex flex-col gap-1.5">
            <span className="crm-label">Código</span>
            <span className="flex h-[46px] items-center rounded-control border border-line bg-surface-muted px-3.5 font-mono text-sm text-ink-soft">
              {code}
            </span>
          </div>
        </div>
      ) : (
        nameField
      )}

      <ClientField
        values={values}
        projects={projects}
        clients={clients}
        error={errors.clientId}
        original={original}
        linkNewClient={linkNewClient}
        disabled={disabled}
        onChange={(clientId) => onChange({ clientId })}
      />

      <div className="flex flex-col gap-1.5">
        <FieldLabel
          htmlFor={`${id}-description`}
          modified={original && values.description !== original.description}
        >
          Descripción
          {!original && (
            <span className="font-medium text-ink-muted"> (opcional)</span>
          )}
        </FieldLabel>
        <textarea
          id={`${id}-description`}
          rows={3}
          className="crm-textarea"
          placeholder={
            original ? undefined : "Alcance, objetivos y lo que queda fuera."
          }
          value={values.description}
          maxLength={PROJECT_MAX_LENGTH.description}
          disabled={disabled}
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

/**
 * En el alta, el contacto elegido muestra cuántos proyectos tiene. En la
 * edición, un contacto de otra empresa avisa del cambio de empresa.
 */
function ClientField({
  values,
  projects,
  clients,
  error,
  original,
  linkNewClient,
  disabled,
  onChange,
}: {
  values: ProjectFormValues;
  projects: Project[];
  clients: Client[];
  error?: string;
  original?: ProjectFormValues;
  linkNewClient: boolean;
  disabled?: boolean;
  onChange: (clientId: string) => void;
}) {
  const id = useId();
  const client = findProjectClient(clients, values.clientId);
  const originalClient =
    original && findProjectClient(clients, original.clientId);
  const changesCompany =
    client && originalClient && client.company !== originalClient.company;

  let hint = "";
  if (changesCompany) {
    hint = `Pasará de ${originalClient.company} a ${client.company}.`;
  } else if (client && original) {
    hint = `${client.company} · ${client.role}`;
  } else if (client) {
    const count = getProjectsByClient(projects, client.id).length;
    hint = `${client.company} · ${client.role} · ${formatProjectCount(count)} con este contacto`;
  }

  const describedBy = [error && `${id}-error`, hint && `${id}-hint`]
    .filter(Boolean)
    .join(" ");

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
        aria-describedby={describedBy || undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        {/* En la edición, solo si el contacto se eliminó: "Sin contacto". */}
        {!original?.clientId && <option value="">Elige un cliente</option>}
        {getClientGroups(clients, original?.clientId).map(
          ([company, contacts = []]) => (
            <optgroup key={company} label={company}>
              {contacts.map((contact) => (
                <option key={contact.id} value={contact.id}>
                  {`${contact.firstName} ${contact.lastName} · ${contact.role}${contact.archivedAt ? " (archivado)" : ""}`}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      <FieldError id={`${id}-error`}>{error}</FieldError>
      {hint && (
        <span
          id={`${id}-hint`}
          className={`text-compact ${changesCompany ? "text-tone-amber-fg" : "text-ink-muted"}`}
        >
          {hint}
        </span>
      )}
      {!original && linkNewClient && (
        <Link
          href="/clients/new"
          className="crm-link self-start text-compact font-bold"
        >
          ¿No está? Crear un cliente nuevo
        </Link>
      )}
    </div>
  );
}
