import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { listClients } from "@/features/clients/queries";
import { listProjects } from "@/features/projects/queries";
import { ServiceCreateForm } from "@/features/services/components/service-create-form";
import { listServices } from "@/features/services/queries";

export const metadata: Metadata = { title: "Nuevo servicio" };

export default function NewServicePage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando servicio…
          </p>
        </div>
      }
    >
      <NewServiceData />
    </Suspense>
  );
}

/** Los servicios dan el ingreso mensual de la vista previa. */
async function NewServiceData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "servicios.crear")) return <ForbiddenNotice />;
  const [services, projects, clients] = await Promise.all([
    listServices(),
    listProjects(),
    listClients(),
  ]);

  return (
    <ServiceCreateForm
      services={services}
      projects={projects}
      clients={clients}
      permissions={permissions}
    />
  );
}
