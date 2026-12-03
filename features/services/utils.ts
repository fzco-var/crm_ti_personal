import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import {
  LOW_MARGIN_RATIO,
  OWN_PROVIDER,
  RENEWAL_SOON_DAYS,
  RENEWAL_UPCOMING_DAYS,
  SERVICE_RENEWAL_DAYS,
  SERVICE_STATUSES,
} from "@/features/services/constants";
import type {
  Service,
  ServiceActivityAction,
  ServiceCharge,
  ServiceFormValues,
  ServicePeriod,
  ServiceStatus,
} from "@/features/services/types/service";
import {
  addMonths,
  findProjectClient,
  getClientName,
  getProjectCompany,
} from "@/features/projects/utils";
import {
  addDays,
  formatDate,
  formatDays,
  getDaysUntil,
  isPastDate,
} from "@/features/tickets/utils";
import { normalizeText } from "@/lib/text";

/*
 * Las fechas son textos "2026-11-26", como en tickets y proyectos. Los montos
 * mensuales se suman sin redondear y solo se redondean al formatear. Las
 * funciones reciben las listas de la base y, si cuentan días, `today`.
 */

// Montos

const CLP_FORMAT = new Intl.NumberFormat("es-CL", {
  style: "currency",
  currency: "CLP",
  maximumFractionDigits: 0,
});
const THOUSANDS_FORMAT = new Intl.NumberFormat("es-CL", {
  maximumFractionDigits: 0,
});

/** "$35.000" */
export function formatCLP(amount: number) {
  return CLP_FORMAT.format(Math.round(amount));
}

/** "+$5.000" o "−$35.000"; el signo menos es tipográfico. */
export function formatCLPDelta(amount: number) {
  const rounded = Math.round(amount);
  return `${rounded < 0 ? "−" : "+"}${formatCLP(Math.abs(rounded))}`;
}

/** "35.000" para el campo de monto; vacío si es 0. */
export function formatThousands(amount: number) {
  return amount ? THOUSANDS_FORMAT.format(amount) : "";
}

/** Solo los dígitos del texto; 0 si no hay ninguno. */
export function parseMoney(text: string) {
  return Number.parseInt(text.replace(/\D/g, ""), 10) || 0;
}

/** El monto si es mensual, o 1/12 si es anual. */
export function toMonthly(amount: number, period: ServicePeriod) {
  return period === "año" ? amount / 12 : amount;
}

export function getMargin(charge: number, cost: number) {
  return charge - cost;
}

/** Porcentaje del cobro, redondeado; 0 si no hay cobro. */
export function getMarginPercent(charge: number, cost: number) {
  return charge ? Math.round((getMargin(charge, cost) / charge) * 100) : 0;
}

export function isLowMargin(charge: number, cost: number) {
  return charge > 0 && getMargin(charge, cost) < charge * LOW_MARGIN_RATIO;
}

/** Variación del cobro: "+14%", "0%" o "-20%". */
export function formatPercentDelta(before: number, after: number) {
  const percent = before ? Math.round(((after - before) / before) * 100) : 0;
  return `${percent > 0 ? "+" : ""}${percent}%`;
}

// Ingreso recurrente

type Contribution = Pick<Service, "status" | "charge" | "cost" | "period">;

function isActive({ status }: Pick<Service, "status">) {
  return status === "Activo";
}

/** Lo que el servicio suma al ingreso mensual: nada si no está activo. */
export function getMonthlyContribution({
  status,
  charge,
  period,
}: Pick<Service, "status" | "charge" | "period">) {
  return status === "Activo" ? toMonthly(charge, period) : 0;
}

export function getMonthlyRevenue(list: Contribution[]) {
  return list.reduce(
    (sum, service) => sum + getMonthlyContribution(service),
    0,
  );
}

export function getMonthlyCost(list: Contribution[]) {
  return list
    .filter(isActive)
    .reduce((sum, { cost, period }) => sum + toMonthly(cost, period), 0);
}

