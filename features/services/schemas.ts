import { z } from "zod";
import {
  OWN_PROVIDER,
  SERVICE_CREATE_STATUSES,
  SERVICE_MAX_AMOUNT,
  SERVICE_MAX_LENGTH,
  SERVICE_NOTICE_DAYS,
  SERVICE_PERIODS,
  SERVICE_STATUSES,
  SERVICE_TYPES,
} from "@/features/services/constants";
import type {
  ServiceErrorField,
  ServiceFormValues,
  ServicePeriod,
  ServiceStatus,
  ServiceType,
} from "@/features/services/types/service";

// Esquemas compartidos por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error, que los formularios traducen a texto.

export type ServiceFieldError =
  | "empty"
  | "tooLong"
  | "tooHigh"
  | "invalid"
  // Fuera del esquema: renovación pasada (solo el navegador); contacto o
  // proyecto eliminado, archivado o de otra empresa, y nombre repetido en la
  // empresa (el navegador con la lista y el servidor con la base).
  | "past"
  | "gone"
  | "archived"
  | "otherCompany"
  | "duplicate";

const TYPE_VALUES = SERVICE_TYPES.map(({ value }) => value) as [
  ServiceType,
  ...ServiceType[],
];

const PERIOD_VALUES = SERVICE_PERIODS.map(({ value }) => value) as [
  ServicePeriod,
  ...ServicePeriod[],
];

const [FIRST_NOTICE, ...OTHER_NOTICES] = SERVICE_NOTICE_DAYS;

function requiredText(maxLength: number) {
  return z.string("invalid").trim().min(1, "empty").max(maxLength, "tooLong");
}

function optionalText(maxLength: number) {
  return z.string("invalid").trim().max(maxLength, "tooLong");
}

/** Monto entero en CLP; `min` 1 para cobros, 0 para costos. */
function amount(min: 0 | 1) {
  return z
    .number("invalid")
    .int("invalid")
    .min(min, min === 0 ? "invalid" : "empty")
    .max(SERVICE_MAX_AMOUNT, "tooHigh");
}

/** Fecha "AAAA-MM-DD" obligatoria: "" es un campo vacío. */
function requiredDate() {
  return z.string("invalid").min(1, "empty").pipe(z.iso.date("invalid"));
}

/** UUID obligatorio: "" es un campo sin elegir. */
function requiredId() {
  return z.string("invalid").min(1, "empty").pipe(z.uuid("invalid"));
}

/** "" o un UUID. */
function optionalId() {
  return z.union([z.literal(""), z.uuid("invalid")], "invalid");
}

function getServiceFieldsShape({
  statuses,
  requireClient,
}: {
  statuses: ServiceStatus[];
  requireClient: boolean;
}) {
  return {
    name: requiredText(SERVICE_MAX_LENGTH.name),
    type: z.enum(TYPE_VALUES, "invalid"),
    provider: requiredText(SERVICE_MAX_LENGTH.provider),
    // En la edición, "" es un servicio sin contacto: la acción solo lo acepta
    // si el guardado ya no tenía contacto.
    clientId: requireClient ? requiredId() : optionalId(),
    projectId: optionalId(),
    period: z.enum(PERIOD_VALUES, "invalid"),
    charge: amount(1),
    cost: amount(0),
    renewDate: requiredDate(),
    noticeDays: z.union(
      [
        z.literal(FIRST_NOTICE),
        ...OTHER_NOTICES.map((days) => z.literal(days)),
      ],
      "invalid",
    ),
    autoRenew: z.boolean("invalid"),
    status: z.enum(statuses as [ServiceStatus, ...ServiceStatus[]], "invalid"),
    notes: optionalText(SERVICE_MAX_LENGTH.notes),
  };
}

const serviceFieldsShape = getServiceFieldsShape({
  statuses: SERVICE_STATUSES,
  requireClient: false,
});

export const serviceIdSchema = z.uuid("invalid");
export const chargeIdSchema = z.uuid("invalid");

export const serviceFieldsSchema = z.strictObject(serviceFieldsShape);

const createServiceFieldsSchema = z.strictObject(
  getServiceFieldsShape({
    statuses: SERVICE_CREATE_STATUSES,
    requireClient: true,
  }),
);

export const createServiceSchema = createServiceFieldsSchema.extend({
  createAnother: z.boolean("invalid"),
});

