import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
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
  return {
    title: (await getTicketById(id)) ? "Editar ticket" : "Ticket no encontrado",
  };
}

export default function EditTicketPage({ params }: PageProps<"/tickets/[id]">) {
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
      <TicketData params={params} />
    </Suspense>
  );
}

async function TicketData({
  params,
}: Pick<PageProps<"/tickets/[id]">, "params">) {
  const { id } = await params;
  await connection();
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
    />
  );
}