/** Ingreso, costo y margen mensuales de los servicios activos. */
export function getRevenueSummary(list: Contribution[]) {
  const revenue = getMonthlyRevenue(list);
  const cost = getMonthlyCost(list);
  return {
    revenue,
    cost,
    margin: revenue - cost,
    marginPercent: revenue ? Math.round(((revenue - cost) / revenue) * 100) : 0,
  };
}

// Renovaciones

type Renewal = Pick<Service, "status" | "renewDate">;

/** Días desde hoy hasta la renovación; negativos si ya pasó. */
export function getRenewalDays({ renewDate }: Renewal, today: string) {
  return getDaysUntil(renewDate, today);
}

export function isRenewalOverdue(service: Renewal, today: string) {
  return service.status === "Activo" && getRenewalDays(service, today) < 0;
}

export function isRenewalSoon(service: Renewal, today: string) {
  const days = getRenewalDays(service, today);
  return service.status === "Activo" && days >= 0 && days <= RENEWAL_SOON_DAYS;
}

/** Activos que renuevan entre hoy y 30 días, por fecha ascendente. */
export function getUpcomingRenewals(list: Service[], today: string) {
  return list
    .filter((service) => {
      const days = getRenewalDays(service, today);
      return isActive(service) && days >= 0 && days <= RENEWAL_UPCOMING_DAYS;
    })
    .sort((a, b) => a.renewDate.localeCompare(b.renewDate));
}

/** "Cancelado", "Pausado, no se cobra", "Venció hace 3 días", "Renueva hoy" o "En 4 días". */
export function getRenewalText(service: Renewal, today: string) {
  if (service.status === "Cancelado") return "Cancelado";
  if (service.status === "En pausa") return "Pausado, no se cobra";
  const days = getRenewalDays(service, today);
  if (days < 0) return `Venció hace ${formatDays(-days)}`;
  if (days === 0) return "Renueva hoy";
  return `En ${formatDays(days)}`;
}

/** La renovación siguiente: 30 o 365 días después de la guardada. */
export function getNextRenewal({
  renewDate,
  period,
}: Pick<Service, "renewDate" | "period">) {
  return addDays(renewDate, SERVICE_RENEWAL_DAYS[period]);
}

// Indicadores

/** "Sin contacto" no cuenta entre las empresas. */
export function getServicesSummary(
  clients: Client[],
  list: Service[],
  today: string,
) {
  const active = list.filter(isActive);
  const upcoming = getUpcomingRenewals(list, today);
  const companies = active
    .map((service) => getServiceCompany(clients, service))
    .filter(Boolean);
  return {
    ...getRevenueSummary(list),
    activeCount: active.length,
    companyCount: new Set(companies).size,
    upcomingCount: upcoming.length,
    manualUpcomingCount: upcoming.filter(({ autoRenew }) => !autoRenew).length,
  };
}

// Clientes y proyectos

type ClientRef = { clientId: string | null };

/** La empresa del servicio es la de su contacto; `""` sin contacto. */
export function getServiceCompany(clients: Client[], { clientId }: ClientRef) {
  return getProjectCompany(clients, { clientId: clientId || null });
}

export function findServiceClient(clients: Client[], { clientId }: ClientRef) {
  return findProjectClient(clients, clientId || null);
}

/**
 * Los contactos que ofrece el selector: los no archivados, más el guardado
 * aunque esté archivado, agrupados por empresa en orden alfabético.
 */
export function getContactGroups(clients: Client[], savedClientId = "") {
  const contacts = clients.filter(
    ({ id, archivedAt }) => !archivedAt || id === savedClientId,
  );
  return Object.entries(Object.groupBy(contacts, ({ company }) => company))
    .map(([company, list = []]) => ({ company, contacts: list }))
    .sort((a, b) => a.company.localeCompare(b.company, "es"));
}

/**
 * Los proyectos no archivados cuyo contacto es de la empresa del contacto,
 * más el guardado aunque esté archivado o sea de otra empresa.
 */
