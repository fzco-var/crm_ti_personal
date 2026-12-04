"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useNow, useToday } from "@/components/use-today";
import type { Client } from "@/features/clients/types/client";
import { ActiveProjects } from "@/features/dashboard/components/active-projects";
import { AttentionList } from "@/features/dashboard/components/attention-list";
import { DashboardHeader } from "@/features/dashboard/components/dashboard-header";
import { DashboardKpis } from "@/features/dashboard/components/dashboard-kpis";
import { OpenTickets } from "@/features/dashboard/components/open-tickets";
import { RenewalsTimeline } from "@/features/dashboard/components/renewals-timeline";
import { RevenueByCompany } from "@/features/dashboard/components/revenue-by-company";
import { useCurrentHour } from "@/features/dashboard/use-current-hour";
import {
  getActiveProjects,
  getAttentionItems,
  getDashboardKpis,
  getRecentTickets,
  getRevenueByCompany,
  getTicketStatusCounts,
} from "@/features/dashboard/utils";
import type { Project } from "@/features/projects/types/project";
import type { Service } from "@/features/services/types/service";
import type { Ticket } from "@/features/tickets/types/ticket";

interface DashboardViewProps {
  /** `listClients()`: también los archivados. */
  clients: Client[];
  /** `listProjects()`: también los archivados, con hitos. */
  projects: Project[];
  /** `listServices()`: también los cancelados, con cobros. */
  services: Service[];
  /** `listTickets()`. */
  tickets: Ticket[];
  /** Nombre completo del usuario de la sesión, para el saludo. */
  userName: string;
}

function Dashboard({
  userName,
  clients,
  projects,
  services,
  tickets,
}: DashboardViewProps) {
  const today = useToday();
  const now = useNow();
  const hour = useCurrentHour();
  // Avisos marcados como resueltos; solo en esta visita.
  const [resolvedIds, setResolvedIds] = useState<string[]>([]);

  function toggleResolved(id: string) {
    setResolvedIds((ids) =>
      ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id],
    );
  }

  if (today === null || now === null || hour === null) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando dashboard…
        </p>
      </div>
    );
  }

  const attention = getAttentionItems(
    clients,
    projects,
    services,
    tickets,
    today,
    now,
  );
  const pendingCount = attention.items.filter(
    ({ id }) => !resolvedIds.includes(id),
  ).length;

  return (
    <div className="crm-content">
      <DashboardHeader
        today={today}
        hour={hour}
        userName={userName}
        pendingCount={pendingCount}
      />
      <DashboardKpis
        kpis={getDashboardKpis(projects, services, tickets, today)}
      />
      <AttentionList
        items={attention.items}
        moreCount={attention.moreCount}
        resolvedIds={resolvedIds}
        onToggle={toggleResolved}
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-6">
        <ActiveProjects
          projects={getActiveProjects(clients, projects, today)}
        />
        <RevenueByCompany rows={getRevenueByCompany(clients, services).rows} />
        <OpenTickets
          statusCounts={getTicketStatusCounts(tickets)}
          recentTickets={getRecentTickets(projects, tickets, now)}
        />
        <RenewalsTimeline clients={clients} services={services} today={today} />
      </div>
    </div>
  );
}

/** `bfcacheId` reinicia las casillas y el selector al entrar por un enlace, no con atrás. */
export function DashboardView(props: DashboardViewProps) {
  const { bfcacheId } = useRouter();
  return <Dashboard key={bfcacheId} {...props} />;
}
