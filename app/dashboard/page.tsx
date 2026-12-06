import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { getSessionPermissions } from "@/features/auth/permissions";
import { getSessionUser } from "@/features/auth/session";
import { can } from "@/features/auth/utils";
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

/**
 * Lee la base en cada petición, nunca al prerenderizar. Proyectos, servicios
 * y tickets solo se leen con el `ver` de su módulo, y los contactos (para los
 * nombres de empresa), si se lee alguno de ellos.
 */
async function DashboardData() {
  await connection();
  const permissions = await getSessionPermissions();
  const canProjects = can(permissions, "proyectos.ver");
  const canServices = can(permissions, "servicios.ver");
  const canTickets = can(permissions, "tickets.ver");
  const [clients, projects, services, tickets, user] = await Promise.all([
    canProjects || canServices || canTickets ? listClients() : [],
    canProjects ? listProjects() : [],
    canServices ? listServices() : [],
    canTickets ? listTickets() : [],
    getSessionUser(),
  ]);

  return (
    <DashboardView
      userName={user ? getFullName(user) : ""}
      clients={clients}
      projects={projects}
      services={services}
      tickets={tickets}
      permissions={permissions}
    />
  );
}
