"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { FORBIDDEN_ERROR } from "@/features/auth/constants";
import { hasPermission } from "@/features/auth/permissions";
import { requireActionSession } from "@/features/auth/session";
import { formatProjectCode } from "@/features/projects/utils";
import { OWN_PROVIDER } from "@/features/services/constants";
import {
  SERVICE_ACTIVITY_SELECT,
  SERVICE_CHARGE_SELECT,
  SERVICE_SELECT,
  toService,
  toServiceActivity,
  toServiceCharge,
} from "@/features/services/queries";
import {
  createServiceSchema,
  getServiceFieldErrors,
  hasServiceFieldErrors,
  chargeAmountsSchema,
  chargeIdSchema,
  chargePaidSchema,
  serviceIdSchema,
  serviceRenewalSchema,
  updateServiceSchema,
  type ChargeAmountsInput,
  type ChargePaidInput,
  type CreateServiceInput,
  type ServiceRenewalInput,
  type ServiceFieldErrors,
  type ServiceFields,
  type UpdateServiceInput,
} from "@/features/services/schemas";
import type {
  ServiceActionResult,
  ServiceActivityAction,
} from "@/features/services/types/service";
import {
  formatCLP,
  formatMonth,
  getChangedFields,
  getNextRenewal,
  getUpdateEntries,
  toServiceFormValues,
} from "@/features/services/utils";
import { formatDate } from "@/features/tickets/utils";
import { db } from "@/lib/db";
import { normalizeText } from "@/lib/text";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";
const SERVICE_GONE = "Este servicio ya no existe.";
const CHARGE_GONE = "Este cobro ya no existe.";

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

/** Lanzado dentro de una transacción con un error sin campo, ya en texto. */
class FormErrorThrown extends Error {
  constructor(readonly formError: string) {
    super("FormErrorThrown");
  }
}

/**
 * Los errores de campo, el registro desaparecido (también `P2025`, si se
 * borró durante la transacción) o el genérico, que se registra.
 */
