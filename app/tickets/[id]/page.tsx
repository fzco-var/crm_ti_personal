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
import { TicketEditForm } from "@/features/tickets/components/ticket-edit-form";
import {
  getTicketById,
  listTicketActivity,
  listTickets,
} from "@/features/tickets/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getTicketById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/tickets/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  // Sin permiso no consulta el ticket: el título no revela si existe.
  if (!(await hasPermission("tickets.ver"))) return { title: "Tickets" };
  return {
    title: (await getTicketById(id)) ? "Editar ticket" : "Ticket no encontrado",
  };
}

export default function EditTicketPage({
  params,
  searchParams,
}: PageProps<"/tickets/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando ticket…
          </p>
        </div>
      }
    >
      <TicketData params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** `?created=1` llega desde el alta y muestra su aviso. */
async function TicketData({
  params,
  searchParams,
}: PageProps<"/tickets/[id]">) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "tickets.ver")) return <ForbiddenNotice />;
  const [ticket, activity, tickets, projects, clients] = await Promise.all([
    getTicketById(id),
    listTicketActivity(id),
    listTickets(),
    listProjects(),
    listClients(),
  ]);
  if (!ticket) notFound();

  return (
    <TicketEditForm
      ticket={ticket}
      activity={activity}
      tickets={tickets}
      projects={projects}
      clients={clients}
      permissions={permissions}
      created={created === "1"}
    />
  );
}
