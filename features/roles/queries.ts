import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { requireSession } from "@/features/auth/session";
import { roleIdSchema } from "@/features/roles/schemas";
import type { PermissionKey, Role } from "@/features/roles/types/role";
import { sortPermissions } from "@/features/roles/utils";
import { db } from "@/lib/db";

// Lecturas de `rol` con sus `rol_permission`.

export const ROLE_SELECT = {
  id_rol: true,
  rol: true,
  intern_key: true,
  description: true,
  system: true,
  created_at: true,
  updated_at: true,
  rol_permission: { select: { permission: true } },
} satisfies Prisma.rolSelect;

type RoleRow = Prisma.rolGetPayload<{ select: typeof ROLE_SELECT }>;

/** Los permisos, sin repetidos y en el orden de la matriz; descarta claves desconocidas. */
export function toRole(row: RoleRow): Role {
  return {
    id: row.id_rol,
    key: row.intern_key,
    name: row.rol,
    description: row.description ?? "",
    system: row.system,
    permissions: sortPermissions(
      row.rol_permission.map(({ permission }) => permission as PermissionKey),
    ),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function listRoles(): Promise<Role[]> {
  await requireSession();
  const rows = await db.rol.findMany({
    select: ROLE_SELECT,
    orderBy: [{ created_at: "asc" }, { id_rol: "asc" }],
  });
  return rows.map(toRole);
}

/** `null` si el `id` no es un UUID, sin consultar la base, o si no existe. */
export const getRoleById = cache(async (id: string): Promise<Role | null> => {
  await requireSession();
  const parsed = roleIdSchema.safeParse(id);
  if (!parsed.success) return null;
  const row = await db.rol.findUnique({
    where: { id_rol: parsed.data },
    select: ROLE_SELECT,
  });
  return row ? toRole(row) : null;
});
