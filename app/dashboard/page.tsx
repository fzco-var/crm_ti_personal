import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { getSessionUser } from "@/features/auth/session";
import { listClients } from "@/features/clients/queries";
import { DashboardView } from "@/features/dashboard/components/dashboard-view";
import { listProjects } from "@/features/projects/queries";
import { listServices } from "@/features/services/queries";
import { listTickets } from "@/features/tickets/queries";
import { getFullName } from "@/features/users/utils";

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
  const [clients, projects, services, tickets, user] = await Promise.all([
    listClients(),
    listProjects(),
    listServices(),
    listTickets(),
    getSessionUser(),
  ]);

  return (
    <DashboardView
      userName={user ? getFullName(user) : ""}
      clients={clients}
      projects={projects}
      services={services}
      tickets={tickets}
    />
  );
}
