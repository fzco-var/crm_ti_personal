"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { LockIcon, PlusIcon, SearchIcon } from "@/components/icons";
import {
  deleteRole,
  duplicateRole,
  restoreRole,
} from "@/features/roles/actions";
import { can, includesAll } from "@/features/auth/utils";
import { RoleRow } from "@/features/roles/components/role-row";
import type {
  PermissionKey,
  Role,
  RoleUser,
} from "@/features/roles/types/role";
import {
  getRoleUsers,
  getRolesSummaryText,
  matchesRoleSearch,
} from "@/features/roles/utils";

// "Deshacer" solo vuelve atrás el último cambio: borra la copia creada o
// recrea el rol eliminado en la posición que tenía.
type Undo =
  { kind: "copy"; role: Role } | { kind: "deleted"; role: Role; index: number };

/**
 * Copias y eliminaciones se guardan en la base; la lista local las refleja sin
 * recargar. Activity conserva al volver la lista, la búsqueda y la fila abierta.
 */
export function RolesList({
  roles,
  roleUsers,
  sessionUserId,
  permissions,
}: {
  roles: Role[];
  /** Usuarios de la base; se filtran por rol. */
  roleUsers: RoleUser[];
  /** El usuario de la sesión: lleva el avatar oscuro. */
  sessionUserId: string;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}) {
  const searchId = useId();
  const [list, setList] = useState(roles);
  const [undoAction, setUndoAction] = useState<Undo | null>(null);
  const [notice, setNotice] = useState("");
  // El `formError` de la última acción; la lista no cambia.
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(
    () => roles.find((role) => role.key === "tecnico")?.id ?? null,
  );

  function closeNotice() {
    setNotice("");
    setUndoAction(null);
    setError("");
  }

  // Al salir, Activity conserva el estado; el aviso es lo único que se cierra.
  useLayoutEffect(() => () => closeNotice(), []);

  const visibleRoles = list.filter((role) => matchesRoleSearch(role, search));
  const canCreate = can(permissions, "usuarios.crear");
  const canDelete = can(permissions, "usuarios.eliminar");
  // "Deshacer" de una copia la elimina: exige `usuarios.eliminar`.
  const canUndo =
    undoAction !== null && (undoAction.kind === "deleted" || canDelete);

  /** La copia aparece al final, como en `listRoles()`. */
  function duplicate(role: Role) {
    if (pending) return;
    startTransition(async () => {
      const result = await duplicateRole(role.id);
      if (!result.ok || !result.role) {
        setError((!result.ok && result.formError) || "");
        return;
      }
      const copy = result.role;
      setError("");
      setList((current) => [...current, copy]);
      setUndoAction({ kind: "copy", role: copy });
      setNotice(`Creaste «${copy.name}».`);
    });
  }

  function remove(role: Role) {
    if (pending) return;
    const index = list.indexOf(role);
    startTransition(async () => {
      const result = await deleteRole(role.id);
      if (!result.ok) {
        setError(result.formError ?? "");
        return;
      }
      setError("");
      setList((current) => current.filter((other) => other.id !== role.id));
      setUndoAction({ kind: "deleted", role, index });
      setNotice(`Rol «${role.name}» eliminado.`);
    });
  }

  /** Si falla, el aviso de error lo explica y el cambio sigue hecho. */
  function undo() {
    if (!undoAction || pending) return;
    const current = undoAction;
    startTransition(async () => {
      const { role } = current;
      const result =
        current.kind === "copy"
          ? await deleteRole(role.id)
          : await restoreRole({
              id: role.id,
              key: role.key,
              name: role.name,
              description: role.description,
              permissions: role.permissions,
              createdAt: role.createdAt,
            });
      if (!result.ok) {
        setError(result.formError ?? "");
        return;
      }
      setError("");
      setList((items) => {
        if (current.kind === "copy") {
          return items.filter((other) => other.id !== role.id);
        }
        const restored = result.role ?? role;
        const at = Math.min(current.index, items.length);
        return [...items.slice(0, at), restored, ...items.slice(at)];
      });
      setUndoAction(null);
      setNotice("Cambio deshecho.");
    });
  }

  return (
    <div className="crm-content">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[{ label: "Configuración" }, { label: "Roles y permisos" }]}
          />
          <h1 className="crm-title">Roles y permisos</h1>
          <p className="text-sm text-ink-muted">{getRolesSummaryText(list)}</p>
        </div>
        {canCreate && (
          <Link href="/roles/new" className="crm-btn crm-btn-primary">
            <PlusIcon />
            Nuevo rol
          </Link>
        )}
      </div>

      {error && !pending && (
        <Alert variant="danger" onClose={() => setError("")}>
          {error}
        </Alert>
      )}

      {notice && (
        <Alert
          variant="success"
          onClose={closeNotice}
          action={
            canUndo && (
              <button
                type="button"
                className="crm-btn crm-btn-sm crm-btn-secondary border-tone-green-line text-tone-green-fg"
                disabled={pending}
                onClick={undo}
              >
                Deshacer
              </button>
            )
          }
        >
          {notice}
        </Alert>
      )}

      <section
        aria-label="Listado de roles"
        className="flex flex-col overflow-hidden rounded-card border border-line bg-surface"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-4">
          <div className="relative flex max-w-[380px] flex-[1_1_280px]">
            <SearchIcon className="pointer-events-none absolute top-[13px] left-3.5 text-ink-muted" />
            <label htmlFor={searchId} className="sr-only">
              Buscar roles
            </label>
            <input
              id={searchId}
              type="search"
              className="crm-field crm-field-sm pl-[42px]"
              placeholder="Buscar por nombre o clave"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <span className="flex items-center gap-1.5 text-compact text-ink-muted">
            <LockIcon size={14} />
            Sistema: no se pueden eliminar
          </span>
        </div>

        {visibleRoles.length > 0 ? (
          <ul>
            {visibleRoles.map((role) => (
              <RoleRow
                key={role.id}
                role={role}
                users={getRoleUsers(roleUsers, role.id)}
                sessionUserId={sessionUserId}
                busy={pending}
                // Regla contra la escalada: solo roles con permisos que tengo.
                canDuplicate={
                  canCreate && includesAll(permissions, role.permissions)
                }
                canDelete={
                  canDelete && includesAll(permissions, role.permissions)
                }
                open={openId === role.id}
                onToggle={() => setOpenId(openId === role.id ? null : role.id)}
                onDuplicate={() => duplicate(role)}
                onDelete={() => remove(role)}
              />
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2.5 px-6 py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-xl bg-canvas text-ink-muted">
              <SearchIcon size={22} />
            </span>
            <span className="text-base font-bold">Sin resultados</span>
            <span className="max-w-[360px] text-sm leading-normal text-ink-muted">
              Ningún rol coincide con «{search}».
            </span>
          </div>
        )}

        <div className="border-t border-line-soft px-5 py-3.5 text-compact text-ink-muted">
          Mostrando {visibleRoles.length} de {list.length} roles
        </div>
      </section>
    </div>
  );
}
