"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import { createProject } from "@/features/projects/actions";
import { can } from "@/features/auth/utils";
import { ProjectDataFields } from "@/features/projects/components/project-data-fields";
import { ProjectDateFields } from "@/features/projects/components/project-date-fields";
import {
  getServerCodes,
  translateProjectErrors,
  type ProjectServerResult,
} from "@/features/projects/components/project-errors";
import { ProjectMilestones } from "@/features/projects/components/project-milestones";
import { ProjectPreview } from "@/features/projects/components/project-preview";
import { ProjectStatusFields } from "@/features/projects/components/project-status-fields";
import {
  hasProjectFieldErrors,
  toProjectInput,
  validateCreateProject,
  type ProjectFieldErrors,
} from "@/features/projects/schemas";
import type { Client } from "@/features/clients/types/client";
import type {
  Project,
  ProjectFormValues,
} from "@/features/projects/types/project";
import {
  findProjectByName,
  getNextProjectCode,
} from "@/features/projects/utils";
import type { PermissionKey } from "@/features/roles/types/role";

interface ProjectCreateFormProps {
  /** Todos los proyectos: el código siguiente y cuántos tiene un contacto. */
  projects: Project[];
  /** Todos los contactos; el selector ofrece los activos. */
  clients: Client[];
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

/** El esquema del alta más el nombre repetido, contra la lista. */
function getClientCodes(
  values: ProjectFormValues,
  projects: Project[],
): ProjectFieldErrors {
  const codes = validateCreateProject(values);
  if (!codes.name && findProjectByName(projects, values.name)) {
    codes.name = "duplicate";
  }
  return codes;
}

/**
 * `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. El
 * inicio por defecto es hoy, que solo se conoce en el navegador.
 */
export function ProjectCreateForm({
  projects,
  clients,
  permissions,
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
      permissions={permissions}
      today={today}
    />
  );
}

function CreateForm({
  projects,
  clients,
  permissions,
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
  const [serverResult, setServerResult] = useState<ProjectServerResult | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  const codes = getClientCodes(values, projects);
  const errors = translateProjectErrors(
    { ...getServerCodes(serverResult, values), ...codes },
    { mode: "create", tried },
  );
  const isValid = !hasProjectFieldErrors(codes);

  function change(changes: Partial<ProjectFormValues>) {
    setValues((current) => ({ ...current, ...changes }));
  }

  /**
   * Valida en el navegador y, si pasa, guarda. Al guardar, `createProject`
   * redirige a la edición con `?created=1`; si falla, los valores se quedan.
   */
  function create() {
    if (pending) return;
    if (!isValid) {
      setTried(true);
      return;
    }
    const submitted = values;
    setServerResult(null);
    startTransition(async () => {
      const result = await createProject(toProjectInput(submitted));
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: result.fieldErrors ?? {},
          formError: result.formError ?? "",
        });
      }
    });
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
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={pending}
          >
            <CheckIcon />
            {pending ? "Creando…" : "Crear proyecto"}
          </button>
        </div>
      </div>

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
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
            linkNewClient={can(permissions, "clientes.crear")}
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
