"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import { ProjectDataFields } from "@/features/projects/components/project-data-fields";
import { ProjectDateFields } from "@/features/projects/components/project-date-fields";
import { translateProjectErrors } from "@/features/projects/components/project-errors";
import { ProjectMilestones } from "@/features/projects/components/project-milestones";
import { ProjectPreview } from "@/features/projects/components/project-preview";
import { ProjectStatusFields } from "@/features/projects/components/project-status-fields";
import {
  hasProjectFieldErrors,
  validateCreateProject,
} from "@/features/projects/schemas";
import type { Client } from "@/features/clients/types/client";
import type {
  Project,
  ProjectFormValues,
} from "@/features/projects/types/project";
import {
  findProjectClient,
  getNextProjectCode,
} from "@/features/projects/utils";
import { formatDate } from "@/features/tickets/utils";

interface ProjectCreateFormProps {
  /** Todos los proyectos: el código siguiente y cuántos tiene un contacto. */
  projects: Project[];
  /** Todos los contactos; el selector ofrece los activos. */
  clients: Client[];
}

/**
 * `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. El
 * inicio por defecto es hoy, que solo se conoce en el navegador.
 */
export function ProjectCreateForm({
  projects,
  clients,
}: ProjectCreateFormProps) {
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
  return (
    <CreateForm
      key={bfcacheId}
      projects={projects}
      clients={clients}
      today={today}
    />
  );
}

function CreateForm({
  projects,
  clients,
  today,
}: ProjectCreateFormProps & { today: string }) {
  // Orientativo: el número real lo asigna la base al guardar.
  const nextCode = getNextProjectCode(projects);
  const [values, setValues] = useState<ProjectFormValues>(() => ({
    name: "",
    clientId: "",
    description: "",
    status: "Planificado",
    priority: "Media",
    startDate: today,
    endDate: "",
    milestones: [],
  }));
  const [tried, setTried] = useState(false);
  const [savedText, setSavedText] = useState("");

  const codes = validateCreateProject(values);
  const errors = translateProjectErrors(codes, { mode: "create", tried });
  const isValid = !hasProjectFieldErrors(codes);

  function change(changes: Partial<ProjectFormValues>) {
    setValues((current) => ({ ...current, ...changes }));
    setSavedText("");
  }

  /** Sin persistencia: muestra el aviso y conserva los valores. */
  function create() {
    const client = findProjectClient(clients, values.clientId);
    if (!isValid || !client) {
      setTried(true);
      setSavedText("");
      return;
    }
    setTried(false);
    setSavedText(
      `Proyecto ${nextCode} «${values.name.trim()}» creado para ${client.firstName} ${client.lastName} (${client.company}). Termina el ${formatDate(values.endDate)}.`,
    );
  }

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        create();
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[
              { label: "Operación" },
              { label: "Proyectos", href: "/projects" },
              { label: "Nuevo proyecto" },
            ]}
          />
          <h1 className="crm-title">Nuevo proyecto</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/projects" className="crm-btn crm-btn-secondary">
            Cancelar
          </Link>
          <button type="submit" className="crm-btn crm-btn-primary">
            <CheckIcon />
            Crear proyecto
          </button>
        </div>
      </div>

      {savedText && (
        <Alert
          variant="success"
          action={
            <Link
              href="/projects"
              className="crm-hit font-bold text-tone-green-fg underline"
            >
              Ver listado
            </Link>
          }
        >
          {savedText}
        </Alert>
      )}

      {tried && !isValid && (
        <Alert variant="danger">
          Revisa los campos marcados antes de crear el proyecto.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <ProjectDataFields
            values={values}
            errors={errors}
            projects={projects}
            clients={clients}
            code={nextCode}
            onChange={change}
          />
          <ProjectStatusFields values={values} onChange={change} />
          <ProjectDateFields
            values={values}
            errors={errors}
            today={today}
            onChange={change}
          />
          <ProjectMilestones
            milestones={values.milestones}
            startDate={values.startDate}
            endDate={values.endDate}
            errors={errors.milestoneErrors}
            error={errors.milestones}
            onChange={(milestones) => change({ milestones })}
          />
        </div>
        <ProjectPreview
          code={nextCode}
          values={values}
          clients={clients}
          today={today}
        />
      </div>
    </form>
  );
}
