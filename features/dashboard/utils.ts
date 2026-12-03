import type { Client } from "@/features/clients/types/client";
import {
  ATTENTION_KIND_ORDER,
  ATTENTION_LIMIT,
  ATTENTION_SOON_DAYS,
  RECENT_TICKETS_LIMIT,
} from "@/features/dashboard/constants";
import type {
  AttentionItem,
  RenewalRange,
} from "@/features/dashboard/types/dashboard";
import type { Project } from "@/features/projects/types/project";
import { getProjectCompany, isOverdue } from "@/features/projects/utils";
import type { Service, ServiceCharge } from "@/features/services/types/service";
import {
  formatCLP,
  getMonthlyContribution,
  getRenewalDays,
  getRevenueSummary,
} from "@/features/services/utils";
import { TICKET_STATUSES } from "@/features/tickets/constants";
import type { Ticket } from "@/features/tickets/types/ticket";
import {
  formatDays,
  formatHoursAgo,
  getDaysUntil,
  getHoursSince,
  getTicketsByProject,
} from "@/features/tickets/utils";

/*
 * El dashboard solo lee: recibe las listas de la base y las calcula con las
 * utilidades de proyectos, servicios y tickets.
 */

// Definiciones

export function isOpenTicket({ status }: Pick<Ticket, "status">) {
  return status !== "Cerrado";
}

export function isHighPriority({ priority }: Pick<Ticket, "priority">) {
  return priority === "Alta" || priority === "Urgente";
}

/** "hace 1 día", desde la apertura. */
export function getTicketOpenedText(
  { createdAt }: Pick<Ticket, "createdAt">,
  now: number,
) {
  return formatHoursAgo(getHoursSince(createdAt, now));
}

/** El código del proyecto, también si está archivado; "" sin proyecto. */
function getProjectCode(projects: Project[], { projectId }: Ticket) {
  return projects.find(({ id }) => id === projectId)?.code ?? "";
}

/** Ni archivado ni completado. */
export function isActiveProject({
  status,
  archivedAt,
}: Pick<Project, "status" | "archivedAt">) {
  return archivedAt === null && status !== "Completado";
}

function isOverdueProject(project: Project, today: string) {
  return isActiveProject(project) && isOverdue(project, today);
}

/** La empresa del contacto, también si está archivado; "Sin contacto" si se eliminó. */
export function getCompany(
  clients: Client[],
  { clientId }: Pick<Project, "clientId">,
) {
  return getProjectCompany(clients, { clientId }) || "Sin contacto";
}

/** Cargos sin pagar de servicios no cancelados, en el orden de la lista. */
export function getPendingCharges(services: Service[]) {
  return services
    .filter(({ status }) => status !== "Cancelado")
    .flatMap((service) =>
      service.charges
        .filter(({ paidAt }) => paidAt === null)
        .map((charge) => ({ service, charge })),
    );
}

/** Meses entre el periodo del cargo y el mes de hoy: 0 es el mes en curso. */
function getChargeMonthsAgo({ period }: ServiceCharge, today: string) {
  const toMonths = (date: string) =>
    Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  return toMonths(today) - toMonths(period);
}

// Cabecera

