"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { FieldError, FieldLabel, TextField } from "@/components/form-field";
import { CheckIcon, LockIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import {
  OUTRANKED_ROLE_TEXT,
  OWN_ROLE_TEXT,
  READ_ONLY_TEXT,
} from "@/features/auth/constants";
import { can, includesAll } from "@/features/auth/utils";
import { deleteRole, updateRole } from "@/features/roles/actions";
import { PermissionMatrix } from "@/features/roles/components/permission-matrix";
import { RoleBadge } from "@/features/roles/components/role-badge";
import { RoleChanges } from "@/features/roles/components/role-changes";
import { RoleDangerZone } from "@/features/roles/components/role-danger-zone";
import { RoleUsers } from "@/features/roles/components/role-users";
import { getRoleFieldErrors, roleFieldsSchema } from "@/features/roles/schemas";
import type {
  PermissionKey,
  Role,
  RoleActionField,
  RoleFormValues,
  RoleUser,
} from "@/features/roles/types/role";
import {
  type RoleNameError,
  getRoleFormChanges,
  getRoleNameError,
  getRoleUsers,
  isAdminRole,
} from "@/features/roles/utils";
import { addDays, formatDate } from "@/features/tickets/utils";
import { daysSince } from "@/features/users/utils";

const NAME_MESSAGES: Record<RoleNameError, string> = {
  empty: "El nombre no puede quedar vacío.",
  tooLong: "Usa 20 caracteres o menos.",
  taken: "Ya existe un rol con ese nombre.",
};

const DESCRIPTION_TOO_LONG = "Máximo 255 caracteres.";
const PERMISSIONS_INVALID =
  "Los permisos elegidos no son válidos. Revisa la matriz.";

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
  if (fieldErrors.name && values.name === submitted.name) {
    errors.name =
      NAME_MESSAGES[fieldErrors.name as RoleNameError] ?? NAME_MESSAGES.empty;
  }
  if (fieldErrors.description && values.description === submitted.description) {
    errors.description = DESCRIPTION_TOO_LONG;
  }
  if (fieldErrors.permissions && values.permissions === submitted.permissions) {
    errors.permissions = PERMISSIONS_INVALID;
  }
  return errors;
}

function toFormValues(role: Role): RoleFormValues {
  return {
    name: role.name,
    description: role.description,
    permissions: role.permissions,
  };
}

/** "hoy" con 0 días; si no, "02 jun 2026". */
function formatDaysAgo(today: string, daysAgo: number) {
  return daysAgo === 0 ? "hoy" : formatDate(addDays(today, -daysAgo));
}

function pluralize(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** "nombre · descripción · 2 permisos añadidos, 1 quitado". */
function getChangesText(changes: ReturnType<typeof getRoleFormChanges>) {
  const parts: string[] = [];
  if (changes.name) parts.push("nombre");
  if (changes.description) parts.push("descripción");
  if (changes.added.length > 0 || changes.removed.length > 0) {
    parts.push(
      `${pluralize(changes.added.length, "permiso añadido", "permisos añadidos")}, ${pluralize(
        changes.removed.length,
        "quitado",
        "quitados",
      )}`,
    );
  }
  return parts.join(" · ");
}

/**
 * `bfcacheId` reinicia la edición al entrar por un enlace, no con atrás.
 * Las fechas dependen del día del navegador: sin él, no hay formulario.
 */
export function RoleEditForm({
  role,
  roles,
  roleUsers,
  sessionUserId,
  created = false,
  permissions,
}: {
  role: Role;
  /** Todos los roles, para validar el nombre repetido. */
  roles: Role[];
  /** Usuarios de la base; se filtran por este rol. */
  roleUsers: RoleUser[];
  /** El usuario de la sesión: lleva el avatar oscuro. */
  sessionUserId: string;
  /** Viene del alta: muestra "Rol … creado con N permisos.". */
  created?: boolean;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}) {
  const { bfcacheId } = useRouter();
  const today = useToday();

  if (!today) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando rol…
        </p>
      </div>
    );
  }
  return (
    <EditForm
      key={bfcacheId}
      role={role}
      roles={roles}
      roleUsers={roleUsers}
      sessionUserId={sessionUserId}
      today={today}
      created={created}
      permissions={permissions}
    />
  );
}

