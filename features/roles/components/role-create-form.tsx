"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { FieldError, FieldLabel, TextField } from "@/components/form-field";
import { CheckIcon } from "@/components/icons";
import { createRole } from "@/features/roles/actions";
import { PermissionMatrix } from "@/features/roles/components/permission-matrix";
import { PermissionPresets } from "@/features/roles/components/permission-presets";
import { RoleSummary } from "@/features/roles/components/role-summary";
import { getRoleFieldErrors, roleFieldsSchema } from "@/features/roles/schemas";
import type {
  PermissionKey,
  Role,
  RoleActionField,
  RoleFormValues,
} from "@/features/roles/types/role";
import {
  type RoleKeyError,
  type RoleNameError,
  generateRoleKey,
  getPresetPermissions,
  getRoleKeyError,
  getRoleNameError,
  hasCriticalPermission,
} from "@/features/roles/utils";

/** `bfcacheId` reinicia el alta al entrar por un enlace, no con atrás. */
export function RoleCreateForm({
  roles,
  permissions,
}: {
  roles: Role[];
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}) {
  const { bfcacheId } = useRouter();
  return <CreateForm key={bfcacheId} roles={roles} allowed={permissions} />;
}

const EMPTY_VALUES: RoleFormValues = {
  name: "",
  description: "",
  permissions: [],
};

const NAME_MESSAGES: Record<RoleNameError, string> = {
  empty: "Ponle un nombre al rol.",
  tooLong: "Usa 20 caracteres o menos.",
  taken: "Ya existe un rol con ese nombre.",
};

const DESCRIPTION_TOO_LONG = "Máximo 255 caracteres.";
const PERMISSIONS_INVALID =
  "Los permisos elegidos no son válidos. Revisa la matriz.";

function getKeyMessage(error: RoleKeyError, key: string) {
  return error === "empty"
    ? "El nombre necesita al menos una letra o un número."
    : `Ya existe un rol con la clave ${key}.`;
}

/** Un solo error, en el orden de prioridad del nombre y luego de la clave. */
function getNameError(roles: Role[], name: string, key: string) {
  const nameError = getRoleNameError(roles, name);
  if (nameError) return NAME_MESSAGES[nameError];
  const keyError = getRoleKeyError(roles, key);
  return keyError ? getKeyMessage(keyError, key) : undefined;
}

// Lo que respondió el servidor, junto con los valores que se le enviaron.
interface ServerResult {
  submitted: RoleFormValues;
  fieldErrors: Partial<Record<RoleActionField, string>>;
  formError: string;
}

/** Un error del servidor se muestra mientras su campo siga con el valor enviado. */
function getServerErrors(result: ServerResult | null, values: RoleFormValues) {
  if (!result) return {};
  const { submitted, fieldErrors } = result;
  const errors: { name?: string; description?: string; permissions?: string } =
    {};
  if (values.name === submitted.name) {
    if (fieldErrors.name) {
      errors.name =
        NAME_MESSAGES[fieldErrors.name as RoleNameError] ?? NAME_MESSAGES.empty;
    } else if (fieldErrors.key) {
      errors.name = getKeyMessage(
        fieldErrors.key === "taken" ? "taken" : "empty",
        generateRoleKey(submitted.name),
      );
    }
  }
  if (fieldErrors.description && values.description === submitted.description) {
    errors.description = DESCRIPTION_TOO_LONG;
  }
  if (fieldErrors.permissions && values.permissions === submitted.permissions) {
    errors.permissions = PERMISSIONS_INVALID;
  }
  return errors;
}

