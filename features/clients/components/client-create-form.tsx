"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon } from "@/components/icons";
import { createClient } from "@/features/clients/actions";
import { AddressFields } from "@/features/clients/components/address-fields";
import { ClientPreview } from "@/features/clients/components/client-preview";
import { ContactFields } from "@/features/clients/components/contact-fields";
import {
  translateClientErrors,
  type ClientErrorMessages,
  type ClientFieldsProps,
  type ClientFormErrors,
} from "@/features/clients/components/form-field";
import { NotesField } from "@/features/clients/components/notes-field";
import { RoleFields } from "@/features/clients/components/role-fields";
import {
  getClientFieldErrors,
  type ClientFieldErrors,
} from "@/features/clients/schemas";
import type { Client, ClientFormValues } from "@/features/clients/types/client";
import { findCompany, getPhoneLengthError } from "@/features/clients/utils";

const EMPTY_VALUES: ClientFormValues = {
  firstName: "",
  lastName: "",
  company: "",
  phonePrefix: "+56",
  phone: "",
  email: "",
  street: "",
  unit: "",
  city: "",
  region: "",
  role: "",
  notes: "",
};

function getMessages(values: ClientFormValues): ClientErrorMessages {
  return {
    firstName: { empty: "Escribe el nombre." },
    lastName: { empty: "Escribe el apellido." },
    company: { empty: "Indica la empresa del contacto." },
    phone: {
      empty: "Escribe el número de teléfono.",
      invalid: getPhoneLengthError(values.phonePrefix, values.phone),
    },
    email: {
      empty: "Escribe el correo.",
      invalid: "Ese correo no parece válido.",
    },
    street: { empty: "Escribe la calle y el número." },
    city: { empty: "Escribe la comuna o ciudad." },
    region: { empty: "Elige la región." },
    role: { empty: "Elige el rol del contacto." },
  };
}

function getErrors(values: ClientFormValues): ClientFormErrors {
  return translateClientErrors(
    getClientFieldErrors(values),
    getMessages(values),
  );
}

// Lo que respondió el servidor, junto con los valores que se le enviaron.
interface ServerResult {
  submitted: ClientFormValues;
  fieldErrors: ClientFieldErrors;
  formError: string;
}

/** Un error del servidor se muestra mientras su campo siga con el valor enviado. */
function getServerErrors(
  result: ServerResult | null,
  values: ClientFormValues,
): ClientFormErrors {
  if (!result) return {};
  const codes: ClientFieldErrors = {};
  for (const [field, code] of Object.entries(result.fieldErrors) as [
    keyof ClientFormValues,
    ClientFieldErrors[keyof ClientFormValues],
  ][]) {
    if (values[field] === result.submitted[field]) codes[field] = code;
  }
  return translateClientErrors(codes, getMessages(values));
}

type SaveMode = "save" | "another";

/** `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. */
export function ClientCreateForm({ clients }: { clients: Client[] }) {
  const { bfcacheId } = useRouter();
  return <CreateForm key={bfcacheId} clients={clients} />;
}

function CreateForm({ clients }: { clients: Client[] }) {
  const [values, setValues] = useState(EMPTY_VALUES);
  const [tried, setTried] = useState(false);
  const [savedText, setSavedText] = useState("");
  const [serverResult, setServerResult] = useState<ServerResult | null>(null);
  const [pendingMode, setPendingMode] = useState<SaveMode | null>(null);
  const [pending, startTransition] = useTransition();

  const errors = {
    ...getServerErrors(serverResult, values),
    ...(tried ? getErrors(values) : {}),
  };
  const errorCount = Object.keys(errors).length;

  /**
   * "Guardar cliente" redirige a la edición con `?created=1`. "Guardar y
   * crear otro" se queda y conserva empresa, dirección y prefijo.
   */
  function save(mode: SaveMode) {
    if (pending) return;
    if (Object.keys(getErrors(values)).length > 0) {
      setTried(true);
      setSavedText("");
      return;
    }

    const submitted = values;
    // Antes de guardar: después, la empresa ya existe en la lista.
    const company = submitted.company.trim();
    const text = `${submitted.firstName.trim()} ${submitted.lastName.trim()} quedó guardado en ${company}${findCompany(clients, company) ? "." : " (empresa nueva)."}`;

    setTried(false);
    setSavedText("");
    setServerResult(null);
    setPendingMode(mode);
    startTransition(async () => {
      const result = await createClient({
        ...submitted,
        createAnother: mode === "another",
      });
      setPendingMode(null);
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: (result.fieldErrors ?? {}) as ClientFieldErrors,
          formError: result.formError ?? "",
        });
        return;
      }
      const { phonePrefix, street, unit, city, region } = submitted;
      setValues({
        ...EMPTY_VALUES,
        company: submitted.company,
        phonePrefix,
        street,
        unit,
        city,
        region,
      });
      setSavedText(`${text} Puedes agregar otro contacto de la misma empresa.`);
    });
  }

  const fieldsProps: ClientFieldsProps = {
    values,
    errors,
    clients,
    onChange: (changes) => {
      setValues((current) => ({ ...current, ...changes }));
      setSavedText("");
    },
  };

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save("save");
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[
              { label: "Operación" },
              { label: "Clientes", href: "/clients" },
              { label: "Nuevo cliente" },
            ]}
          />
          <h1 className="crm-title">Nuevo cliente</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/clients" className="crm-btn crm-btn-secondary">
            Cancelar
          </Link>
          <button
            type="button"
            className="crm-btn crm-btn-secondary"
            disabled={pending}
            onClick={() => save("another")}
          >
            {pendingMode === "another" ? "Guardando…" : "Guardar y crear otro"}
          </button>
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={pending}
          >
            <CheckIcon />
            {pendingMode === "save" ? "Guardando…" : "Guardar cliente"}
          </button>
        </div>
      </div>

      {savedText && (
        <Alert
          variant="success"
          action={
            <Link
              href="/clients"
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

      {errorCount > 0 && (
        <Alert variant="danger">
          {errorCount === 1
            ? "Falta 1 campo por revisar."
            : `Faltan ${errorCount} campos por revisar.`}
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <ContactFields {...fieldsProps} />
          <AddressFields {...fieldsProps} />
          <RoleFields {...fieldsProps} />
          <NotesField {...fieldsProps} />
        </div>
        <ClientPreview values={values} />
      </div>
    </form>
  );
}
