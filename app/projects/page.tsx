import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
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
  const [projects, clients] = await Promise.all([
    listProjects(),
    listClients(),
  ]);
  return <ProjectsList projects={projects} clients={clients} />;
}
