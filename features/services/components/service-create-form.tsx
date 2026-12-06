"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import type { PermissionKey } from "@/features/roles/types/role";
import { ServiceChargeFields } from "@/features/services/components/service-charge-fields";
import { createService } from "@/features/services/actions";
import { ServiceDataFields } from "@/features/services/components/service-data-fields";
import {
  getServiceServerCodes,
  translateServiceErrors,
  type ServiceServerResult,
} from "@/features/services/components/service-errors";
import { ServiceNotesField } from "@/features/services/components/service-notes-field";
import { ServicePreview } from "@/features/services/components/service-preview";
import { ServiceRenewalFields } from "@/features/services/components/service-renewal-fields";
import { ServiceTypeFields } from "@/features/services/components/service-type-fields";
import {
  hasServiceFieldErrors,
  toServiceInput,
  validateCreateService,
  type ServiceFieldErrors,
} from "@/features/services/schemas";
import type {
  Service,
  ServiceFormValues,
} from "@/features/services/types/service";
import {
  findDuplicateService,
  formatCLP,
  getMonthlyRevenue,
  getNewServiceValues,
  getServiceCompany,
  isPastRenewal,
} from "@/features/services/utils";

interface CreateFormProps {
  services: Service[];
  projects: Project[];
  clients: Client[];
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

/**
 * `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. La
 * renovación por defecto depende de hoy, que solo se conoce en el navegador.
 */
export function ServiceCreateForm(props: CreateFormProps) {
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
  return <CreateForm key={bfcacheId} today={today} {...props} />;
}

/**
 * Los códigos de `createServiceSchema`, la renovación pasada y el nombre
 * repetido en la empresa, con la lista de servicios.
 */
function getCodes(
  values: ServiceFormValues,
  today: string,
  services: Service[],
  clients: Client[],
): ServiceFieldErrors {
  const codes = validateCreateService(values);
  if (!codes.renewDate && isPastRenewal(values.renewDate, today)) {
    codes.renewDate = "past";
  }
  if (
    !codes.name &&
    findDuplicateService(clients, services, values.name, values.clientId)
  ) {
    codes.name = "duplicate";
  }
  return codes;
}

function CreateForm({
  today,
  services: initialServices,
  projects,
  clients,
}: CreateFormProps & { today: string }) {
  const [values, setValues] = useState<ServiceFormValues>(() =>
    getNewServiceValues(today),
  );
  // Suma los guardados con "Guardar y agregar otro": cuentan en la vista
  // previa y en el nombre repetido.
  const [services, setServices] = useState(initialServices);
  const [tried, setTried] = useState(false);
  const [savedText, setSavedText] = useState("");
  const [serverResult, setServerResult] = useState<ServiceServerResult | null>(
    null,
  );
  // El botón pulsado: solo ese dice "Guardando…".
  const [pendingMode, setPendingMode] = useState<"open" | "another" | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  const company = getServiceCompany(clients, values);
  const codes = getCodes(values, today, services, clients);
  const errors = translateServiceErrors(
    { ...getServiceServerCodes(serverResult, values), ...codes },
    { mode: "create", tried, company },
  );
  const isValid = !hasServiceFieldErrors(codes);

  function change(changes: Partial<ServiceFormValues>) {
    setValues((current) => ({ ...current, ...changes }));
    setSavedText("");
  }

  /**
   * Valida en el navegador y, si pasa, guarda. "Guardar servicio" redirige a
   * la edición con `?created=1`; "Guardar y agregar otro" se queda con el
   * aviso, el cliente y el proyecto. Si falla, los valores se quedan.
   */
  function save(createAnother: boolean) {
    if (pending) return;
    if (!isValid) {
      setTried(true);
      setSavedText("");
      return;
    }
    const submitted = values;
    setTried(false);
    setSavedText("");
    setServerResult(null);
    setPendingMode(createAnother ? "another" : "open");
    startTransition(async () => {
      const result = await createService({
        ...toServiceInput(submitted),
        createAnother,
      });
      setPendingMode(null);
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: result.fieldErrors ?? {},
          formError: result.formError ?? "",
        });
        return;
      }
      const service = result.service;
      if (!service) return;
      setServices((current) => [...current, service]);
      setValues(getNewServiceValues(today, submitted));
      setSavedText(
        `«${service.name}» guardado para ${getServiceCompany(clients, service)} · ${formatCLP(service.charge)} / ${service.period}. Agrega el siguiente del mismo cliente.`,
      );
    });
  }

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[
              { label: "Operación" },
              { label: "Servicios", href: "/services" },
              { label: "Nuevo servicio" },
            ]}
          />
          <h1 className="crm-title">Nuevo servicio</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/services" className="crm-btn crm-btn-secondary">
            Cancelar
          </Link>
          <button
            type="button"
            className="crm-btn crm-btn-secondary px-4"
            disabled={pending}
            onClick={() => save(true)}
          >
            {pendingMode === "another"
              ? "Guardando…"
              : "Guardar y agregar otro"}
          </button>
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={pending}
          >
            <CheckIcon />
            {pendingMode === "open" ? "Guardando…" : "Guardar servicio"}
          </button>
        </div>
      </div>

      {savedText && (
        <Alert
          variant="success"
          action={
            <Link
              href="/services"
              className="crm-hit font-bold text-tone-green-fg underline"
            >
              Ver listado
            </Link>
          }
        >
          {savedText}
        </Alert>
      )}

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {tried && !isValid && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <ServiceTypeFields values={values} onChange={change} />
          <ServiceDataFields
            values={values}
            clients={clients}
            projects={projects}
            errors={errors}
            onChange={change}
          />
          <ServiceChargeFields
            values={values}
            clients={clients}
            errors={errors}
            onChange={change}
          />
          <ServiceRenewalFields
            values={values}
            errors={errors}
            today={today}
            onChange={change}
          />
          <ServiceNotesField
            notes={values.notes}
            error={errors.notes}
            onChange={(notes) => change({ notes })}
          />
        </div>
        <ServicePreview
          values={values}
          clients={clients}
          baseRevenue={getMonthlyRevenue(services)}
        />
      </div>
    </form>
  );
}
