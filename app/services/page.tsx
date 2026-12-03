import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { listClients } from "@/features/clients/queries";
import { listProjects } from "@/features/projects/queries";
import { ServicesList } from "@/features/services/components/services-list";
import { listServices } from "@/features/services/queries";

export const metadata: Metadata = { title: "Servicios" };

export default function ServicesPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando servicios…
          </p>
        </div>
      }
    >
      <ServicesData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function ServicesData() {
  await connection();
  const [services, projects, clients] = await Promise.all([
    listServices(),
    listProjects(),
    listClients(),
  ]);

  return (
    <ServicesList services={services} projects={projects} clients={clients} />
  );
}
