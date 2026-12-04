import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { requireSession } from "@/features/auth/session";
import { serviceIdSchema } from "@/features/services/schemas";
import type {
  Service,
  ServiceActivity,
  ServiceActivityAction,
  ServiceCharge,
  ServiceNoticeDays,
  ServicePeriod,
  ServiceStatus,
  ServiceType,
} from "@/features/services/types/service";
import { db } from "@/lib/db";

// Lecturas de `services`, `service_charge` y `service_activity`.

export const SERVICE_CHARGE_SELECT = {
  id_charge: true,
  period: true,
  amount: true,
  cost: true,
  paid_at: true,
} satisfies Prisma.service_chargeSelect;

export const SERVICE_SELECT = {
  id_services: true,
  name_services: true,
  type_service: true,
  provider: true,
  id_client: true,
  id_project: true,
  period: true,
  charge_client: true,
  cost: true,
  date_renovation: true,
  expiration_days: true,
  auto_renew: true,
  state: true,
  notes: true,
  end_date: true,
  cancel_reason: true,
  created_at: true,
  service_charge: {
    select: SERVICE_CHARGE_SELECT,
    orderBy: { period: "desc" },
  },
} satisfies Prisma.servicesSelect;

type ServiceRow = Prisma.servicesGetPayload<{ select: typeof SERVICE_SELECT }>;

export type ServiceChargeRow = Prisma.service_chargeGetPayload<{
  select: typeof SERVICE_CHARGE_SELECT;
}>;

export const SERVICE_ACTIVITY_SELECT = {
  id_activity: true,
  action: true,
  text: true,
  created_at: true,
} satisfies Prisma.service_activitySelect;

type ActivityRow = Prisma.service_activityGetPayload<{
  select: typeof SERVICE_ACTIVITY_SELECT;
}>;

/** Una columna DATE llega a medianoche UTC: "2026-12-10". */
function toDateText(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function toServiceCharge(row: ServiceChargeRow): ServiceCharge {
  return {
    id: row.id_charge,
    period: toDateText(row.period),
    amount: row.amount,
    cost: row.cost,
    paidAt: row.paid_at ? toDateText(row.paid_at) : null,
  };
}

/** Columnas opcionales nulas vuelven como `""`; Zod valida tipo, periodicidad y estado al escribir. */
export function toService(row: ServiceRow): Service {
  return {
    id: row.id_services,
    name: row.name_services,
    type: row.type_service as ServiceType,
    provider: row.provider,
    clientId: row.id_client,
    projectId: row.id_project,
    period: row.period as ServicePeriod,
    charge: row.charge_client,
    cost: row.cost,
    renewDate: toDateText(row.date_renovation),
    noticeDays: row.expiration_days as ServiceNoticeDays,
    autoRenew: row.auto_renew,
    status: row.state as ServiceStatus,
    notes: row.notes ?? "",
    createdAt: row.created_at.toISOString(),
    endDate: row.end_date ? toDateText(row.end_date) : "",
    cancelReason: row.cancel_reason ?? "",
    charges: row.service_charge.map(toServiceCharge),
  };
}

export function toServiceActivity(row: ActivityRow): ServiceActivity {
  return {
    id: row.id_activity,
    action: row.action as ServiceActivityAction,
    text: row.text,
    createdAt: row.created_at.toISOString(),
  };
}

/** Todos, también los cancelados, con sus cobros, por fecha de creación. */
export async function listServices(): Promise<Service[]> {
  await requireSession();
  const rows = await db.services.findMany({
    select: SERVICE_SELECT,
    orderBy: [{ created_at: "asc" }, { id_services: "asc" }],
  });
  return rows.map(toService);
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getServiceById = cache(
  async (id: string): Promise<Service | null> => {
    await requireSession();
    const parsed = serviceIdSchema.safeParse(id);
    if (!parsed.success) return null;
    const row = await db.services.findUnique({
      where: { id_services: parsed.data },
      select: SERVICE_SELECT,
    });
    return row ? toService(row) : null;
  },
);

/** De la entrada más reciente a la más antigua; `[]` si el `id` no es un UUID. */
export async function listServiceActivity(
  id: string,
): Promise<ServiceActivity[]> {
  await requireSession();
  const parsed = serviceIdSchema.safeParse(id);
  if (!parsed.success) return [];
  const rows = await db.service_activity.findMany({
    where: { id_services: parsed.data },
    select: SERVICE_ACTIVITY_SELECT,
    orderBy: [{ created_at: "desc" }, { id_activity: "desc" }],
  });
  return rows.map(toServiceActivity);
}
