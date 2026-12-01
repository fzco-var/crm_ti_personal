"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CREATED_ACTIVITY_TEXT } from "@/features/clients/constants";
import {
  ACTIVITY_SELECT,
  CLIENT_SELECT,
  toClient,
} from "@/features/clients/queries";
import {
  createClientSchema,
  getIssueCodes,
  type ClientFields,
} from "@/features/clients/schemas";
import type {
  Client,
  ClientActionResult,
  ClientCreateValues,
} from "@/features/clients/types/client";
import { db } from "@/lib/db";

// Endpoints POST públicos: hasta el spec de autenticación no comprueban la
// sesión, así que solo se usan en local y en preview.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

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
 * Inserta el cliente y su entrada `created` en una transacción. Con
 * `createAnother`, devuelve el cliente para seguir en el alta; si no,
 * redirige a su edición con `?created=1`.
 */
export async function createClient(
  input: ClientCreateValues,
): Promise<ClientActionResult> {
  const parsed = createClientSchema.safeParse(input);
  if (!parsed.success) return invalid(getIssueCodes(parsed.error));
  const { createAnother, ...values } = parsed.data;

  let client: Client;
  try {
    client = await db.$transaction(async (tx) => {
      const row = await tx.client.create({
        data: toClientData(values),
        select: CLIENT_SELECT,
      });
      await tx.client_activity.create({
        data: {
          id_client: row.id_client,
          action: "created",
          text: CREATED_ACTIVITY_TEXT,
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
