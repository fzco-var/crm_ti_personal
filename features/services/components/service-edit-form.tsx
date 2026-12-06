"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { FieldError, FieldLabel } from "@/components/form-field";
import { CheckIcon } from "@/components/icons";
import { PillRadioGroup } from "@/components/pill-radio-group";
import { TONE_DOT_CLASSES } from "@/components/tone";
import { useToday } from "@/components/use-today";
import { READ_ONLY_TEXT } from "@/features/auth/constants";
import { can } from "@/features/auth/utils";
import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import type { PermissionKey } from "@/features/roles/types/role";
import { ServiceChargeFields } from "@/features/services/components/service-charge-fields";
import {
  deleteService,
  markChargePaid,
  unmarkChargePaid,
  updateCharge,
  updateService,
} from "@/features/services/actions";
import {
  ServiceCharges,
  type ChargeUpdateResult,
} from "@/features/services/components/service-charges";
import { ServiceDangerZone } from "@/features/services/components/service-danger-zone";
import { ServiceDataFields } from "@/features/services/components/service-data-fields";
import {
  getServiceServerCodes,
  translateServiceErrors,
  type ServiceServerResult,
} from "@/features/services/components/service-errors";
import { ServiceNotesField } from "@/features/services/components/service-notes-field";
import { ServiceRenewalFields } from "@/features/services/components/service-renewal-fields";
import { ServiceSidebar } from "@/features/services/components/service-sidebar";
import { ServiceStatusBadge } from "@/features/services/components/service-status-badge";
import { ServiceTypeFields } from "@/features/services/components/service-type-fields";
import {
  SERVICE_MAX_LENGTH,
  SERVICE_STATUSES,
  SERVICE_STATUS_TONES,
} from "@/features/services/constants";
import {
  hasServiceFieldErrors,
  toUpdateServiceInput,
  validateUpdateService,
} from "@/features/services/schemas";
import type {
  Service,
  ServiceActivity,
  ServiceCharge,
  ServiceFormErrors,
  ServiceFormValues,
  ServiceStatus,
} from "@/features/services/types/service";
import {
  formatCLP,
  formatMonth,
  getChangedFields,
  getServiceCompany,
  getSinceText,
  toMonthly,
  toServiceFormValues,
} from "@/features/services/utils";
import { formatDate } from "@/features/tickets/utils";

// En el resumen, el estado va tras los datos del servicio y antes del cobro.
const AFTER_STATUS = new Set([
  "period",
  "charge",
  "cost",
  "renewDate",
  "noticeDays",
  "autoRenew",
  "notes",
]);

const STATUS_OPTIONS = SERVICE_STATUSES.map((status) => ({
  value: status,
  dotClassName: TONE_DOT_CLASSES[SERVICE_STATUS_TONES[status]],
}));

// Botones rápidos de la plantilla según el estado elegido.
const QUICK_ACTIONS: Record<
  ServiceStatus,
  { label: string; status: ServiceStatus }[]
> = {
  Activo: [
    { label: "Pausar", status: "En pausa" },
    { label: "Cancelar servicio", status: "Cancelado" },
  ],
  "En pausa": [
    { label: "Reactivar", status: "Activo" },
    { label: "Cancelar servicio", status: "Cancelado" },
  ],
  Cancelado: [{ label: "Reactivar", status: "Activo" }],
};

/**
 * Los cambios sin guardar, con los campos de `getChangedFields` y el estado.
 * El último día y el motivo de la baja no cuentan por sí solos: van con el
 * paso a "Cancelado".
 */
function getChanges(
  clients: Client[],
  values: ServiceFormValues,
  original: ServiceFormValues,
) {
  const labels = getChangedFields(clients, original, values).map(
    ({ field, label }) => ({ after: AFTER_STATUS.has(field), label }),
  );
  if (values.status !== original.status) {
    const index = labels.findIndex(({ after }) => after);
    labels.splice(index === -1 ? labels.length : index, 0, {
      after: false,
      label: `estado (${original.status} → ${values.status})`,
    });
  }
  return labels.map(({ label }) => label);
}

