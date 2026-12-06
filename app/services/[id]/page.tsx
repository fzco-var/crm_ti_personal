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
import { listProjects } from "@/features/projects/queries";
import { ServiceEditForm } from "@/features/services/components/service-edit-form";
import {
  getServiceById,
  listServiceActivity,
  listServices,
} from "@/features/services/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getServiceById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/services/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  // Sin permiso no consulta el servicio: el título no revela si existe.
  if (!(await hasPermission("servicios.ver"))) return { title: "Servicios" };
  return {
    title: (await getServiceById(id))
      ? "Editar servicio"
      : "Servicio no encontrado",
  };
}

export default function EditServicePage({
  params,
  searchParams,
}: PageProps<"/services/[id]">) {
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
      <ServiceData params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** `?created=1` llega desde el alta y muestra su aviso. */
async function ServiceData({
  params,
  searchParams,
}: PageProps<"/services/[id]">) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "servicios.ver")) return <ForbiddenNotice />;
  const [service, activity, services, projects, clients] = await Promise.all([
    getServiceById(id),
    listServiceActivity(id),
    listServices(),
    listProjects(),
    listClients(),
  ]);
  if (!service) notFound();

  return (
    <ServiceEditForm
      service={service}
      activity={activity}
      services={services}
      projects={projects}
      clients={clients}
      permissions={permissions}
      created={created === "1"}
    />
  );
}
