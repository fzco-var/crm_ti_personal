import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { listClients } from "@/features/clients/queries";
import { ProjectCreateForm } from "@/features/projects/components/project-create-form";
import { listProjects } from "@/features/projects/queries";

export const metadata: Metadata = { title: "Nuevo proyecto" };

export default function NewProjectPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando proyecto…
          </p>
        </div>
      }
    >
      <NewProjectData />
    </Suspense>
  );
}

/** Los proyectos dan el código siguiente; los clientes, el selector. */
async function NewProjectData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "proyectos.crear")) return <ForbiddenNotice />;
  const [projects, clients] = await Promise.all([
    listProjects(),
    listClients(),
  ]);
  return (
    <ProjectCreateForm
      projects={projects}
      clients={clients}
      permissions={permissions}
    />
  );
}
