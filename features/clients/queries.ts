import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { requireSession } from "@/features/auth/session";
import { clientIdSchema } from "@/features/clients/schemas";
import type {
  Client,
  ClientActivity,
  ClientActivityAction,
  ClientRole,
} from "@/features/clients/types/client";
import { db } from "@/lib/db";

// Lecturas de `client` y `client_activity`.

export const CLIENT_SELECT = {
  id_client: true,
  first_name: true,
  last_name: true,
  company: true,
  number: true,
  prefix_number: true,
  email: true,
  address: true,
  office: true,
  city: true,
  region: true,
  contact_role: true,
  notes: true,
  created_at: true,
  archived_at: true,
} satisfies Prisma.clientSelect;

type ClientRow = Prisma.clientGetPayload<{ select: typeof CLIENT_SELECT }>;

export const ACTIVITY_SELECT = {
  id_activity: true,
  action: true,
  text: true,
  created_at: true,
} satisfies Prisma.client_activitySelect;

type ActivityRow = Prisma.client_activityGetPayload<{
  select: typeof ACTIVITY_SELECT;
}>;

/** Las columnas opcionales vuelven como `""`; Zod valida rol y acción al escribir. */
export function toClient(row: ClientRow): Client {
  return {
    id: row.id_client,
    firstName: row.first_name,
    lastName: row.last_name,
    company: row.company,
    phonePrefix: row.prefix_number ?? "",
    phone: row.number ?? "",
    email: row.email,
    street: row.address ?? "",
    unit: row.office ?? "",
    city: row.city ?? "",
    region: row.region ?? "",
    role: row.contact_role as ClientRole,
    notes: row.notes ?? "",
    createdAt: row.created_at.toISOString(),
    archivedAt: row.archived_at?.toISOString() ?? null,
  };
}

export function toClientActivity(row: ActivityRow): ClientActivity {
  return {
    id: row.id_activity,
    action: row.action as ClientActivityAction,
    text: row.text,
    createdAt: row.created_at.toISOString(),
  };
}

/** Todos, también los archivados. */
export async function listClients(): Promise<Client[]> {
  await requireSession();
  const rows = await db.client.findMany({
    select: CLIENT_SELECT,
    orderBy: [{ created_at: "asc" }, { id_client: "asc" }],
  });
  return rows.map(toClient);
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getClientById = cache(
  async (id: string): Promise<Client | null> => {
    await requireSession();
    const parsed = clientIdSchema.safeParse(id);
    if (!parsed.success) return null;
    const row = await db.client.findUnique({
      where: { id_client: parsed.data },
      select: CLIENT_SELECT,
    });
    return row ? toClient(row) : null;
  },
);

/** De la entrada más reciente a la más antigua. */
export async function listClientActivity(
  id: string,
): Promise<ClientActivity[]> {
  await requireSession();
  const parsed = clientIdSchema.safeParse(id);
  if (!parsed.success) return [];
  const rows = await db.client_activity.findMany({
    where: { id_client: parsed.data },
    select: ACTIVITY_SELECT,
    orderBy: [{ created_at: "desc" }, { id_activity: "desc" }],
  });
  return rows.map(toClientActivity);
}
