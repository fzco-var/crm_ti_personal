"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { TextField } from "@/components/form-field";
import { CheckIcon } from "@/components/icons";
import { PasswordField } from "@/features/users/components/password-field";
import { RolePicker } from "@/features/users/components/role-picker";
import { UserPreview } from "@/features/users/components/user-preview";
import { UsernameField } from "@/features/users/components/username-field";
import type { PermissionKey, Role } from "@/features/roles/types/role";
import { createUser } from "@/features/users/actions";
import type {
  UserActionField,
  UserCreateValues,
} from "@/features/users/types/user";
import {
  type UserField,
  type UserFieldError,
  getPasswordError,
  getUserFieldErrors,
  suggestUsername,
} from "@/features/users/utils";

interface CreateFormProps {
  roles: Role[];
  /** El de la política de Seguridad; el servidor vuelve a comprobarlo. */
  minPasswordLength: number;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}

/** `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. */
export function UserCreateForm(props: CreateFormProps) {
  const { bfcacheId } = useRouter();
  return <CreateForm key={bfcacheId} {...props} />;
}

const EMPTY_VALUES: UserCreateValues = {
  firstName: "",
  lastName: "",
  username: "",
  email: "",
  roleId: "",
  password: "",
  forcePasswordChange: true,
};

// "taken" solo lo da el servidor.
const FIELD_MESSAGES: Record<
  UserField,
  Partial<Record<UserFieldError, string>>
> = {
  firstName: { empty: "Escribe el nombre.", tooLong: "Máximo 30 caracteres." },
  lastName: {
    empty: "Escribe el apellido.",
    tooLong: "Máximo 30 caracteres.",
  },
  username: {
    empty: "Elige un nombre de usuario.",
    invalid:
      "Usa de 3 a 24 caracteres: minúsculas, números, punto o guion bajo.",
    taken: "Ese nombre de usuario ya existe.",
  },
  email: {
    empty: "Escribe el email.",
    invalid: "Ese email no parece válido.",
    tooLong: "Máximo 255 caracteres.",
    taken: "Ese email ya está en uso.",
  },
};

function getPasswordMessage(password: string, minLength: number) {
  switch (getPasswordError(password, minLength)) {
    case "empty":
      return "Escribe o genera una contraseña.";
    case "tooShort":
      return `Tiene ${password.length} caracteres; necesita al menos ${minLength}.`;
    case "tooLong":
      return "Máximo 128 caracteres.";
  }
}

type CreateErrors = Partial<Record<UserField | "password" | "roleId", string>>;

// Lo que respondió el servidor, junto con los valores que se le enviaron.
interface ServerResult {
  submitted: UserCreateValues;
  fieldErrors: Partial<Record<UserActionField, string>>;
  formError: string;
}

/** Traduce los códigos del servidor con los mismos textos que el cliente. */
function getServerMessage(
  field: keyof CreateErrors,
  code: string,
  minPasswordLength: number,
) {
  if (field === "roleId") return "Elige un rol válido.";
  if (field === "password") {
    return code === "tooLong"
      ? "Máximo 128 caracteres."
      : `Necesita al menos ${minPasswordLength} caracteres.`;
  }
  return (
    FIELD_MESSAGES[field][code as UserFieldError] ??
    FIELD_MESSAGES[field].invalid ??
    FIELD_MESSAGES[field].empty
  );
}

const CREATE_FIELDS: (keyof CreateErrors)[] = [
  "firstName",
  "lastName",
  "username",
  "email",
  "password",
  "roleId",
];

/** Un error del servidor se muestra mientras su campo siga con el valor enviado. */
function getServerErrors(
  result: ServerResult | null,
  values: UserCreateValues,
  minPasswordLength: number,
): CreateErrors {
  const errors: CreateErrors = {};
  if (!result) return errors;
  for (const field of CREATE_FIELDS) {
    const code = result.fieldErrors[field];
    if (code && values[field] === result.submitted[field]) {
      errors[field] = getServerMessage(field, code, minPasswordLength);
    }
  }
  return errors;
}

/** Los errores aparecen al primer intento de guardar. */
function getErrors(
  values: UserCreateValues,
  minPasswordLength: number,
): CreateErrors {
  const errors: CreateErrors = {};
  const fieldErrors = getUserFieldErrors(values);
  for (const field of Object.keys(fieldErrors) as UserField[]) {
    const error = fieldErrors[field];
    if (error) errors[field] = FIELD_MESSAGES[field][error];
  }
  const passwordMessage = getPasswordMessage(
    values.password,
    minPasswordLength,
  );
  if (passwordMessage) errors.password = passwordMessage;
  if (!values.roleId) errors.roleId = "Elige un rol para el usuario.";
  return errors;
}