/** Aviso al guardar: cancelación, nuevo cobro o la cantidad de cambios. */
function getSaveNotice(
  values: ServiceFormValues,
  original: ServiceFormValues,
  changeCount: number,
) {
  if (values.status === "Cancelado" && original.status !== "Cancelado") {
    return `Servicio cancelado. No olvides darlo de baja en ${original.provider}.`;
  }
  if (values.charge !== original.charge) {
    const from = values.renewDate
      ? `el ${formatDate(values.renewDate)}`
      : "el próximo periodo";
    return `Nuevo cobro de ${formatCLP(values.charge)} guardado; se aplica desde ${from}.`;
  }
  return `Cambios guardados (${changeCount}).`;
}

/**
 * `bfcacheId` reinicia la edición al entrar por un enlace, no con atrás.
 * Las fechas dependen del día del navegador: sin él, no hay formulario.
 */
interface EditFormProps {
  service: Service;
  activity: ServiceActivity[];
  services: Service[];
  projects: Project[];
  clients: Client[];
  /** Viene del alta (`?created=1`): muestra "Servicio «…» creado.". */
  created?: boolean;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

export function ServiceEditForm(props: EditFormProps) {
  const { bfcacheId } = useRouter();
  const today = useToday();

  if (!today) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando servicio…
        </p>
      </div>
    );
  }
  return <EditForm key={bfcacheId} today={today} {...props} />;
}

