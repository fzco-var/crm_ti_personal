import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { listClients } from "@/features/clients/queries";
import { DashboardView } from "@/features/dashboard/components/dashboard-view";
import { listProjects } from "@/features/projects/queries";
import { listTickets } from "@/features/tickets/queries";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando dashboard…
          </p>
        </div>
      }
    >
      <DashboardData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function DashboardData() {
  await connection();
  const [clients, projects, tickets] = await Promise.all([
    listClients(),
    listProjects(),
    listTickets(),
  ]);

  return (
    <DashboardView clients={clients} projects={projects} tickets={tickets} />
  );
}