function CreateForm({
  roles,
  minPasswordLength,
  permissions,
}: CreateFormProps) {
  const id = useId();
  const [values, setValues] = useState(EMPTY_VALUES);
  // El usuario se sugiere a partir del nombre hasta que se edita el campo.
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [tried, setTried] = useState(false);
  const [serverResult, setServerResult] = useState<ServerResult | null>(null);
  const [pending, startTransition] = useTransition();

  const effective: UserCreateValues = usernameEdited
    ? values
    : {
        ...values,
        username: suggestUsername(values.firstName, values.lastName),
      };
  const allErrors = getErrors(effective, minPasswordLength);
  const isValid = Object.keys(allErrors).length === 0;
  const serverErrors = getServerErrors(
    serverResult,
    effective,
    minPasswordLength,
  );
  const errors = { ...serverErrors, ...(tried ? allErrors : {}) };
  const hasFieldErrors = Object.keys(errors).length > 0;

  function change(changes: Partial<UserCreateValues>) {
    setValues((current) => ({ ...current, ...changes }));
  }

  /** Si el servidor crea el usuario, redirige a su edición con `?created=1`. */
  function save() {
    // La sugerencia solo se detiene al editar el campo, no al guardar.
    setTried(true);
    if (!isValid || pending) return;
    const submitted = effective;
    startTransition(async () => {
      const result = await createUser(submitted);
      if (!result.ok) {
        setServerResult({
          submitted,
          fieldErrors: result.fieldErrors ?? {},
          formError: result.formError ?? "",
        });
      }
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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[
              { label: "Configuración" },
              { label: "Usuarios", href: "/users" },
              { label: "Nuevo usuario" },
            ]}
          />
          <h1 className="crm-title">Nuevo usuario</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/users" className="crm-btn crm-btn-secondary">
            Cancelar
          </Link>
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={pending}
          >
            <CheckIcon />
            {pending ? "Creando…" : "Crear usuario"}
          </button>
        </div>
      </div>

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {tried && hasFieldErrors && (
        <Alert variant="danger">
          Revisa los campos marcados antes de crear el usuario.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <section aria-labelledby={`${id}-data`} className="crm-card gap-5">
            <div className="flex flex-col gap-1">
              <h2 id={`${id}-data`} className="crm-heading">
                Datos de la persona
              </h2>
              <p className="text-sm text-ink-muted">
                Así aparecerá en el listado y en los tickets que gestione.
              </p>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-5">
              <TextField
                label="Nombre"
                placeholder="Ej. Camila"
                value={values.firstName}
                error={errors.firstName}
                onChange={(event) => change({ firstName: event.target.value })}
              />
              <TextField
                label="Apellido"
                placeholder="Ej. Rojas"
                value={values.lastName}
                error={errors.lastName}
                onChange={(event) => change({ lastName: event.target.value })}
              />
            </div>
          </section>

          <section aria-labelledby={`${id}-account`} className="crm-card gap-5">
            <div className="flex flex-col gap-1">
              <h2 id={`${id}-account`} className="crm-heading">
                Cuenta de acceso
              </h2>
              <p className="text-sm text-ink-muted">
                Con esto iniciará sesión en el CRM.
              </p>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-5">
              <UsernameField
                value={effective.username}
                error={errors.username}
                onChange={(username) => {
                  setUsernameEdited(true);
                  change({ username });
                }}
              >
                {!errors.username && (
                  <span className="text-compact text-ink-muted">
                    Se sugiere a partir del nombre. Solo minúsculas, números,
                    punto o guion bajo.
                  </span>
                )}
              </UsernameField>
              <TextField
                label="Email"
                type="email"
                placeholder="nombre@empresa.com"
                value={values.email}
                error={errors.email}
                onChange={(event) =>
                  change({ email: event.target.value.trim() })
                }
              />
            </div>

            <PasswordField
              label="Contraseña inicial"
              hint={`Mínimo ${minPasswordLength} caracteres`}
              revealable
              value={values.password}
              error={errors.password}
              onChange={(password) => change({ password })}
            >
              <label
                htmlFor={`${id}-force`}
                className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm"
              >
                <input
                  id={`${id}-force`}
                  type="checkbox"
                  className="crm-checkbox"
                  checked={values.forcePasswordChange}
                  onChange={(event) =>
                    change({ forcePasswordChange: event.target.checked })
                  }
                />
                Pedir que la cambie en su primer inicio de sesión
              </label>
            </PasswordField>
          </section>

          <RolePicker
            roles={roles}
            permissions={permissions}
            value={values.roleId}
            error={errors.roleId}
            legend="Elige un rol"
            adminWarning
            onChange={(roleId) => change({ roleId })}
          />
        </div>
        <UserPreview values={effective} roles={roles} />
      </div>
    </form>
  );
}
