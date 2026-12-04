import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { requireSession } from "@/features/auth/session";
import type { RoleUser } from "@/features/roles/types/role";
import { userIdSchema } from "@/features/users/schemas";
import type { User } from "@/features/users/types/user";
import { db } from "@/lib/db";

// Lecturas de `users`. Nunca leen `password`.

export const USER_SELECT = {
  id_user: true,
  first_name: true,
  last_name: true,
  user_name: true,
  email: true,
  id_rol: true,
  active: true,
  password_temporary: true,
  password_changed_at: true,
  two_factor_active: true,
  created_at: true,
  last_access_at: true,
  // Códigos de respaldo sin usar: "Quedan N de 10" en /users/[id].
  _count: {
    select: { user_backup_code: { where: { used_at: null } } },
  },
} satisfies Prisma.usersSelect;

type UserRow = Prisma.usersGetPayload<{ select: typeof USER_SELECT }>;

const USER_ORDER: Prisma.usersOrderByWithRelationInput[] = [
  { created_at: "asc" },
  { id_user: "asc" },
];

export function toUser(row: UserRow): User {
  return {
    id: row.id_user,
    firstName: row.first_name,
    lastName: row.last_name,
    username: row.user_name,
    email: row.email,
    roleId: row.id_rol ?? "",
    active: row.active,
    passwordTemporary: row.password_temporary,
    passwordChangedAt: row.password_changed_at.toISOString(),
    twoFactorActive: row.two_factor_active,
    backupCodesRemaining: row._count.user_backup_code,
    // `created_at` tiene valor por defecto; null solo en filas antiguas.
    createdAt: (row.created_at ?? row.password_changed_at).toISOString(),
    lastAccessAt: row.last_access_at?.toISOString() ?? null,
  };
}

export async function listUsers(): Promise<User[]> {
  await requireSession();
  const rows = await db.users.findMany({
    select: USER_SELECT,
    orderBy: USER_ORDER,
  });
  return rows.map(toUser);
}

/** Usuarios para `/roles`, en el mismo orden que `listUsers`. */
export async function listRoleUsers(): Promise<RoleUser[]> {
  await requireSession();
  const rows = await db.users.findMany({
    select: {
      id_user: true,
      first_name: true,
      last_name: true,
      user_name: true,
      id_rol: true,
      active: true,
    },
    orderBy: USER_ORDER,
  });
  return rows.map((row) => ({
    id: row.id_user,
    firstName: row.first_name,
    lastName: row.last_name,
    username: row.user_name,
    roleId: row.id_rol ?? "",
    active: row.active,
  }));
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getUserById = cache(async (id: string): Promise<User | null> => {
  await requireSession();
  const parsed = userIdSchema.safeParse(id);
  if (!parsed.success) return null;
  const row = await db.users.findUnique({
    where: { id_user: parsed.data },
    select: USER_SELECT,
  });
  return row ? toUser(row) : null;
});
