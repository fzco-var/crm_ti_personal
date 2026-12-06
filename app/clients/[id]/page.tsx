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
import { ClientEditForm } from "@/features/clients/components/client-edit-form";
import {
  getClientById,
  listClientActivity,
  listClients,
} from "@/features/clients/queries";
import { listTicketsByClient } from "@/features/tickets/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getClientById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/clients/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  // Sin permiso no consulta el cliente: el título no revela si existe.
  if (!(await hasPermission("clientes.ver"))) return { title: "Clientes" };
  return {
    title: (await getClientById(id))
      ? "Editar cliente"
      : "Cliente no encontrado",
  };
}

export default function EditClientPage({
  params,
  searchParams,
}: PageProps<"/clients/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando cliente…
          </p>
        </div>
      }
    >
      <ClientData params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** `?created=1` llega desde el alta y muestra su aviso. */
async function ClientData({
  params,
  searchParams,
}: PageProps<"/clients/[id]">) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "clientes.ver")) return <ForbiddenNotice />;
  const [client, clients, activity, tickets] = await Promise.all([
    getClientById(id),
    listClients(),
    listClientActivity(id),
    // Sin `tickets.ver` no hay panel de tickets: no se leen.
    can(permissions, "tickets.ver") ? listTicketsByClient(id) : [],
  ]);
  if (!client) notFound();

  return (
    <ClientEditForm
      client={client}
      clients={clients}
      activity={activity}
      tickets={tickets}
      permissions={permissions}
      created={created === "1"}
    />
  );
}