function handleWriteError(
  action: string,
  error: unknown,
  goneError = SERVICE_GONE,
): ServiceActionResult {
  if (error instanceof FieldErrorsThrown) {
    return { ok: false, fieldErrors: error.fieldErrors };
  }
  if (error instanceof FormErrorThrown) {
    return { ok: false, formError: error.formError };
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2025"
  ) {
    return { ok: false, formError: goneError };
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
  await requireActionSession();
  if (!(await hasPermission("servicios.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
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

/**
 * Escribe las entradas de un guardado con `created_at` decreciente de a un
 * milisegundo, para que se muestren en su orden. Las devuelve en ese orden.
 */
async function createEntries(
  tx: Prisma.TransactionClient,
  serviceId: string,
  entries: { action: ServiceActivityAction; text: string }[],
) {
  const now = Date.now();
  const rows = [];
  for (const [index, entry] of entries.entries()) {
    rows.push(
      await tx.service_activity.create({
        data: {
          id_services: serviceId,
          action: entry.action,
          text: entry.text,
          created_at: new Date(now - index),
        },
        select: SERVICE_ACTIVITY_SELECT,
      }),
    );
  }
  return rows.map(toServiceActivity);
}

/**
 * Compara con lo guardado y, si algo cambió, actualiza el servicio y escribe
 * sus entradas en una transacción. Si nada cambió, devuelve el servicio sin
 * escribir.
 */
export async function updateService(
  input: UpdateServiceInput,
): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = updateServiceSchema.safeParse(input);
  if (!parsed.success) return invalid(getServiceFieldErrors(parsed.error));
  const { id, endDate, cancelReason, ...values } = parsed.data;
  const maintenance = values.type === "Mantención";
  const next = {
    ...values,
    provider: maintenance ? OWN_PROVIDER : values.provider,
    cost: maintenance ? 0 : values.cost,
    endDate,
    cancelReason,
  };

  let result: ServiceActionResult;
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.services.findUnique({
        where: { id_services: id },
        select: SERVICE_SELECT,
      });
      if (!row) throw new FormErrorThrown(SERVICE_GONE);
      const saved = toServiceFormValues(toService(row));
      // `toServiceFormValues` propone la renovación como último día.
      const savedEndDate = row.end_date ? saved.endDate : "";

      const clientChanged = next.clientId !== saved.clientId;
      let company = "";
      if (next.clientId) {
        company = await checkClient(tx, next.clientId, row.id_client);
      } else if (row.id_client) {
        throw new FieldErrorsThrown({ clientId: "empty" });
      }
      if (
        next.projectId &&
        (next.projectId !== saved.projectId || clientChanged)
      ) {
        await checkProject(tx, next.projectId, {
          company,
          checkCompany: true,
          savedProjectId: row.id_project,
        });
      }
      if (next.name !== saved.name.trim() || clientChanged) {
        await checkDuplicateName(tx, next.name, company, id);
      }

      // Un servicio que ya estaba cancelado conserva su último día y motivo.
      const keepCancel = saved.status === "Cancelado";
      const final = {
        ...next,
        endDate: keepCancel ? savedEndDate : next.endDate,
        cancelReason: keepCancel ? saved.cancelReason : next.cancelReason,
      };
      const statusChanged = final.status !== saved.status;
      const names = await tx.client.findMany({
        where: {
          id_client: {
            in: [saved.clientId, final.clientId].filter(Boolean),
          },
        },
        select: { id_client: true, first_name: true, last_name: true },
      });
      const clients = names.map((client) => ({
        id: client.id_client,
        firstName: client.first_name,
        lastName: client.last_name,
      }));
      if (
        !statusChanged &&
        getChangedFields(clients, saved, final).length === 0
      ) {
        return { ok: true, service: toService(row), entries: [] };
      }

      const cancelled = final.status === "Cancelado";
      const updated = await tx.services.update({
        where: { id_services: id },
        data: {
          ...toServiceData(final),
          end_date: cancelled ? toDate(final.endDate) : null,
          cancel_reason: cancelled ? final.cancelReason || null : null,
        },
        select: SERVICE_SELECT,
      });
      const projectRows = await tx.project.findMany({
        where: {
          id_project: {
            in: [saved.projectId, final.projectId].filter(Boolean),
          },
        },
        select: { id_project: true, number_project: true, name_project: true },
      });
      const projects = projectRows.map((project) => ({
        id: project.id_project,
        code: formatProjectCode(project.number_project),
        name: project.name_project,
      }));
      const entries = await createEntries(
        tx,
        id,
        getUpdateEntries(
          clients,
          projects,
          { ...saved, endDate: savedEndDate },
          final,
        ),
      );
      return { ok: true, service: toService(updated), entries };
    });
  } catch (error) {
    return handleWriteError("updateService", error);
  }

  if (result.ok && result.entries?.length) {
    revalidatePath("/services", "layout");
  }
  return result;
}

/**
 * Mueve la renovación un periodo desde la fecha guardada y escribe
 * `renewed`. Devuelve el servicio, la fecha anterior (para "Deshacer") y la
 * entrada.
 */
export async function renewService(id: string): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = serviceIdSchema.safeParse(id);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };

  let result: ServiceActionResult;
  try {
    result = await db.$transaction(async (tx) => {
      const row = await tx.services.findUnique({
        where: { id_services: parsed.data },
        select: SERVICE_SELECT,
      });
      if (!row) throw new FormErrorThrown(SERVICE_GONE);
      const saved = toService(row);
      const renewDate = getNextRenewal(saved);
      const updated = await tx.services.update({
        where: { id_services: parsed.data },
        data: { date_renovation: toDate(renewDate) },
        select: SERVICE_SELECT,
      });
      const entries = await createEntries(tx, parsed.data, [
        {
          action: "renewed",
          text: `Renovación registrada: ${formatDate(renewDate)}`,
        },
      ]);
      return {
        ok: true,
        service: toService(updated),
        previousRenewDate: saved.renewDate,
        entries,
      };
    });
  } catch (error) {
    return handleWriteError("renewService", error);
  }

  revalidatePath("/services", "layout");
  return result;
}

/** Guarda esa renovación ("Deshacer") y escribe `renewal_undone`. */
export async function setServiceRenewal(
  input: ServiceRenewalInput,
): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = serviceRenewalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  const { id, renewDate } = parsed.data;

  let result: ServiceActionResult;
  try {
    result = await db.$transaction(async (tx) => {
      const updated = await tx.services.update({
        where: { id_services: id },
        data: { date_renovation: toDate(renewDate) },
        select: SERVICE_SELECT,
      });
      const entries = await createEntries(tx, id, [
        {
          action: "renewal_undone",
          text: `Renovación deshecha: vuelve al ${formatDate(renewDate)}`,
        },
      ]);
      return { ok: true, service: toService(updated), entries };
    });
  } catch (error) {
    // Un servicio que no existe da P2025: "Este servicio ya no existe.".
    return handleWriteError("setServiceRenewal", error);
  }

  revalidatePath("/services", "layout");
  return result;
}

/** El cobro con su servicio, o "Este cobro ya no existe.". */
async function findCharge(tx: Prisma.TransactionClient, id: string) {
  const row = await tx.service_charge.findUnique({
    where: { id_charge: id },
    select: { ...SERVICE_CHARGE_SELECT, id_services: true },
  });
  if (!row) throw new FormErrorThrown(CHARGE_GONE);
  return row;
}

/**
 * Guarda `paid_at = today` y escribe `charge_paid`. Si ya estaba pagado,
 * devuelve el cobro sin escribir.
 */
