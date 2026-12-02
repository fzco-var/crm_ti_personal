import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { listClients } from "@/features/clients/queries";
import { ProjectEditForm } from "@/features/projects/components/project-edit-form";
import {
  getProjectById,
  listProjectActivity,
  listProjects,
} from "@/features/projects/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getProjectById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/projects/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  return {
    title: (await getProjectById(id))
      ? "Editar proyecto"
      : "Proyecto no encontrado",
  };
}

export default function EditProjectPage({
  params,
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
      <ProjectData params={params} />
    </Suspense>
  );
}

async function ProjectData({
  params,
}: Pick<PageProps<"/projects/[id]">, "params">) {
  const { id } = await params;
  await connection();
  const [project, projects, clients, activity] = await Promise.all([
    getProjectById(id),
    listProjects(),
    listClients(),
    listProjectActivity(id),
  ]);
  if (!project) notFound();

  return (
    <ProjectEditForm
      project={project}
      projects={projects}
      clients={clients}
      activity={activity}
    />
  );
}