function EditForm({
  role,
  roles,
  roleUsers,
  sessionUserId,
  today,
  created,
  permissions,
}: {
  role: Role;
  roles: Role[];
  roleUsers: RoleUser[];
  sessionUserId: string;
  today: string;
  created: boolean;
  permissions: PermissionKey[];
}) {
  const id = useId();
  // El rol guardado; "Guardar cambios" lo reemplaza por el que devuelve la base.
  const [saved, setSaved] = useState(role);
  const original = toFormValues(saved);
  const [values, setValues] = useState(original);
  const [tried, setTried] = useState(false);
  const [notice, setNotice] = useState("");
  const [deleted, setDeleted] = useState(false);
  // El aviso del alta se cierra al cambiar cualquier campo.
  const [createdOpen, setCreatedOpen] = useState(created);
  const [serverResult, setServerResult] = useState<ServerResult | null>(null);
  const [pending, startTransition] = useTransition();
  // Distingue la espera de "Eliminar rol" de la de "Guardar cambios".
  const [deleting, setDeleting] = useState(false);

  const locked = isAdminRole(saved);
  const users = getRoleUsers(roleUsers, saved.id);
  // Regla contra la escalada: el rol propio y los roles con permisos que no
  // tengo son de solo lectura.
  const ownRole = users.some(({ id: userId }) => userId === sessionUserId);
  const outranked = !includesAll(permissions, saved.permissions);
  const canEdit = can(permissions, "usuarios.editar") && !ownRole && !outranked;
  let readOnlyText = "";
  if (!can(permissions, "usuarios.editar")) readOnlyText = READ_ONLY_TEXT;
  else if (ownRole) readOnlyText = OWN_ROLE_TEXT;
  else if (outranked) readOnlyText = OUTRANKED_ROLE_TEXT;
  const changes = getRoleFormChanges(original, values);
  const permissionsChanged =
    changes.added.length > 0 || changes.removed.length > 0;
  const dirty = changes.name || changes.description || permissionsChanged;
  const nameErrorCode = getRoleNameError(roles, values.name, saved.id);
  const descriptionInvalid = Boolean(
    getRoleFieldErrors(roleFieldsSchema.safeParse(values)).description,
  );
  const serverErrors = getServerErrors(serverResult, values);
  const nameError =
    (tried && nameErrorCode ? NAME_MESSAGES[nameErrorCode] : undefined) ??
    serverErrors.name;
  const descriptionError =
    (tried && descriptionInvalid ? DESCRIPTION_TOO_LONG : undefined) ??
    serverErrors.description;

  function change(patch: Partial<RoleFormValues>) {
    setValues((current) => ({ ...current, ...patch }));
    setCreatedOpen(false);
  }

  /** Si falla, la pantalla no cambia: se conservan los valores y se avisa. */
  function save() {
    if (pending) return;
    if (nameErrorCode || descriptionInvalid) {
      setTried(true);
      return;
    }
    const submitted = values;
    const affectsUsers = permissionsChanged && users.length > 0;
    startTransition(async () => {
      const result = await updateRole({ id: saved.id, ...submitted });
      if (!result.ok || !result.role) {
        setServerResult({
          submitted,
          fieldErrors: result.ok ? {} : (result.fieldErrors ?? {}),
          formError: result.ok ? "" : (result.formError ?? ""),
        });
        return;
      }
      const next = result.role;
      setSaved(next);
      setValues(toFormValues(next));
      setTried(false);
      setServerResult(null);
      setNotice(
        affectsUsers
          ? `Rol «${next.name}» actualizado. Afecta a ${pluralize(users.length, "usuario", "usuarios")}.`
          : `Rol «${next.name}» actualizado.`,
      );
    });
  }

  function discard() {
    setValues(original);
    setTried(false);
    setServerResult(null);
  }

  /** Al borrarlo, bloquea la pantalla y enlaza al listado. No hay "Deshacer". */
  function remove() {
    if (pending) return;
    setDeleting(true);
    startTransition(async () => {
      const result = await deleteRole(saved.id);
      setDeleting(false);
      if (!result.ok) {
        setServerResult({
          submitted: values,
          fieldErrors: {},
          formError: result.formError ?? "",
        });
        return;
      }
      setServerResult(null);
      setCreatedOpen(false);
      setDeleted(true);
      setNotice(`Rol «${saved.name}» eliminado.`);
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
        <div className="flex min-w-0 flex-col gap-2">
          <Breadcrumb
            items={[
              { label: "Configuración" },
              { label: "Roles y permisos", href: "/roles" },
              { label: saved.name },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="crm-title">Editar rol</h1>
            <RoleBadge role={saved} />
            {saved.system && (
              <span className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-surface px-2 text-2xs font-bold tracking-[0.04em] text-ink-muted uppercase">
                <LockIcon size={11} strokeWidth={2.4} />
                Sistema
              </span>
            )}
          </div>
          <span className="text-sm text-ink-muted">
            Creado el{" "}
            {formatDate(addDays(today, -daysSince(today, saved.createdAt)))} ·
            última modificación{" "}
            {formatDaysAgo(today, daysSince(today, saved.updatedAt))} por Martín
            Vidal
          </span>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/roles" className="crm-btn crm-btn-secondary">
            Volver
          </Link>
          {canEdit && (
            <button
              type="submit"
              className="crm-btn crm-btn-primary"
              disabled={!dirty || deleted || pending}
            >
              <CheckIcon />
              {pending ? "Guardando…" : "Guardar cambios"}
            </button>
          )}
        </div>
      </div>

      {readOnlyText && <Alert variant="neutral">{readOnlyText}</Alert>}

      {serverResult?.formError && !pending && (
        <Alert variant="danger">{serverResult.formError}</Alert>
      )}

      {serverErrors.permissions && !pending && (
        <Alert variant="danger">{serverErrors.permissions}</Alert>
      )}

      {canEdit && dirty && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-control border border-line-strong bg-surface px-4 py-3 text-sm"
        >
          <span className="size-2 rounded-full bg-accent" />
          <span className="min-w-0 flex-[1_1_220px]">
            Cambios sin guardar: {getChangesText(changes)}
          </span>
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            disabled={deleted}
            onClick={discard}
          >
            Descartar
          </button>
        </div>
      )}

      {createdOpen && (
        <Alert variant="success" onClose={() => setCreatedOpen(false)}>
          Rol <strong>{saved.name}</strong> creado con{" "}
          {saved.permissions.length} permisos.
        </Alert>
      )}

      {notice && (
        <Alert
          variant="success"
          action={
            deleted && (
              <Link
                href="/roles"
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

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <fieldset
            role="presentation"
            disabled={deleted || !canEdit}
            className="flex min-w-0 flex-col gap-6"
          >
            <section aria-labelledby={`${id}-data`} className="crm-card">
              <h2 id={`${id}-data`} className="crm-heading">
                Datos del rol
              </h2>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-5">
                <TextField
                  label="Nombre del rol"
                  value={values.name}
                  error={nameError}
                  modified={changes.name}
                  readOnly={saved.system}
                  disabled={deleted}
                  className={`crm-field ${
                    saved.system ? "border-line bg-surface-muted" : ""
                  }`}
                  onChange={(event) => change({ name: event.target.value })}
                >
                  {saved.system && (
                    <span className="text-compact text-ink-muted">
                      Los roles del sistema no se pueden renombrar.
                    </span>
                  )}
                </TextField>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="crm-label">Clave interna</span>
                  <span className="flex h-[46px] items-center gap-2 overflow-hidden rounded-control border border-line bg-surface-muted px-3.5 font-mono text-sm text-ink-soft">
                    <LockIcon size={14} className="flex-none text-ink-muted" />
                    <span className="truncate">{saved.key}</span>
                  </span>
                  <span className="text-compact text-ink-muted">
                    No cambia al renombrar, para no romper el backend.
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel
                  htmlFor={`${id}-description`}
                  modified={changes.description}
                  modifiedText="modificada"
                >
                  Descripción
                </FieldLabel>
                <textarea
                  id={`${id}-description`}
                  rows={2}
                  className="crm-textarea"
                  disabled={deleted}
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

            <section
              aria-labelledby={`${id}-permissions`}
              className="crm-card gap-4"
            >
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 id={`${id}-permissions`} className="crm-heading">
                    Permisos
                  </h2>
                  <p className="text-sm text-ink-muted">
                    Las casillas con borde de color cambiaron respecto a lo
                    guardado.
                  </p>
                </div>
                {!locked && canEdit && (
                  <button
                    type="button"
                    className="crm-btn crm-btn-sm crm-btn-secondary"
                    disabled={!permissionsChanged || deleted}
                    onClick={() =>
                      change({ permissions: original.permissions })
                    }
                  >
                    Restaurar permisos
                  </button>
                )}
              </div>
              {locked && (
                <div
                  role="note"
                  className="flex items-start gap-2.5 rounded-control border border-line bg-surface-muted px-3.5 py-3 text-sm leading-[1.45] text-ink-soft"
                >
                  <LockIcon size={18} className="mt-px flex-none" />
                  <span>
                    El rol Administrador siempre tiene acceso total, así nunca
                    te quedas fuera del CRM.
                  </span>
                </div>
              )}
              <PermissionMatrix
                permissions={values.permissions}
                allowed={permissions}
                savedPermissions={original.permissions}
                disabled={locked || deleted || !canEdit}
                onChange={(next) => change({ permissions: next })}
              />
            </section>
          </fieldset>

          {can(permissions, "usuarios.eliminar") && !outranked && (
            <RoleDangerZone
              system={saved.system}
              userCount={users.length}
              disabled={deleted}
              pending={pending}
              deleting={deleting}
              onDelete={remove}
            />
          )}
        </div>
        <aside className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
          <RoleChanges
            savedPermissions={original.permissions}
            permissions={values.permissions}
            userCount={users.length}
          />
          <RoleUsers users={users} sessionUserId={sessionUserId} />
        </aside>
      </div>
    </form>
  );
}