export async function markChargePaid(
  input: ChargePaidInput,
): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = chargePaidSchema.safeParse(input);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  const { id, today } = parsed.data;

  let result: ServiceActionResult;
  try {
    result = await db.$transaction(async (tx) => {
      const row = await findCharge(tx, id);
      if (row.paid_at) {
        return { ok: true, charge: toServiceCharge(row), entries: [] };
      }
      const updated = await tx.service_charge.update({
        where: { id_charge: id },
        data: { paid_at: toDate(today) },
        select: SERVICE_CHARGE_SELECT,
      });
      const charge = toServiceCharge(updated);
      const entries = await createEntries(tx, row.id_services, [
        {
          action: "charge_paid",
          text: `Cobro de ${formatMonth(charge.period)} marcado como pagado`,
        },
      ]);
      return { ok: true, charge, entries };
    });
  } catch (error) {
    return handleWriteError("markChargePaid", error, CHARGE_GONE);
  }

  if (result.ok && result.entries?.length) {
    revalidatePath("/services", "layout");
  }
  return result;
}

/**
 * Pone `paid_at = NULL` y escribe `charge_unpaid`. Si ya estaba pendiente,
 * devuelve el cobro sin escribir.
 */
export async function unmarkChargePaid(
  id: string,
): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = chargeIdSchema.safeParse(id);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };

  let result: ServiceActionResult;
  try {
    result = await db.$transaction(async (tx) => {
      const row = await findCharge(tx, parsed.data);
      if (!row.paid_at) {
        return { ok: true, charge: toServiceCharge(row), entries: [] };
      }
      const updated = await tx.service_charge.update({
        where: { id_charge: parsed.data },
        data: { paid_at: null },
        select: SERVICE_CHARGE_SELECT,
      });
      const charge = toServiceCharge(updated);
      const entries = await createEntries(tx, row.id_services, [
        {
          action: "charge_unpaid",
          text: `Cobro de ${formatMonth(charge.period)} vuelto a pendiente`,
        },
      ]);
      return { ok: true, charge, entries };
    });
  } catch (error) {
    return handleWriteError("unmarkChargePaid", error, CHARGE_GONE);
  }

  if (result.ok && result.entries?.length) {
    revalidatePath("/services", "layout");
  }
  return result;
}

/**
 * Guarda monto y costo del cobro y escribe `charge_edited`, que solo nombra
 * lo que cambió. Si nada cambió, devuelve el cobro sin escribir.
 */
export async function updateCharge(
  input: ChargeAmountsInput,
): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = chargeAmountsSchema.safeParse(input);
  if (!parsed.success) {
    const { amount, chargeCost, ...rest } = getServiceFieldErrors(parsed.error);
    // Un `id` inválido o una clave de más solo llegan manipulando la llamada.
    return hasServiceFieldErrors(rest) || (!amount && !chargeCost)
      ? { ok: false, formError: SAVE_ERROR }
      : {
          ok: false,
          fieldErrors: {
            ...(amount ? { amount } : {}),
            ...(chargeCost ? { chargeCost } : {}),
          },
        };
  }
  const { id, amount, chargeCost } = parsed.data;

  let result: ServiceActionResult;
  try {
    result = await db.$transaction(async (tx) => {
      const row = await findCharge(tx, id);
      if (row.amount === amount && row.cost === chargeCost) {
        return { ok: true, charge: toServiceCharge(row), entries: [] };
      }
      const updated = await tx.service_charge.update({
        where: { id_charge: id },
        data: { amount, cost: chargeCost },
        select: SERVICE_CHARGE_SELECT,
      });
      const charge = toServiceCharge(updated);
      const parts = [
        row.amount !== amount
          ? `${formatCLP(row.amount)} → ${formatCLP(amount)}`
          : "",
        row.cost !== chargeCost
          ? `costo ${formatCLP(row.cost)} → ${formatCLP(chargeCost)}`
          : "",
      ].filter(Boolean);
      const entries = await createEntries(tx, row.id_services, [
        {
          action: "charge_edited",
          text: `Cobro de ${formatMonth(charge.period)} corregido: ${parts.join(" · ")}`,
        },
      ]);
      return { ok: true, charge, entries };
    });
  } catch (error) {
    return handleWriteError("updateCharge", error, CHARGE_GONE);
  }

  if (result.ok && result.entries?.length) {
    revalidatePath("/services", "layout");
  }
  return result;
}

/**
 * Borra en una transacción el historial, los cobros y el servicio. No
 * revalida: Next volvería a pedir la página del servicio borrado, que
 * mostraría "no encontrado" en vez del aviso.
 */
export async function deleteService(id: string): Promise<ServiceActionResult> {
  await requireActionSession();
  if (!(await hasPermission("servicios.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const parsed = serviceIdSchema.safeParse(id);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };

  try {
    await db.$transaction(async (tx) => {
      const where = { id_services: parsed.data };
      const row = await tx.services.findUnique({
        where,
        select: { id_services: true },
      });
      if (!row) throw new FormErrorThrown(SERVICE_GONE);
      await tx.service_activity.deleteMany({ where });
      await tx.service_charge.deleteMany({ where });
      await tx.services.delete({ where, select: { id_services: true } });
    });
  } catch (error) {
    return handleWriteError("deleteService", error);
  }
  return { ok: true };
}