function EditForm({
  service: initialService,
  activity,
  services: initialServices,
  projects,
  clients,
  created = false,
  permissions,
  today,
}: EditFormProps & { today: string }) {
  const canEdit = can(permissions, "servicios.editar");
  // Lo guardado: pasa a ser el servicio devuelto por cada guardado.
  const [service, setService] = useState(initialService);
  const [services, setServices] = useState(initialServices);
  const [original, setOriginal] = useState(() =>
    toServiceFormValues(initialService),
  );
  const [values, setValues] = useState(original);
  const [tried, setTried] = useState(false);
  // El aviso del alta se cierra al cambiar cualquier campo.
  const [notice, setNotice] = useState(() =>
    created ? `Servicio «${service.name}» creado.` : "",
  );
  const [createdNotice, setCreatedNotice] = useState(created);
  // Los cobros no forman parte del formulario: "Marcar pagado" actúa al instante.
  const [charges, setCharges] = useState(service.charges);
  // Los `id` de los cobros marcados como pagados en esta visita.
  const [paidToday, setPaidToday] = useState<string[]>([]);
  const [entries, setEntries] = useState(activity);
  const [deleted, setDeleted] = useState(false);
  const [serverResult, setServerResult] = useState<ServiceServerResult | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  // Los cobros guardan aparte del formulario.
  const [chargeError, setChargeError] = useState("");
  const [chargePending, startCharge] = useTransition();
  const [deleteError, setDeleteError] = useState("");
  const [deletePending, startDelete] = useTransition();
  const busy = pending || deletePending || deleted;
  // Los campos no se editan tras eliminar ni sin `servicios.editar`.
  const locked = deleted || !canEdit;

  const changes = getChanges(clients, values, original);
  const company = getServiceCompany(clients, service);
  const codes = validateUpdateService(service.id, values);
  const errors = translateServiceErrors(
    { ...getServiceServerCodes(serverResult, values), ...codes },
    { mode: "edit", tried, company },
  );
  const isValid = !hasServiceFieldErrors(codes);

  function change(patch: Partial<ServiceFormValues>) {
    setValues((current) => ({ ...current, ...patch }));
    if (createdNotice) {
      setCreatedNotice(false);
      setNotice("");
    }
  }

  /** Al cancelar, el último día propuesto es la renovación. */
  function changeStatus(status: ServiceStatus) {
    change(
      status === "Cancelado" && !values.endDate
        ? { status, endDate: values.renewDate }
        : { status },
    );
  }

  /**
   * Valida en el navegador y, si pasa, guarda. El servicio devuelto pasa a
   * ser lo guardado y las entradas nuevas aparecen arriba en "Historial". Si
   * falla, lo escrito se conserva.
   */
  function save() {
    if (pending) return;
    if (!isValid) {
      setTried(true);
      return;
    }
    const submitted = values;
    const text = getSaveNotice(submitted, original, changes.length);
    setServerResult(null);
    startTransition(async () => {
      const result = await updateService(
        toUpdateServiceInput(service.id, submitted),
      );
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: result.fieldErrors ?? {},
          formError: result.formError ?? "",
        });
        return;
      }
      const saved = result.service;
      if (!saved) return;
      const savedValues = toServiceFormValues(saved);
      setService(saved);
      setServices((current) =>
        current.map((other) => (other.id === saved.id ? saved : other)),
      );
      setCharges(saved.charges);
      setOriginal(savedValues);
      setValues(savedValues);
      setEntries((current) => [...(result.entries ?? []), ...current]);
      setTried(false);
      setCreatedNotice(false);
      setNotice(text);
    });
  }

  function discard() {
    setValues(original);
    setTried(false);
    setServerResult(null);
  }

  /**
   * Cambia el cobro devuelto y suma sus entradas arriba en "Historial". No
   * toca el formulario.
   */
  function applyCharge(saved: ServiceCharge, newEntries: ServiceActivity[]) {
    setCharges((current) =>
      current.map((other) => (other.id === saved.id ? saved : other)),
    );
    setService((current) => ({
      ...current,
      charges: current.charges.map((other) =>
        other.id === saved.id ? saved : other,
      ),
    }));
    setEntries((current) => [...newEntries, ...current]);
    setCreatedNotice(false);
  }

  function markPaid(charge: ServiceCharge) {
    if (chargePending) return;
    setChargeError("");
    startCharge(async () => {
      const result = await markChargePaid({ id: charge.id, today });
      if (!result.ok || !result.charge) {
        setChargeError(result.ok ? "" : (result.formError ?? ""));
        return;
      }
      const wrote = Boolean(result.entries?.length);
      applyCharge(result.charge, result.entries ?? []);
      if (wrote) setPaidToday((current) => [...current, charge.id]);
      setNotice(`Cobro de ${formatMonth(charge.period)} marcado como pagado.`);
    });
  }

  function unmarkPaid(charge: ServiceCharge) {
    if (chargePending) return;
    setChargeError("");
    startCharge(async () => {
      const result = await unmarkChargePaid(charge.id);
      if (!result.ok || !result.charge) {
        setChargeError(result.ok ? "" : (result.formError ?? ""));
        return;
      }
      applyCharge(result.charge, result.entries ?? []);
      setPaidToday((current) => current.filter((id) => id !== charge.id));
      setNotice(`Cobro de ${formatMonth(charge.period)} vuelto a pendiente.`);
    });
  }

  /**
   * Guarda monto y costo de un cobro. Devuelve los errores de campo a la fila;
   * `formError` se muestra arriba y la fila sigue abierta.
   */
  async function editCharge(
    charge: ServiceCharge,
    amount: number,
    chargeCost: number,
  ): Promise<ChargeUpdateResult> {
    setChargeError("");
    const result = await updateCharge({ id: charge.id, amount, chargeCost });
    if (!result.ok) {
      setChargeError(result.formError ?? "");
      return { ok: false, fieldErrors: result.fieldErrors };
    }
    if (result.charge) applyCharge(result.charge, result.entries ?? []);
    setNotice(`Cobro de ${formatMonth(charge.period)} actualizado.`);
    return { ok: true };
  }

  /**
   * Elimina el servicio. Al responder `ok`, bloquea la pantalla y enlaza al
   * listado; si falla, muestra el error y la pantalla sigue igual.
   */
  function removeService() {
    if (deletePending) return;
    setDeleteError("");
    startDelete(async () => {
      const result = await deleteService(service.id);
      if (!result.ok) {
        setDeleteError(result.formError ?? "");
        return;
      }
      setDeleted(true);
      setCreatedNotice(false);
      setNotice(`Servicio «${original.name}» eliminado.`);
    });
  }

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-col gap-4">
        <Breadcrumb
          items={[
            { label: "Operación" },
            { label: "Servicios", href: "/services" },
            { label: original.name },
          ]}
        />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
                Editar servicio
              </h1>
              <ServiceStatusBadge status={original.status} />
            </div>
            <span className="text-sm text-ink-muted">
              {original.name} · {original.provider} ·{" "}
              {company && can(permissions, "clientes.ver") ? (
                <Link
                  href={`/clients/${service.clientId}`}
                  className="font-semibold"
                >
                  {company}
                </Link>
              ) : (
                <span className="font-semibold">
                  {company || "Sin contacto"}
                </span>
              )}{" "}
              · {getSinceText(service.createdAt)}
            </span>
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              {QUICK_ACTIONS[values.status].map(({ label, status }) => (
                <button
                  key={label}
                  type="button"
                  className="crm-btn crm-btn-secondary px-3.5"
                  disabled={busy}
                  onClick={() => changeStatus(status)}
                >
                  <span
                    className={`size-2 rounded-full ${TONE_DOT_CLASSES[SERVICE_STATUS_TONES[status]]}`}
                  />
                  {label}
                </button>
              ))}
              <button
                type="submit"
                className="crm-btn crm-btn-primary"
                disabled={changes.length === 0 || busy}
              >
                <CheckIcon />
                {pending ? "Guardando…" : "Guardar cambios"}
              </button>
            </div>
          )}
        </div>
      </div>

      {!canEdit && <Alert variant="neutral">{READ_ONLY_TEXT}</Alert>}

      {canEdit && changes.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-control border border-line-strong bg-surface px-4 py-3 text-sm"
        >
          <span className="size-2 rounded-full bg-accent" />
          <span className="min-w-0 flex-[1_1_220px]">
            <strong>
              {changes.length === 1 ? "1 cambio" : `${changes.length} cambios`}
            </strong>{" "}
            sin guardar: {changes.join(", ")}
          </span>
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            disabled={busy}
            onClick={discard}
          >
            Descartar
          </button>
        </div>
      )}

      {notice && (
        <Alert
          variant="success"
          action={
            deleted && (
              <Link
                href="/services"
                className="crm-hit font-bold text-tone-green-fg underline"
              >
                Ver listado
              </Link>
            )
          }
          onClose={deleted ? undefined : () => setNotice("")}
        >
          {notice}
        </Alert>
      )}

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {deleteError && !deletePending && (
        <Alert variant="danger" onClose={() => setDeleteError("")}>
          {deleteError}
        </Alert>
      )}

      {chargeError && !chargePending && (
        <Alert variant="danger" onClose={() => setChargeError("")}>
          {chargeError}
        </Alert>
      )}

      {tried && !isValid && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <fieldset
            role="presentation"
            disabled={locked}
            className="flex min-w-0 flex-col gap-6"
          >
            <StatusSection
              values={values}
              errors={errors}
              original={original}
              disabled={locked}
              onStatusChange={changeStatus}
              onChange={change}
            />
            <ServiceTypeFields
              values={values}
              original={original}
              disabled={locked}
              onChange={change}
            />
            <ServiceDataFields
              values={values}
              clients={clients}
              projects={projects}
              errors={errors}
              original={original}
              disabled={locked}
              onChange={change}
            />
            <ServiceChargeFields
              values={values}
              clients={clients}
              errors={errors}
              original={original}
              disabled={locked}
              onChange={change}
            />
            <ServiceRenewalFields
              values={values}
              errors={errors}
              today={today}
              original={original}
              disabled={locked}
              onChange={change}
            />
            <ServiceNotesField
              notes={values.notes}
              error={errors.notes}
              original={original.notes}
              disabled={locked}
              onChange={(notes) => change({ notes })}
            />
          </fieldset>
          <ServiceCharges
            charges={charges}
            paidToday={paidToday}
            disabled={deleted || deletePending || chargePending}
            readOnly={!canEdit}
            onMarkPaid={markPaid}
            onUnmarkPaid={unmarkPaid}
            onUpdateCharge={editCharge}
          />
          {can(permissions, "servicios.eliminar") && (
            <ServiceDangerZone
              disabled={deleted || pending}
              pending={deletePending}
              onDelete={removeService}
            />
          )}
        </div>
        <ServiceSidebar
          service={service}
          services={services}
          clients={clients}
          values={values}
          original={original}
          charges={charges}
          entries={entries}
        />
      </div>
    </form>
  );
}

