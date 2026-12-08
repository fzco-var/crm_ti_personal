"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  ARCHIVED_ACTIVITY_TEXT,
  getCreatedActivityText,
  RESTORED_ACTIVITY_TEXT,
} from "@/features/clients/constants";
import {
  ACTIVITY_SELECT,
  CLIENT_SELECT,
  toClient,
  toClientActivity,
} from "@/features/clients/queries";
import {
  clientIdSchema,
  createClientSchema,
  getIssueCodes,
  updateClientSchema,
  type ClientFields,
} from "@/features/clients/schemas";
import type {
  Client,
  ClientActionResult,
  ClientActivity,
  ClientCreateValues,
  ClientUpdateValues,
} from "@/features/clients/types/client";
import { FORBIDDEN_ERROR } from "@/features/auth/constants";
import { hasPermission } from "@/features/auth/permissions";
import { getSessionUser, requireActionSession } from "@/features/auth/session";
import { getChangedGroups, getUpdateText } from "@/features/clients/utils";
import { db } from "@/lib/db";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";
const CLIENT_GONE = "Este contacto ya no existe.";

/**
 * Los errores de campo van como códigos. Uno sin campo (una clave de más o
 * un valor que no es objeto) solo llega manipulando la llamada.
 */
function invalid(codes: Record<string, string>): ClientActionResult {
  return Object.keys(codes).length > 0
    ? { ok: false, fieldErrors: codes }
    : { ok: false, formError: SAVE_ERROR };
}

/** Registra el error sin los valores del formulario ni la consulta. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[clients] ${action} falló: ${detail}`);
}

/** Las columnas de `client` desde los campos ya validados. */
function toClientData(values: ClientFields) {
  return {
    first_name: values.firstName,
    last_name: values.lastName,
    company: values.company,
    number: values.phone,
    prefix_number: values.phonePrefix,
    email: values.email,
    address: values.street,
    office: values.unit || null,
    city: values.city,
    region: values.region,
    contact_role: values.role,
    notes: values.notes || null,
  };
}

function revalidateClients() {
  revalidatePath("/clients", "layout");
}

/**
 * Inserta el cliente y su entrada `created`, con el nombre del usuario de la
 * sesión, en una transacción. Si ese usuario ya no existe, no escribe. Con
 * `createAnother`, devuelve el cliente para seguir en el alta; si no,
 * redirige a su edición con `?created=1`.
 */
