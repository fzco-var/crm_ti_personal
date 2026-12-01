"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { CheckIcon } from "@/components/icons";
import { AddressFields } from "@/features/clients/components/address-fields";
import { ClientPreview } from "@/features/clients/components/client-preview";
import { ContactFields } from "@/features/clients/components/contact-fields";
import {
  translateClientErrors,
  type ClientFieldsProps,
  type ClientFormErrors,
} from "@/features/clients/components/form-field";
import { NotesField } from "@/features/clients/components/notes-field";
import { RoleFields } from "@/features/clients/components/role-fields";
import { getClientFieldErrors } from "@/features/clients/schemas";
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

function getErrors(values: ClientFormValues): ClientFormErrors {
  return translateClientErrors(getClientFieldErrors(values), {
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
  });
}

/** `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. */
export function ClientCreateForm({ clients }: { clients: Client[] }) {
  const { bfcacheId } = useRouter();
  return <CreateForm key={bfcacheId} clients={clients} />;
}

function CreateForm({ clients }: { clients: Client[] }) {
  const [values, setValues] = useState(EMPTY_VALUES);
  const [tried, setTried] = useState(false);
  const [savedText, setSavedText] = useState("");

  const errors = tried ? getErrors(values) : {};
  const errorCount = Object.keys(errors).length;

  function save(createAnother: boolean) {
    if (Object.keys(getErrors(values)).length > 0) {
      setTried(true);
      setSavedText("");
      return;
    }

    const company = values.company.trim();
    const text = `${values.firstName.trim()} ${values.lastName.trim()} quedó guardado en ${company}${findCompany(clients, company) ? "." : " (empresa nueva)."}`;
    setTried(false);

    if (createAnother) {
      const { company, phonePrefix, street, unit, city, region } = values;
      setValues({
        ...EMPTY_VALUES,
        company,
        phonePrefix,
        street,
        unit,
        city,
        region,
      });
      setSavedText(`${text} Puedes agregar otro contacto de la misma empresa.`);
    } else {
      setSavedText(text);
    }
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
        save(false);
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
            onClick={() => save(true)}
          >
            Guardar y crear otro
          </button>
          <button type="submit" className="crm-btn crm-btn-primary">
            <CheckIcon />
            Guardar cliente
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
