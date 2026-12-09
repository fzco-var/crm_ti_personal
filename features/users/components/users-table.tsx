"use client";

import Link from "next/link";
import { PencilIcon, ResetIcon } from "@/components/icons";
import { useNow } from "@/components/use-today";
import { can, includesAll } from "@/features/auth/utils";
import { RoleBadge } from "@/features/roles/components/role-badge";
import type { PermissionKey, Role } from "@/features/roles/types/role";
import { UserStatusBadge } from "@/features/users/components/user-status-badge";
import type { User } from "@/features/users/types/user";
import {
  daysSince,
  formatPasswordAge,
  getFullName,
  getUserRole,
  isTemporaryPasswordExpired,
} from "@/features/users/utils";
import { getInitials } from "@/lib/text";

const COLUMNS = [
  { label: "Nombre y apellido", className: "pl-5" },
  { label: "Usuario", className: "" },
  { label: "Email", className: "" },
  { label: "Contraseña", className: "" },
  { label: "Rol", className: "" },
];

/**
 * `today` sale de `useToday`: los días de la contraseña se calculan en el
 * navegador, como la caducidad de la temporal (`useNow`). `sessionUserId`
 * marca la cuenta propia ("Tú"). "Restablecer" exige `usuarios.editar` y que
 * los permisos del rol del usuario estén en `permissions`.
 */
export function UsersTable({
  users,
  roles,
  sessionUserId,
  permissions,
  today,
  onResetPassword,
}: {
  users: User[];
  roles: Role[];
  sessionUserId: string;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
  today: string;
  onResetPassword: (user: User) => void;
}) {
  const canEdit = can(permissions, "usuarios.editar");
  const now = useNow();

  return (
    <div className="crm-table-wrap">
      <table className="crm-table min-w-[900px]">
        <thead>
          <tr>
            {COLUMNS.map(({ label, className }) => (
              <th
                key={label}
                scope="col"
                className={`whitespace-nowrap ${className}`}
              >
                {label}
              </th>
            ))}
            {/* `relative` evita que el texto oculto desborde la página. */}
            <th scope="col" className="relative w-[60px]">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const role = getUserRole(roles, user);
            return (
              <UserRow
                key={user.id}
                user={user}
                role={role}
                isCurrent={user.id === sessionUserId}
                canManage={
                  canEdit && includesAll(permissions, role?.permissions ?? [])
                }
                today={today}
                now={now}
                onResetPassword={() => onResetPassword(user)}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function UserRow({
  user,
  role,
  isCurrent,
  canManage,
  today,
  now,
  onResetPassword,
}: {
  user: User;
  role: Role | undefined;
  isCurrent: boolean;
  /** Sin él, la fila no tiene "Restablecer". */
  canManage: boolean;
  today: string;
  /** Nulo hasta que el navegador tiene la hora. */
  now: number | null;
  onResetPassword: () => void;
}) {
  const name = getFullName(user);

  return (
    <tr>
      <th scope="row" className="pl-5">
        <span className="flex items-center gap-3">
          <span
            className={`flex size-9 flex-none items-center justify-center rounded-full font-mono text-xs font-medium ${
              isCurrent ? "bg-ink text-ink-inverse" : "bg-canvas text-ink-soft"
            }`}
          >
            {getInitials(user.firstName, user.lastName)}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2">
              <Link
                href={`/users/${user.id}`}
                className={`font-bold whitespace-nowrap underline-offset-[3px] hover:underline ${
                  user.active ? "text-ink" : "text-ink-muted"
                }`}
              >
                {name}
              </Link>
              {!user.active && <UserStatusBadge active={false} />}
            </span>
            {isCurrent && (
              <span className="text-xs font-normal text-ink-muted">Tú</span>
            )}
          </span>
        </span>
      </th>
      <td className="font-mono text-[13px] whitespace-nowrap text-ink-soft">
        @{user.username}
      </td>
      <td className="whitespace-nowrap text-ink-soft">{user.email}</td>
      <td className="py-2.5">
        <span className="flex items-center gap-3">
          <span className="flex flex-col gap-0.5">
            {/* `relative` evita que el texto oculto desborde la página. */}
            <span className="relative font-mono tracking-[0.1em] text-ink">
              <span aria-hidden="true">••••••••</span>
              <span className="sr-only">Contraseña oculta</span>
            </span>
            <PasswordStatus user={user} today={today} now={now} />
          </span>
          {canManage && (
            <button
              type="button"
              className="crm-btn crm-btn-secondary crm-btn-sm ml-auto whitespace-nowrap"
              aria-label={`Restablecer contraseña de ${name}`}
              disabled={!user.active}
              onClick={onResetPassword}
            >
              <ResetIcon />
              Restablecer
            </button>
          )}
        </span>
      </td>
      <td className="whitespace-nowrap">{role && <RoleBadge role={role} />}</td>
      <td className="py-2 pr-5 pl-2">
        <Link
          href={`/users/${user.id}`}
          className="crm-icon-btn"
          aria-label={`Editar a ${name}`}
        >
          <PencilIcon />
        </Link>
      </td>
    </tr>
  );
}

/** "Cambiada hace…", "Temporal, aún sin cambiar" o "Temporal, vencida". */
function PasswordStatus({
  user,
  today,
  now,
}: {
  user: User;
  today: string;
  now: number | null;
}) {
  const className = "text-xs whitespace-nowrap";
  if (!user.passwordTemporary) {
    return (
      <span className={`${className} text-ink-muted`}>
        Cambiada {formatPasswordAge(daysSince(today, user.passwordChangedAt))}
      </span>
    );
  }
  const expired =
    now !== null &&
    isTemporaryPasswordExpired(true, user.passwordChangedAt, new Date(now));
  return expired ? (
    <span className={`${className} text-danger`}>Temporal, vencida</span>
  ) : (
    <span className={`${className} text-warning`}>
      Temporal, aún sin cambiar
    </span>
  );
}