export function getCompanyProjects(
  clients: Client[],
  projects: Project[],
  clientId: string,
  savedProjectId = "",
) {
  const company = getServiceCompany(clients, { clientId });
  return projects.filter(
    (project) =>
      project.id === savedProjectId ||
      (Boolean(company) &&
        !project.archivedAt &&
        getProjectCompany(clients, project) === company),
  );
}

export function getServiceProject(
  projects: Project[],
  { projectId }: Pick<Service, "projectId">,
) {
  return projectId ? projects.find(({ id }) => id === projectId) : undefined;
}

/** Empresas con servicios, en orden alfabético, sin "Sin contacto". */
export function getServiceCompanies(clients: Client[], list: Service[]) {
  return [
    ...new Set(list.map((service) => getServiceCompany(clients, service))),
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "es"));
}

/** Servicios no cancelados de la misma empresa, sin el propio; sin contacto, ninguno. */
export function getOtherServices(
  clients: Client[],
  services: Service[],
  service: Pick<Service, "id" | "clientId">,
) {
  const company = getServiceCompany(clients, service);
  if (!company) return [];
  return services.filter(
    (other) =>
      other.id !== service.id &&
      other.status !== "Cancelado" &&
      getServiceCompany(clients, other) === company,
  );
}

/**
 * Un servicio no cancelado de la misma empresa con el mismo nombre, sin
 * mayúsculas ni tildes. Sin contacto, no busca.
 */
export function findDuplicateService(
  clients: Client[],
  services: Service[],
  name: string,
  clientId: string,
  excludeId = "",
) {
  const company = getServiceCompany(clients, { clientId });
  const text = normalizeText(name.trim());
  if (!company || !text) return undefined;
  return services.find(
    (service) =>
      service.id !== excludeId &&
      service.status !== "Cancelado" &&
      getServiceCompany(clients, service) === company &&
      normalizeText(service.name) === text,
  );
}

// Listado

export type ServiceSortKey =
  "name" | "company" | "charge" | "renewal" | "status";

export interface ServicesSort {
  key: ServiceSortKey;
  direction: "ascending" | "descending";
}

function getStatusOrder(status: ServiceStatus) {
  return SERVICE_STATUSES.indexOf(status);
}

/** Nombre, proveedor, contacto, empresa y código de proyecto, sin mayúsculas ni tildes. */
export function matchesServiceSearch(
  clients: Client[],
  projects: Project[],
  service: Service,
  query: string,
) {
  const text = normalizeText(query);
  if (!text) return true;
  return normalizeText(
    [
      service.name,
      service.provider,
      getClientName(clients, service.clientId),
      getServiceCompany(clients, service),
      getServiceProject(projects, service)?.code ?? "",
    ].join(" "),
  ).includes(text);
}

export function sortServices(
  clients: Client[],
  list: Service[],
  { key, direction }: ServicesSort,
) {
  const compare: Record<ServiceSortKey, (a: Service, b: Service) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, "es"),
    company: (a, b) =>
      getServiceCompany(clients, a).localeCompare(
        getServiceCompany(clients, b),
        "es",
      ),
    charge: (a, b) =>
      toMonthly(a.charge, a.period) - toMonthly(b.charge, b.period),
    renewal: (a, b) =>
      getStatusOrder(a.status) - getStatusOrder(b.status) ||
      a.renewDate.localeCompare(b.renewDate),
    status: (a, b) => getStatusOrder(a.status) - getStatusOrder(b.status),
  };
  const sign = direction === "ascending" ? 1 : -1;
  return [...list].sort((a, b) => compare[key](a, b) * sign);
}

// Fechas

/** "nov 2026" */
export function formatMonth(date: string) {
  const month = new Date(date)
    .toLocaleDateString("es-CL", { month: "short", timeZone: "UTC" })
    .replaceAll(".", "");
  return `${month} ${date.slice(0, 4)}`;
}