/** `allowed`: los permisos que este usuario puede dar. */
function CreateForm({
  roles,
  allowed,
}: {
  roles: Role[];
  allowed: PermissionKey[];
}) {
  const id = useId();
  const [values, setValues] = useState(EMPTY_VALUES);
  // `null` cuando se toca la matriz: ninguna plantilla queda pulsada.
  const [presetId, setPresetId] = useState<string | null>("en_blanco");
  const [tried, setTried] = useState(false);
  const [serverResult, setServerResult] = useState<ServerResult | null>(null);
  const [pending, startTransition] = useTransition();

  const key = generateRoleKey(values.name);
  const clientNameError = getNameError(roles, values.name, key);
  const clientDescriptionError = getRoleFieldErrors(
    roleFieldsSchema.safeParse(values),
  ).description
    ? DESCRIPTION_TOO_LONG
    : undefined;
  const serverErrors = getServerErrors(serverResult, values);
  const nameError = (tried ? clientNameError : undefined) ?? serverErrors.name;
  const descriptionError =
    (tried ? clientDescriptionError : undefined) ?? serverErrors.description;

  function change(changes: Partial<RoleFormValues>) {
    setValues((current) => ({ ...current, ...changes }));
  }

  /** Si el servidor crea el rol, redirige a su edición con `?created=1`. */
  function save() {
    setTried(true);
    if (clientNameError || clientDescriptionError || pending) return;
    const submitted = values;
    startTransition(async () => {
      const result = await createRole(submitted);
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
              { label: "Roles y permisos", href: "/roles" },
              { label: "Nuevo rol" },
            ]}
          />
          <h1 className="crm-title">Crear rol</h1>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/roles" className="crm-btn crm-btn-secondary">
            Cancelar
          </Link>
          <button
            type="submit"
            className="crm-btn crm-btn-primary"
            disabled={pending}
          >
            <CheckIcon />
            {pending ? "Guardando…" : "Guardar rol"}
          </button>
        </div>
      </div>

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {serverErrors.permissions && !pending && (
        <Alert variant="danger">{serverErrors.permissions}</Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <section aria-labelledby={`${id}-data`} className="crm-card gap-5">
            <div className="flex flex-col gap-1">
              <h2 id={`${id}-data`} className="crm-heading">
                Datos del rol
              </h2>
              <p className="text-sm text-ink-muted">
                Cómo se llama y para qué sirve.
              </p>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-5">
              <TextField
                label="Nombre del rol"
                placeholder="Ej. Técnico de soporte"
                value={values.name}
                error={nameError}
                onChange={(event) => change({ name: event.target.value })}
              />
              <div className="flex min-w-0 flex-col gap-1.5">
                <span className="crm-label">Clave interna</span>
                <span className="flex h-[46px] items-center overflow-hidden rounded-control border border-line bg-surface-muted px-3.5 font-mono text-sm text-ink-soft">
                  <span className="truncate">
                    {values.name ? key : "se_genera_del_nombre"}
                  </span>
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor={`${id}-description`}>
                Descripción{" "}
                <span className="font-medium text-ink-muted">(opcional)</span>
              </FieldLabel>
              <textarea
                id={`${id}-description`}
                rows={3}
                className="crm-textarea"
                placeholder="Qué puede hacer quien tenga este rol."
                value={values.description}
                aria-invalid={descriptionError ? true : undefined}
                aria-describedby={
                  descriptionError ? `${id}-description-error` : undefined
                }
                onChange={(event) =>
                  change({ description: event.target.value })
                }
              />
              <FieldError id={`${id}-description-error`}>
                {descriptionError}
              </FieldError>
            </div>
          </section>

          <section aria-labelledby={`${id}-permissions`} className="crm-card">
            <div className="flex flex-col gap-1">
              <h2 id={`${id}-permissions`} className="crm-heading">
                Permisos
              </h2>
              <p className="text-sm text-ink-muted">
                Parte de una plantilla y ajusta lo que necesites.
              </p>
            </div>
            <PermissionPresets
              value={presetId}
              allowed={allowed}
              onPick={(preset) => {
                setPresetId(preset);
                change({ permissions: getPresetPermissions(preset) });
              }}
            />
            <PermissionMatrix
              permissions={values.permissions}
              allowed={allowed}
              onChange={(permissions) => {
                setPresetId(null);
                change({ permissions });
              }}
            />
            {hasCriticalPermission(values.permissions) && (
              <Alert variant="warning">
                Este rol podrá modificar usuarios y roles, incluido el suyo.
                Dalo solo a cuentas de máxima confianza.
              </Alert>
            )}
          </section>
        </div>
        <RoleSummary name={values.name} permissions={values.permissions} />
      </div>
    </form>
  );
}
