import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import {
  getSessionPermissions,
  hasPermission,
} from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { listClients } from "@/features/clients/queries";
import { ProjectEditForm } from "@/features/projects/components/project-edit-form";
import {
  getProjectById,
  listProjectActivity,
  listProjects,
} from "@/features/projects/queries";
import { listTicketsByProject } from "@/features/tickets/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getProjectById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/projects/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  // Sin permiso no consulta el proyecto: el título no revela si existe.
  if (!(await hasPermission("proyectos.ver"))) return { title: "Proyectos" };
  return {
    title: (await getProjectById(id))
      ? "Editar proyecto"
      : "Proyecto no encontrado",
  };
}

export default function EditProjectPage({
  params,
  searchParams,
}: PageProps<"/projects/[id]">) {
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
      <ProjectData params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** `?created=1` llega desde el alta y muestra su aviso. */
async function ProjectData({
  params,
  searchParams,
}: PageProps<"/projects/[id]">) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "proyectos.ver")) return <ForbiddenNotice />;
  const [project, projects, clients, activity, tickets] = await Promise.all([
    getProjectById(id),
    listProjects(),
    listClients(),
    listProjectActivity(id),
    // Sin `tickets.ver` no hay panel de tickets: no se leen.
    can(permissions, "tickets.ver") ? listTicketsByProject(id) : [],
  ]);
  if (!project) notFound();

  return (
    <ProjectEditForm
      project={project}
      projects={projects}
      clients={clients}
      activity={activity}
      tickets={tickets}
      permissions={permissions}
      created={created === "1"}
    />
  );
}
