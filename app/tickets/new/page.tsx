import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { listClients } from "@/features/clients/queries";
import { listProjects } from "@/features/projects/queries";
import { TicketCreateForm } from "@/features/tickets/components/ticket-create-form";
import { listTickets } from "@/features/tickets/queries";

export const metadata: Metadata = { title: "Nuevo ticket" };

export default function NewTicketPage({
  searchParams,
}: PageProps<"/tickets/new">) {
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
      <NewTicketData searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * Los tickets dan el código siguiente, los duplicados y el resumen del
 * proyecto. Un `client` ausente, desconocido o archivado deja el alta normal.
 */
async function NewTicketData({
  searchParams,
}: Pick<PageProps<"/tickets/new">, "searchParams">) {
  const { client } = await searchParams;
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "tickets.crear")) return <ForbiddenNotice />;
  const [tickets, projects, clients] = await Promise.all([
    listTickets(),
    listProjects(),
    listClients(),
  ]);
  const clientId =
    typeof client === "string" &&
    clients.some(({ id, archivedAt }) => id === client && !archivedAt)
      ? client
      : undefined;

  return (
    <TicketCreateForm
      tickets={tickets}
      projects={projects}
      clients={clients}
      clientId={clientId}
      permissions={permissions}
    />
  );
}
