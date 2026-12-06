import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { listClients } from "@/features/clients/queries";
import { listProjects } from "@/features/projects/queries";
import { TicketsList } from "@/features/tickets/components/tickets-list";
import { listTickets } from "@/features/tickets/queries";

export const metadata: Metadata = { title: "Tickets" };

export default function TicketsPage({ searchParams }: PageProps<"/tickets">) {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando tickets…
          </p>
        </div>
      }
    >
      <TicketsData searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * Lee la base en cada petición, nunca al prerenderizar. Un `project` ausente
 * o desconocido deja el listado normal. El proyecto es la `key`: otro
 * parámetro reinicia el estado conservado del listado.
 */
async function TicketsData({
  searchParams,
}: Pick<PageProps<"/tickets">, "searchParams">) {
  const { project } = await searchParams;
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "tickets.ver")) return <ForbiddenNotice />;
  const [tickets, projects, clients] = await Promise.all([
    listTickets(),
    listProjects(),
    listClients(),
  ]);
  const projectId =
    typeof project === "string" && projects.some(({ id }) => id === project)
      ? project
      : undefined;

  return (
    <TicketsList
      key={projectId ?? ""}
      tickets={tickets}
      projects={projects}
      clients={clients}
      projectId={projectId}
      permissions={permissions}
    />
  );
}
