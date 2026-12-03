"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import type { Client } from "@/features/clients/types/client";
import type { Project } from "@/features/projects/types/project";
import { ServiceChargeFields } from "@/features/services/components/service-charge-fields";
import { ServiceDataFields } from "@/features/services/components/service-data-fields";
import { translateServiceErrors } from "@/features/services/components/service-errors";
import { ServiceNotesField } from "@/features/services/components/service-notes-field";
import { ServicePreview } from "@/features/services/components/service-preview";
import { ServiceRenewalFields } from "@/features/services/components/service-renewal-fields";
import { ServiceTypeFields } from "@/features/services/components/service-type-fields";
import {
  hasServiceFieldErrors,
  validateCreateService,
  type ServiceFieldErrors,
} from "@/features/services/schemas";
import type {
  Service,
  ServiceFormValues,
} from "@/features/services/types/service";
import {
  formatCLP,
  getMonthlyContribution,
  getMonthlyRevenue,
  getNewServiceValues,
  getServiceCompany,
  isPastRenewal,
} from "@/features/services/utils";

/**
 * `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. La
 * renovación por defecto depende de hoy, que solo se conoce en el navegador.
 */
interface CreateFormProps {
  services: Service[];
  projects: Project[];
  clients: Client[];
}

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

/** Los códigos de `createServiceSchema` y la renovación pasada. */
function getCodes(
  values: ServiceFormValues,
  today: string,
): ServiceFieldErrors {
  const codes = validateCreateService(values);
  if (!codes.renewDate && isPastRenewal(values.renewDate, today)) {
    codes.renewDate = "past";
  }
  return codes;
}

function CreateForm({
  today,
  services,
  projects,
  clients,
}: CreateFormProps & { today: string }) {
  const [values, setValues] = useState<ServiceFormValues>(() =>
    getNewServiceValues(today),
  );
  const [tried, setTried] = useState(false);
  const [savedText, setSavedText] = useState("");
  // Lo que suman al mes los servicios guardados con "Guardar y agregar otro".
  const [addedRevenue, setAddedRevenue] = useState(0);

  const codes = getCodes(values, today);
  const errors = translateServiceErrors(codes, { mode: "create", tried });
  const isValid = !hasServiceFieldErrors(codes);

  function change(changes: Partial<ServiceFormValues>) {
    setValues((current) => ({ ...current, ...changes }));
    setSavedText("");
  }

  /** Sin persistencia: muestra el aviso y no añade el servicio al listado. */
  function save(addAnother: boolean) {
    if (!isValid) {
      setTried(true);
      setSavedText("");
      return;
    }
    const text = `«${values.name.trim()}» guardado para ${getServiceCompany(clients, values)} · ${formatCLP(values.charge)} / ${values.period}.`;
    setTried(false);
    if (addAnother) {
      setAddedRevenue((current) => current + getMonthlyContribution(values));
      setValues(getNewServiceValues(today, values));
      setSavedText(`${text} Agrega el siguiente del mismo cliente.`);
    } else {
      setSavedText(text);
    }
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
            onClick={() => save(true)}
          >
            Guardar y agregar otro
          </button>
          <button type="submit" className="crm-btn crm-btn-primary">
            <CheckIcon />
            Guardar servicio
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
          baseRevenue={getMonthlyRevenue(services) + addedRevenue}
        />
      </div>
    </form>
  );
}
