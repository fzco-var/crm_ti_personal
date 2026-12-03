"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { OWN_PROVIDER } from "@/features/services/constants";
import { SERVICE_SELECT, toService } from "@/features/services/queries";
import {
  createServiceSchema,
  getServiceFieldErrors,
  hasServiceFieldErrors,
  type CreateServiceInput,
  type ServiceFieldErrors,
  type ServiceFields,
} from "@/features/services/schemas";
import type { ServiceActionResult } from "@/features/services/types/service";
import { db } from "@/lib/db";
import { normalizeText } from "@/lib/text";

// Endpoints POST públicos: hasta el spec de autenticación no comprueban la
// sesión, así que solo se usan en local y en preview.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

/**
 * Los errores de campo van como códigos. Uno sin campo (una clave de más o
 * un valor que no es objeto) solo llega manipulando la llamada.
 */
function invalid(fieldErrors: ServiceFieldErrors): ServiceActionResult {
  return hasServiceFieldErrors(fieldErrors)
    ? { ok: false, fieldErrors }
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
  console.error(`[services] ${action} falló: ${detail}`);
}

/** Lanzado dentro de una transacción con un error de campo. */
class FieldErrorsThrown extends Error {
  constructor(readonly fieldErrors: ServiceFieldErrors) {
    super("FieldErrorsThrown");
  }
}

/** Los errores de campo o el genérico, que se registra. */
function handleWriteError(action: string, error: unknown): ServiceActionResult {
  if (error instanceof FieldErrorsThrown) {
    return { ok: false, fieldErrors: error.fieldErrors };
  }
  logError(action, error);
  return { ok: false, formError: SAVE_ERROR };
}

/** Una fecha "AAAA-MM-DD" como columna DATE (medianoche UTC). */
function toDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`);
}

/**
 * Las columnas de `services` desde los campos ya validados. En Mantención el
 * proveedor es "Tú" y el costo 0, sin importar lo enviado. Sin "Cancelado",
 * no hay último día ni motivo.
 */
function toServiceData(values: ServiceFields) {
  const maintenance = values.type === "Mantención";
  return {
    name_services: values.name,
    type_service: values.type,
    provider: maintenance ? OWN_PROVIDER : values.provider,
    id_client: values.clientId || null,
    id_project: values.projectId || null,
    period: values.period,
    charge_client: values.charge,
    cost: maintenance ? 0 : values.cost,
    date_renovation: toDate(values.renewDate),
    expiration_days: values.noticeDays,
    auto_renew: values.autoRenew,
    state: values.status,
    notes: values.notes || null,
    end_date: null,
    cancel_reason: null,
  };
}

/**
 * El contacto existe; uno archivado solo se acepta si es el ya guardado.
 * Devuelve su empresa.
 */
async function checkClient(
  tx: Prisma.TransactionClient,
  clientId: string,
  savedClientId?: string | null,
) {
  const client = await tx.client.findUnique({
    where: { id_client: clientId },
    select: { company: true, archived_at: true },
  });
  if (!client) throw new FieldErrorsThrown({ clientId: "gone" });
  if (client.archived_at && clientId !== savedClientId) {
    throw new FieldErrorsThrown({ clientId: "archived" });
  }
  return client.company;
}

/**
 * El proyecto existe; uno archivado solo se acepta si es el ya guardado. Si
 * `checkCompany`, su contacto debe ser de la empresa del servicio (`company`,
 * `""` si no tiene contacto).
 */
async function checkProject(
  tx: Prisma.TransactionClient,
  projectId: string,
  {
    company,
    checkCompany,
    savedProjectId,
  }: { company: string; checkCompany: boolean; savedProjectId?: string | null },
) {
  const project = await tx.project.findUnique({
    where: { id_project: projectId },
    select: { archived_at: true, client: { select: { company: true } } },
  });
  if (!project) throw new FieldErrorsThrown({ projectId: "gone" });
  if (project.archived_at && projectId !== savedProjectId) {
    throw new FieldErrorsThrown({ projectId: "archived" });
  }
  if (checkCompany && (!company || project.client?.company !== company)) {
    throw new FieldErrorsThrown({ projectId: "otherCompany" });
  }
}

/**
 * El nombre no repite, sin mayúsculas ni tildes, el de otro servicio no
 * cancelado de la misma empresa. Sin contacto, no se comprueba.
 */
async function checkDuplicateName(
  tx: Prisma.TransactionClient,
  name: string,
  company: string,
  excludeId?: string,
) {
  if (!company) return;
  const rows = await tx.services.findMany({
    where: {
      state: { not: "Cancelado" },
      client: { company },
      ...(excludeId ? { id_services: { not: excludeId } } : {}),
    },
    select: { name_services: true },
  });
  const text = normalizeText(name);
  if (rows.some(({ name_services }) => normalizeText(name_services) === text)) {
    throw new FieldErrorsThrown({ name: "duplicate" });
  }
}

/**
 * Inserta el servicio y su entrada `created` en una transacción. Con
 * `createAnother`, devuelve el servicio para seguir en el alta; si no,
 * redirige a su edición con `?created=1`.
 */
export async function createService(
  input: CreateServiceInput,
): Promise<ServiceActionResult> {
  const parsed = createServiceSchema.safeParse(input);
  if (!parsed.success) return invalid(getServiceFieldErrors(parsed.error));
  const { createAnother, ...values } = parsed.data;

  let service;
  try {
    service = await db.$transaction(async (tx) => {
      const company = await checkClient(tx, values.clientId);
      if (values.projectId) {
        await checkProject(tx, values.projectId, {
          company,
          checkCompany: true,
        });
      }
      await checkDuplicateName(tx, values.name, company);
      const row = await tx.services.create({
        data: toServiceData(values),
        select: SERVICE_SELECT,
      });
      await tx.service_activity.create({
        data: {
          id_services: row.id_services,
          action: "created",
          text: "Servicio creado",
          created_at: row.created_at,
        },
        select: { id_activity: true },
      });
      return toService(row);
    });
  } catch (error) {
    return handleWriteError("createService", error);
  }

  revalidatePath("/services", "layout");
  // Fuera del try: `redirect` lanza para navegar.
  if (!createAnother) redirect(`/services/${service.id}?created=1`);
  return { ok: true, service };
}
