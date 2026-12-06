import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { listClients } from "@/features/clients/queries";
import { ProjectsList } from "@/features/projects/components/projects-list";
import { listProjects } from "@/features/projects/queries";

export const metadata: Metadata = { title: "Proyectos" };

export default function ProjectsPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando proyectos…
          </p>
        </div>
      }
    >
      <ProjectsData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function ProjectsData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "proyectos.ver")) return <ForbiddenNotice />;
  const [projects, clients] = await Promise.all([
    listProjects(),
    listClients(),
  ]);
  return (
    <ProjectsList
      projects={projects}
      clients={clients}
      permissions={permissions}
    />
  );
}