/** Estado, caja de baja al cancelar y aviso al pausar. */
function StatusSection({
  values,
  errors,
  original,
  disabled,
  onStatusChange,
  onChange,
}: {
  values: ServiceFormValues;
  errors: ServiceFormErrors;
  original: ServiceFormValues;
  disabled: boolean;
  onStatusChange: (status: ServiceStatus) => void;
  onChange: (changes: Partial<ServiceFormValues>) => void;
}) {
  const id = useId();
  const changed = values.status !== original.status;
  const cancelling =
    values.status === "Cancelado" && original.status !== "Cancelado";
  const pausing =
    values.status === "En pausa" && original.status !== "En pausa";

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card gap-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 id={`${id}-heading`} className="crm-heading">
          Estado
        </h2>
        {changed && (
          <span className="text-xs font-bold text-accent">
            · {original.status} → {values.status}
          </span>
        )}
      </div>

      <PillRadioGroup
        label="Estado del servicio"
        hideLabel
        options={STATUS_OPTIONS}
        value={values.status}
        disabled={disabled}
        onChange={onStatusChange}
      />

      {original.status === "Cancelado" && original.endDate && (
        <span className="text-compact text-ink-muted">
          Último día: {formatDate(original.endDate)}
          {original.cancelReason && ` · Motivo: ${original.cancelReason}`}
        </span>
      )}

      {cancelling && (
        <div className="flex flex-col gap-3 rounded-xl border border-tone-amber-line bg-tone-amber-bg p-4">
          <span className="text-sm leading-[1.45] text-tone-amber-fg">
            <strong>Recuerda darlo de baja en {original.provider}</strong> para
            no seguir pagando{" "}
            {formatCLP(toMonthly(original.cost, original.period))} al mes.
            Dejarás de cobrar{" "}
            {formatCLP(toMonthly(original.charge, original.period))} al mes.
          </span>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3">
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor={`${id}-end`}
                className="text-compact font-semibold"
              >
                Último día del servicio
              </FieldLabel>
              <input
                id={`${id}-end`}
                type="date"
                className="crm-field h-[42px] px-3 font-mono text-compact"
                value={values.endDate}
                disabled={disabled}
                aria-invalid={errors.endDate ? true : undefined}
                aria-describedby={
                  errors.endDate ? `${id}-end-error` : undefined
                }
                onChange={(event) => onChange({ endDate: event.target.value })}
              />
              <FieldError id={`${id}-end-error`}>{errors.endDate}</FieldError>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor={`${id}-reason`}
                className="text-compact font-semibold"
              >
                Motivo{" "}
                <span className="font-medium text-ink-muted">(opcional)</span>
              </FieldLabel>
              <input
                id={`${id}-reason`}
                type="text"
                autoComplete="off"
                className="crm-field h-[42px] px-3 text-compact"
                placeholder="Ej. El cliente migró a su propio servidor"
                maxLength={SERVICE_MAX_LENGTH.cancelReason}
                value={values.cancelReason}
                disabled={disabled}
                aria-invalid={errors.cancelReason ? true : undefined}
                aria-describedby={
                  errors.cancelReason ? `${id}-reason-error` : undefined
                }
                onChange={(event) =>
                  onChange({ cancelReason: event.target.value })
                }
              />
              <FieldError id={`${id}-reason-error`}>
                {errors.cancelReason}
              </FieldError>
            </div>
          </div>
        </div>
      )}

      {pausing && (
        <span className="text-compact leading-[1.45] text-tone-amber-fg">
          En pausa no se cuenta en tu ingreso mensual ni te recordará la
          renovación. El costo del proveedor puede seguir corriendo.
        </span>
      )}
    </section>
  );
}