/** "Buenos días" antes de las 12, "Buenas tardes" antes de las 20 y "Buenas noches" desde las 20. */
export function getGreeting(hour: number) {
  if (hour < 12) return "Buenos días";
  if (hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

/** "viernes, 27 de noviembre de 2026" */
export function formatLongDate(date: string) {
  return new Date(date).toLocaleDateString("es-CL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "hace 3 d", "hoy", "mañana" o "en 4 d". */
export function formatRelativeDays(days: number) {
  if (days < 0) return `hace ${-days} d`;
  if (days === 0) return "hoy";
  if (days === 1) return "mañana";
  return `en ${days} d`;
}

// Indicadores

export function getDashboardKpis(
  projects: Project[],
  services: Service[],
  tickets: Ticket[],
  today: string,
) {
  const { revenue, margin, marginPercent } = getRevenueSummary(services);
  const pending = getPendingCharges(services);
  const openTickets = tickets.filter(isOpenTicket);
  const activeProjects = projects.filter(isActiveProject);

  return {
    revenue,
    margin,
    marginPercent,
    pendingAmount: pending.reduce((sum, { charge }) => sum + charge.amount, 0),
    pendingCount: pending.length,
    openTicketCount: openTickets.length,
    // Los de estado "Abierto", entre los sin cerrar.
    newTicketCount: openTickets.filter(({ status }) => status === "Abierto")
      .length,
    highPriorityCount: openTickets.filter(isHighPriority).length,
    activeProjectCount: activeProjects.length,
    overdueProjectCount: activeProjects.filter((project) =>
      isOverdue(project, today),
    ).length,
  };
}

// Necesita tu atención

/** "sin tickets abiertos", "1 ticket abierto" o "3 tickets abiertos". */
function formatOpenTickets(count: number) {
  if (count === 0) return "sin tickets abiertos";
  return count === 1 ? "1 ticket abierto" : `${count} tickets abiertos`;
}

/** "este mes", "hace 1 mes" o "hace 3 meses". */
function formatChargeMonth(monthsAgo: number) {
  if (monthsAgo === 0) return "este mes";
  return monthsAgo === 1 ? "hace 1 mes" : `hace ${monthsAgo} meses`;
}

/** "1 hito pendiente" o "3 hitos pendientes". */
function formatPendingMilestones(count: number) {
  return count === 1 ? "1 hito pendiente" : `${count} hitos pendientes`;
}

function getOverdueProjectItems(
  clients: Client[],
  projects: Project[],
  tickets: Ticket[],
  today: string,
): AttentionItem[] {
  return projects
    .filter((project) => isOverdueProject(project, today))
    .map((project) => {
      const days = getDaysUntil(project.endDate, today);
      return {
        id: `project-${project.id}`,
        kind: "critical",
        title: `${project.code} · ${project.name}`,
        detail: [
          "Proyecto atrasado",
          getCompany(clients, project),
          formatOpenTickets(
            getTicketsByProject(tickets, project.id).filter(isOpenTicket)
              .length,
          ),
        ].join(" · "),
        href: `/projects/${project.id}`,
        whenText: formatRelativeDays(days),
        sortDays: days,
      };
    });
}

function getHighPriorityTicketItems(
  projects: Project[],
  tickets: Ticket[],
  today: string,
  now: number,
): AttentionItem[] {
  return tickets
    .filter((ticket) => isOpenTicket(ticket) && isHighPriority(ticket))
    .map((ticket) => {
      const dueInDays = ticket.dueDate
        ? getDaysUntil(ticket.dueDate, today)
        : null;
      return {
        id: `ticket-${ticket.id}`,
        kind: "critical",
        title: `${ticket.code} · ${ticket.title}`,
        detail: [
          ticket.priority === "Urgente"
            ? "Prioridad urgente"
            : "Prioridad alta",
          getProjectCode(projects, ticket),
          `abierto ${getTicketOpenedText(ticket, now)}`,
        ]
          .filter(Boolean)
          .join(" · "),
        href: `/tickets/${ticket.id}`,
        whenText:
          dueInDays === null ? "sin fecha" : formatRelativeDays(dueInDays),
        sortDays: dueInDays,
      };
    });
}

function getPendingChargeItems(
  clients: Client[],
  services: Service[],
  today: string,
): AttentionItem[] {
  return getPendingCharges(services).map(({ service, charge }) => {
    const monthsAgo = getChargeMonthsAgo(charge, today);
    return {
      id: `charge-${charge.id}`,
      kind: "money",
      title: `Cobro pendiente de ${formatCLP(charge.amount)}`,
      detail: `${service.name} · ${getCompany(clients, service)}`,
      href: `/services/${service.id}`,
      whenText: formatChargeMonth(monthsAgo),
      // Un cargo solo conoce su mes. `0 -` evita el −0 del mes en curso.
      sortDays: 0 - 30 * monthsAgo,
    };
  });
}

function getManualRenewalItems(
  clients: Client[],
  services: Service[],
  today: string,
): AttentionItem[] {
  return services
    .filter(
      (service) =>
        service.status === "Activo" &&
        !service.autoRenew &&
        getRenewalDays(service, today) <= ATTENTION_SOON_DAYS,
    )
    .map((service) => {
      const days = getRenewalDays(service, today);
      return {
        id: `renewal-${service.id}`,
        kind: "clock",
        title: "Renovar servicio (manual)",
        detail: `${formatCLP(service.charge)} / ${service.period} · ${getCompany(clients, service)}`,
        href: `/services/${service.id}`,
        whenText: formatRelativeDays(days),
        sortDays: days,
      };
    });
}

function getEndingProjectItems(
  clients: Client[],
  projects: Project[],
  today: string,
): AttentionItem[] {
  return projects
    .filter((project) => {
      const days = getDaysUntil(project.endDate, today);
      return (
        isActiveProject(project) &&
        project.status === "En curso" &&
        days >= 0 &&
        days <= ATTENTION_SOON_DAYS
      );
    })
    .map((project) => {
      const days = getDaysUntil(project.endDate, today);
      return {
        id: `project-${project.id}`,
        kind: "clock",
        title: `${project.code} · ${project.name}`,
        detail: [
          "Termina pronto",
          getCompany(clients, project),
          formatPendingMilestones(
            project.milestones.filter(({ done }) => !done).length,
          ),
        ].join(" · "),
        href: `/projects/${project.id}`,
        whenText: formatRelativeDays(days),
        sortDays: days,
      };
    });
}

/** `sortDays` ascendente con los `null` al final, luego el tipo; el orden de los datos lo da `sort`, que es estable. */
function compareAttentionItems(a: AttentionItem, b: AttentionItem) {
  if (a.sortDays !== b.sortDays) {
    if (a.sortDays === null) return 1;
    if (b.sortDays === null) return -1;
    return a.sortDays - b.sortDays;
  }
  return (
    ATTENTION_KIND_ORDER.indexOf(a.kind) - ATTENTION_KIND_ORDER.indexOf(b.kind)
  );
}

/** Los 6 avisos más urgentes y cuántos quedan fuera. */
export function getAttentionItems(
  clients: Client[],
  projects: Project[],
  services: Service[],
  tickets: Ticket[],
  today: string,
  now: number,
) {
  const all = [
    ...getOverdueProjectItems(clients, projects, tickets, today),
    ...getHighPriorityTicketItems(projects, tickets, today, now),
    ...getPendingChargeItems(clients, services, today),
    ...getManualRenewalItems(clients, services, today),
    ...getEndingProjectItems(clients, projects, today),
  ].sort(compareAttentionItems);

  return {
    items: all.slice(0, ATTENTION_LIMIT),
    moreCount: Math.max(0, all.length - ATTENTION_LIMIT),
  };
}

// Proyectos activos

/** "En pausa", "Atrasado 3 días", "Planificado · termina en 12 d", "Termina hoy" o "Termina en 4 d". */
function getProjectDeadline(
  project: Project,
  today: string,
): {
  text: string;
  tone: "danger" | "warning" | null;
} {
  const { status } = project;
  const endInDays = getDaysUntil(project.endDate, today);
  if (status === "En pausa") return { text: "En pausa", tone: null };
  if (isOverdue(project, today)) {
    return { text: `Atrasado ${formatDays(-endInDays)}`, tone: "danger" };
  }
  if (status === "Planificado") {
    return { text: `Planificado · termina en ${endInDays} d`, tone: null };
  }
  return {
    text: endInDays === 0 ? "Termina hoy" : `Termina en ${endInDays} d`,
    tone: endInDays <= ATTENTION_SOON_DAYS ? "warning" : null,
  };
}

/** Proyectos ni archivados ni completados por término ascendente, con plazo y avance. */
export function getActiveProjects(
  clients: Client[],
  projects: Project[],
  today: string,
) {
  return projects
    .filter(isActiveProject)
    .sort(
      (a, b) => getDaysUntil(a.endDate, today) - getDaysUntil(b.endDate, today),
    )
    .map((project) => {
      const total = project.milestones.length;
      const done = project.milestones.filter(
        (milestone) => milestone.done,
      ).length;
      return {
        project,
        company: getCompany(clients, project),
        deadline: getProjectDeadline(project, today),
        // El atraso pesa más que la pausa.
        barTone: isOverdue(project, today)
          ? ("danger" as const)
          : project.status === "En pausa"
            ? ("paused" as const)
            : ("default" as const),
        doneMilestones: done,
        totalMilestones: total,
        progressPercent: total ? Math.round((done / total) * 100) : 0,
      };
    });
}

// Ingreso recurrente por cliente

/**
 * Empresas con ingreso mensual mayor que 0, de mayor a menor. Los servicios
 * cuyo contacto no está en la base se agrupan en "Sin contacto".
 */
export function getRevenueByCompany(clients: Client[], services: Service[]) {
  const byCompany = new Map<string, { amount: number; serviceCount: number }>();
  for (const service of services) {
    const amount = getMonthlyContribution(service);
    if (amount <= 0) continue;
    const company = getCompany(clients, service);
    const row = byCompany.get(company) ?? { amount: 0, serviceCount: 0 };
    byCompany.set(company, {
      amount: row.amount + amount,
      serviceCount: row.serviceCount + 1,
    });
  }

  const total = [...byCompany.values()].reduce(
    (sum, { amount }) => sum + amount,
    0,
  );
  const rows = [...byCompany]
    .map(([company, row]) => ({
      company,
      ...row,
      share: total ? row.amount / total : 0,
      percent: total ? Math.round((row.amount / total) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  return { rows, total };
}

// Tickets sin cerrar

/** Cantidad por estado: Abierto, En curso y En espera. */
export function getTicketStatusCounts(tickets: Ticket[]) {
  return TICKET_STATUSES.filter((status) => status !== "Cerrado").map(
    (status) => ({
      status,
      count: tickets.filter((ticket) => ticket.status === status).length,
    }),
  );
}

/** Los 5 tickets sin cerrar con el `updatedAt` más reciente. */
export function getRecentTickets(
  projects: Project[],
  tickets: Ticket[],
  now: number,
) {
  return tickets
    .filter(isOpenTicket)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, RECENT_TICKETS_LIMIT)
    .map((ticket) => ({
      ticket,
      projectCode: getProjectCode(projects, ticket),
      openedText: getTicketOpenedText(ticket, now),
    }));
}

// Próximas renovaciones

/** Servicios activos que renuevan dentro del rango, vencidos incluidos, por fecha ascendente. */
export function getRenewals(
  clients: Client[],
  services: Service[],
  range: RenewalRange,
  today: string,
) {
  const list = services
    .map((service) => ({
      service,
      company: getCompany(clients, service),
      days: getRenewalDays(service, today),
    }))
    .filter(({ service, days }) => service.status === "Activo" && days <= range)
    .sort((a, b) => a.days - b.days);

  return {
    list,
    manualCount: list.filter(({ service }) => !service.autoRenew).length,
  };
}