export async function createClient(
  input: ClientCreateValues,
): Promise<ClientActionResult> {
  await requireActionSession();
  if (!(await hasPermission("clientes.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = createClientSchema.safeParse(input);
  if (!parsed.success) return invalid(getIssueCodes(parsed.error));
  const { createAnother, ...values } = parsed.data;

  let client: Client;
  try {
    const author = await getSessionUser();
    if (!author) return { ok: false, formError: SAVE_ERROR };
    const authorName = `${author.firstName} ${author.lastName}`;
    client = await db.$transaction(async (tx) => {
      const row = await tx.client.create({
        data: toClientData(values),
        select: CLIENT_SELECT,
      });
      await tx.client_activity.create({
        data: {
          id_client: row.id_client,
          action: "created",
          text: getCreatedActivityText(authorName),
          created_at: row.created_at,
        },
        select: ACTIVITY_SELECT,
      });
      return toClient(row);
    });
  } catch (error) {
    logError("createClient", error);
    return { ok: false, formError: SAVE_ERROR };
  }

  revalidateClients();
  // Fuera del try: `redirect` lanza para navegar.
  if (!createAnother) redirect(`/clients/${client.id}?created=1`);
  return { ok: true, client };
}

/** Lanzado dentro de una transacción si el cliente ya no existe. */
class ClientGoneError extends Error {}

/** `P2025` (la fila desapareció entre la lectura y la escritura) o la propia. */
function isGone(error: unknown) {
  return (
    error instanceof ClientGoneError ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025")
  );
}

/**
 * Compara con lo guardado, no con lo que el formulario cree que había: el
 * historial solo dice lo que de verdad cambió. Si nada cambió, devuelve el
 * cliente sin escribir.
 */
export async function updateClient(
  input: ClientUpdateValues,
): Promise<ClientActionResult> {
  await requireActionSession();
  if (!(await hasPermission("clientes.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = updateClientSchema.safeParse(input);
  if (!parsed.success) return invalid(getIssueCodes(parsed.error));
  const { id, ...values } = parsed.data;

  let result: { client: Client; entry?: ClientActivity };
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.client.findUnique({
        where: { id_client: id },
        select: CLIENT_SELECT,
      });
      if (!row) throw new ClientGoneError();
      const original = toClient(row);
      const groups = getChangedGroups(values, original);
      if (groups.length === 0) return { client: original };

      const updated = await tx.client.update({
        where: { id_client: id },
        data: toClientData(values),
        select: CLIENT_SELECT,
      });
      const entry = await tx.client_activity.create({
        data: {
          id_client: id,
          action: "updated",
          text: getUpdateText(groups, original, values),
        },
        select: ACTIVITY_SELECT,
      });
      return { client: toClient(updated), entry: toClientActivity(entry) };
    });
  } catch (error) {
    if (isGone(error)) return { ok: false, formError: CLIENT_GONE };
    logError("updateClient", error);
    return { ok: false, formError: SAVE_ERROR };
  }

  if (result.entry) revalidateClients();
  return { ok: true, ...result };
}

/**
 * Archiva o restaura, con su entrada en el historial, en una transacción.
 * Si ya estaba en ese estado, devuelve el cliente sin escribir.
 */
async function setArchived(
  action: string,
  id: string,
  archive: boolean,
): Promise<ClientActionResult> {
  const parsedId = clientIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: CLIENT_GONE };
  const clientId = parsedId.data;

  let result: { client: Client; entry?: ClientActivity };
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.client.findUnique({
        where: { id_client: clientId },
        select: CLIENT_SELECT,
      });
      if (!row) throw new ClientGoneError();
      if ((row.archived_at !== null) === archive) {
        return { client: toClient(row) };
      }

      const now = new Date();
      const updated = await tx.client.update({
        where: { id_client: clientId },
        data: { archived_at: archive ? now : null },
        select: CLIENT_SELECT,
      });
      const entry = await tx.client_activity.create({
        data: {
          id_client: clientId,
          action: archive ? "archived" : "restored",
          text: archive ? ARCHIVED_ACTIVITY_TEXT : RESTORED_ACTIVITY_TEXT,
          created_at: now,
        },
        select: ACTIVITY_SELECT,
      });
      return { client: toClient(updated), entry: toClientActivity(entry) };
    });
  } catch (error) {
    if (isGone(error)) return { ok: false, formError: CLIENT_GONE };
    logError(action, error);
    return { ok: false, formError: SAVE_ERROR };
  }

  if (result.entry) revalidateClients();
  return { ok: true, ...result };
}

/**
 * Borra el cliente para siempre. Las relaciones son `NoAction`: en una
 * transacción deja sin cliente sus tickets, sus entradas en la actividad de
 * los tickets, sus proyectos y servicios, borra su historial y después el
 * cliente. No revalida: Next volvería a pedir la
 * edición del cliente borrado, que mostraría "no encontrado" en vez del aviso.
 */
export async function deleteClient(id: string): Promise<ClientActionResult> {
  await requireActionSession();
  if (!(await hasPermission("clientes.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsedId = clientIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: CLIENT_GONE };
  const clientId = parsedId.data;

  try {
    await db.$transaction(async (tx) => {
      const where = { id_client: clientId };
      await tx.tickets.updateMany({ where, data: { id_client: null } });
      // Sus entradas en la actividad de los tickets pasan a "Contacto eliminado".
      await tx.ticket_activity.updateMany({
        where,
        data: { id_client: null },
      });
      await tx.project.updateMany({ where, data: { id_client: null } });
      await tx.services.updateMany({ where, data: { id_client: null } });
      await tx.client_activity.deleteMany({ where });
      await tx.client.delete({ where, select: { id_client: true } });
    });
  } catch (error) {
    if (isGone(error)) return { ok: false, formError: CLIENT_GONE };
    logError("deleteClient", error);
    return { ok: false, formError: SAVE_ERROR };
  }
  return { ok: true };
}

export async function archiveClient(id: string): Promise<ClientActionResult> {
  await requireActionSession();
  if (!(await hasPermission("clientes.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  return setArchived("archiveClient", id, true);
}

export async function unarchiveClient(id: string): Promise<ClientActionResult> {
  await requireActionSession();
  if (!(await hasPermission("clientes.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  return setArchived("unarchiveClient", id, false);
}
