"use client";

import Link from "next/link";
import { PencilIcon, ResetIcon } from "@/components/icons";
import { RoleBadge } from "@/features/roles/components/role-badge";
import type { Role } from "@/features/roles/types/role";
import { UserStatusBadge } from "@/features/users/components/user-status-badge";
import type { User } from "@/features/users/types/user";
import {
  daysSince,
  formatPasswordAge,
  getFullName,
  getUserRole,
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
 * navegador. `sessionUserId` marca la cuenta propia ("Tú").
 */
export function UsersTable({
  users,
  roles,
  sessionUserId,
  today,
  onResetPassword,
}: {
  users: User[];
  roles: Role[];
  sessionUserId: string;
  today: string;
  onResetPassword: (user: User) => void;
}) {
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
          {users.map((user) => (
            <UserRow
              key={user.id}
              user={user}
              role={getUserRole(roles, user)}
              isCurrent={user.id === sessionUserId}
              today={today}
              onResetPassword={() => onResetPassword(user)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UserRow({
  user,
  role,
  isCurrent,
  today,
  onResetPassword,
}: {
  user: User;
  role: Role | undefined;
  isCurrent: boolean;
  today: string;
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
            <span
              className={`text-xs whitespace-nowrap ${
                user.passwordTemporary ? "text-warning" : "text-ink-muted"
              }`}
            >
              {user.passwordTemporary
                ? "Temporal, aún sin cambiar"
                : `Cambiada ${formatPasswordAge(daysSince(today, user.passwordChangedAt))}`}
            </span>
          </span>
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