/** Fecha local del navegador de un instante ISO, como "2026-11-26". */
export function toLocalDate(iso: string) {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** "desde abr 2026", con la fecha local del navegador. */
export function getSinceText(createdAt: string) {
  return `desde ${formatMonth(toLocalDate(createdAt))}`;
}

// Cobros

export function getChargesSummary(charges: ServiceCharge[]) {
  const paid = charges.filter(({ paidAt }) => paidAt !== null);
  const pending = charges.filter(({ paidAt }) => paidAt === null);
  const collected = paid.reduce((sum, { amount }) => sum + amount, 0);
  // Al proveedor se le paga cada periodo, aunque el cliente no haya pagado.
  const providerCost = charges.reduce((sum, { cost }) => sum + cost, 0);
  return {
    collected,
    providerCost,
    profit: collected - providerCost,
    pendingCount: pending.length,
    pendingAmount: pending.reduce((sum, { amount }) => sum + amount, 0),
  };
}

// Validación: los campos los comprueban los esquemas de `schemas.ts`.

/** `today` es nula durante el prerender. */
export function isPastRenewal(renewDate: string, today: string | null) {
  return isPastDate(renewDate, today);
}

/** `password:`, `contraseña=`, `token:`, `secret:`, `api_key:`… */
const SECRET_PATTERN =
  /(pass(word)?|contrase(ñ|n)a|token|secret|api[_ -]?key)\s*[:=]/i;

export function looksLikeSecret(notes: string) {
  return SECRET_PATTERN.test(notes);
}

// Formularios

/** En Mantención el proveedor es siempre "Tú". */
export function getFormProvider({
  type,
  provider,
}: Pick<ServiceFormValues, "type" | "provider">) {
  return type === "Mantención" ? OWN_PROVIDER : provider;
}

/** Valores iniciales del alta; cliente y proyecto se pueden conservar. */
export function getNewServiceValues(
  today: string,
  keep: Pick<ServiceFormValues, "clientId" | "projectId"> = {
    clientId: "",
    projectId: "",
  },
): ServiceFormValues {
  return {
    name: "",
    type: "Hosting e infraestructura",
    provider: "",
    clientId: keep.clientId,
    projectId: keep.projectId,
    period: "mes",
    charge: 0,
    cost: 0,
    renewDate: addMonths(today, 1),
    noticeDays: 7,
    autoRenew: true,
    status: "Activo",
    notes: "",
    endDate: "",
    cancelReason: "",
  };
}

/**
 * Valores de edición de un servicio guardado. Sin último día, el propuesto
 * es la renovación; sin contacto, `clientId` es `""`.
 */
export function toServiceFormValues(service: Service): ServiceFormValues {
  return {
    name: service.name,
    type: service.type,
    provider: service.provider,
    clientId: service.clientId ?? "",
    projectId: service.projectId ?? "",
    period: service.period,
    charge: service.charge,
    cost: service.cost,
    renewDate: service.renewDate,
    noticeDays: service.noticeDays,
    autoRenew: service.autoRenew,
    status: service.status,
    notes: service.notes,
    endDate: service.endDate || service.renewDate,
    cancelReason: service.cancelReason,
  };
}

// Cambios de la edición

// Campos que cuentan como cambio, en el orden del resumen y del historial. El
// estado, el último día y el motivo van aparte.
export type ServiceChangeField = Exclude<
  keyof ServiceFormValues,
  "status" | "endDate" | "cancelReason"
>;

export interface ServiceChange {
  field: ServiceChangeField;
  label: string; // "cobro", "tipo (Hosting e infraestructura → Mantención)"
}

type ContactName = Pick<Client, "id" | "firstName" | "lastName">;
type ChangeValues = Pick<ServiceFormValues, ServiceChangeField>;

const CHANGE_FIELDS: [ServiceChangeField, string, string][] = [
  ["name", "nombre", "el"],
  ["type", "tipo", "el"],
  ["provider", "proveedor", "el"],
  ["clientId", "contacto", "el"],
  ["projectId", "proyecto", "el"],
  ["period", "periodicidad", "la"],
  ["charge", "cobro", "el"],
  ["cost", "costo", "el"],
  ["renewDate", "renovación", "la"],
  ["noticeDays", "aviso", "el"],
  ["autoRenew", "renovación automática", "la"],
  ["notes", "notas", "las"],
];

/** "Andrea Valdés", o "Sin contacto" si no tiene o se eliminó. */
function getContactName(clients: ContactName[], clientId: string) {
  const client = clients.find(({ id }) => id === clientId);
  return client ? `${client.firstName} ${client.lastName}` : "Sin contacto";
}

/** Los textos se comparan sin espacios en los extremos, como los guarda Zod. */
function isSameValue(field: ServiceChangeField, a: unknown, b: unknown) {
  return field === "name" || field === "provider" || field === "notes"
    ? String(a).trim() === String(b).trim()
    : a === b;
}

/**
 * Los campos cambiados respecto a lo guardado, en orden. Tipo y contacto
 * llevan el valor anterior y el nuevo; los usan el resumen de cambios sin
 * guardar y el servidor.
 */
export function getChangedFields(
  clients: ContactName[],
  saved: ChangeValues,
  values: ChangeValues,
): ServiceChange[] {
  return CHANGE_FIELDS.filter(
    ([field]) => !isSameValue(field, saved[field], values[field]),
  ).map(([field, label]) => {
    if (field === "type") {
      return { field, label: `${label} (${saved.type} → ${values.type})` };
    }
    if (field === "clientId") {
      const from = getContactName(clients, saved.clientId);
      const to = getContactName(clients, values.clientId);
      return { field, label: `${label} (${from} → ${to})` };
    }
    return { field, label };
  });
}

/** "a", "a y b", "a, b y c". */
function joinWithY(items: string[]) {
  return items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

/** Corta a 255 caracteres, el largo de `service_activity.text`. */
export function toActivityText(text: string) {
  return text.length > 255 ? `${text.slice(0, 254)}…` : text;
}

type EntryValues = ChangeValues &
  Pick<ServiceFormValues, "status" | "endDate" | "cancelReason">;

/**
 * Las entradas del historial de una edición, de arriba abajo: el estado
 * (`paused`, `cancelled` o `reactivated`) y los cambios (`updated`). Vacío si
 * nada cambió. Solo la usa el servidor.
 */
export function getUpdateEntries(
  clients: ContactName[],
  // Como el resto de utilidades, recibe la lista; hoy ningún texto nombra el
  // proyecto ("Cambiaste el proyecto").
  projects: Pick<Project, "id" | "code" | "name">[],
  saved: EntryValues,
  values: EntryValues,
): { action: ServiceActivityAction; text: string }[] {
  const entries: { action: ServiceActivityAction; text: string }[] = [];
  if (values.status !== saved.status) {
    if (values.status === "En pausa") {
      entries.push({ action: "paused", text: "Servicio pausado" });
    } else if (values.status === "Cancelado") {
      const reason = values.cancelReason.trim();
      entries.push({
        action: "cancelled",
        text: `Servicio cancelado · último día: ${formatDate(values.endDate)}${reason ? ` · motivo: ${reason}` : ""}`,
      });
    } else {
      entries.push({ action: "reactivated", text: "Servicio reactivado" });
    }
  }
  const changes = getChangedFields(clients, saved, values);
  if (changes.length > 0) {
    const parts = changes.map(({ field, label }) => {
      const article = CHANGE_FIELDS.find(([key]) => key === field)?.[2];
      if (field === "charge" || field === "cost") {
        return `${article} ${label} (${formatCLP(saved[field])} → ${formatCLP(values[field])})`;
      }
      return `${article} ${label}`;
    });
    entries.push({ action: "updated", text: `Cambiaste ${joinWithY(parts)}` });
  }
  return entries.map((entry) => ({
    ...entry,
    text: toActivityText(entry.text),
  }));
}