/**
 * "Cancelado" exige el último día. `when` la ejecuta aunque fallen otros
 * campos, para mostrar todos los errores a la vez, salvo con un error en la
 * raíz (claves desconocidas o un valor que no es objeto).
 */
export const updateServiceSchema = z
  .strictObject({
    id: serviceIdSchema,
    ...serviceFieldsShape,
    endDate: z.union([z.literal(""), z.iso.date("invalid")], "invalid"),
    cancelReason: optionalText(SERVICE_MAX_LENGTH.cancelReason),
  })
  .superRefine(
    ({ status, endDate }, ctx) => {
      if (status === "Cancelado" && !endDate) {
        ctx.addIssue({ code: "custom", message: "empty", path: ["endDate"] });
      }
    },
    {
      when: ({ issues }) =>
        issues.every(({ path }) => path !== undefined && path.length > 0),
    },
  );

export const serviceRenewalSchema = z.strictObject({
  id: serviceIdSchema,
  renewDate: requiredDate(),
});

export const chargePaidSchema = z.strictObject({
  id: chargeIdSchema,
  today: requiredDate(),
});

export const chargeAmountsSchema = z.strictObject({
  id: chargeIdSchema,
  amount: amount(1),
  chargeCost: amount(0),
});

export type ServiceFields = z.output<typeof serviceFieldsSchema>;
export type CreateServiceInput = z.input<typeof createServiceSchema>;
export type UpdateServiceInput = z.input<typeof updateServiceSchema>;
export type ServiceRenewalInput = z.input<typeof serviceRenewalSchema>;
export type ChargePaidInput = z.input<typeof chargePaidSchema>;
export type ChargeAmountsInput = z.input<typeof chargeAmountsSchema>;

export type ServiceFieldErrors = Partial<
  Record<ServiceErrorField, ServiceFieldError>
>;

/** El código del primer error de cada campo. */
export function getServiceFieldErrors(error: z.ZodError): ServiceFieldErrors {
  const errors: ServiceFieldErrors = {};
  for (const { path, message } of error.issues) {
    const [field] = path;
    if (typeof field === "string" && path.length === 1) {
      errors[field as ServiceErrorField] ??= message as ServiceFieldError;
    }
  }
  return errors;
}

export function hasServiceFieldErrors(errors: ServiceFieldErrors) {
  return Object.keys(errors).length > 0;
}

/**
 * Los valores del formulario como entrada de los esquemas, sin la baja. En
 * Mantención el proveedor es siempre "Tú".
 */
export function toServiceInput(values: ServiceFormValues) {
  return {
    name: values.name,
    type: values.type,
    provider: values.type === "Mantención" ? OWN_PROVIDER : values.provider,
    clientId: values.clientId,
    projectId: values.projectId,
    period: values.period,
    charge: values.charge,
    cost: values.cost,
    renewDate: values.renewDate,
    noticeDays: values.noticeDays,
    autoRenew: values.autoRenew,
    status: values.status,
    notes: values.notes,
  };
}

/** La entrada de `updateServiceSchema`: la baja solo con "Cancelado". */
export function toUpdateServiceInput(id: string, values: ServiceFormValues) {
  const cancelled = values.status === "Cancelado";
  return {
    id,
    ...toServiceInput(values),
    endDate: cancelled ? values.endDate : "",
    cancelReason: cancelled ? values.cancelReason : "",
  };
}

/** Errores del alta según `createServiceSchema`, sin la renovación pasada. */
export function validateCreateService(
  values: ServiceFormValues,
): ServiceFieldErrors {
  const result = createServiceFieldsSchema.safeParse(toServiceInput(values));
  return result.success ? {} : getServiceFieldErrors(result.error);
}

/** Errores de la edición según `updateServiceSchema`. */
export function validateUpdateService(
  id: string,
  values: ServiceFormValues,
): ServiceFieldErrors {
  const result = updateServiceSchema.safeParse(
    toUpdateServiceInput(id, values),
  );
  return result.success ? {} : getServiceFieldErrors(result.error);
}

/** Errores de la fila editable de un cobro según `chargeAmountsSchema`. */
export function validateChargeAmounts(
  id: string,
  amount: number,
  chargeCost: number,
): ServiceFieldErrors {
  const result = chargeAmountsSchema.safeParse({ id, amount, chargeCost });
  return result.success ? {} : getServiceFieldErrors(result.error);
}
