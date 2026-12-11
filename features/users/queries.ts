import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { getTrustedTokenHash, requireSession } from "@/features/auth/session";
import type { RoleUser } from "@/features/roles/types/role";
import { getSecurityPolicy } from "@/features/settings/queries";
import { userIdSchema } from "@/features/users/schemas";
import type {
  TrustedDevice,
  User,
  UserSession,
} from "@/features/users/types/user";
import { getDeviceLabel } from "@/features/users/utils";
import { db } from "@/lib/db";

// Lecturas de `users` y de sus sesiones. Nunca leen `password` ni
// `token_hash`.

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

/**
 * Las sesiones vigentes del usuario (no vencidas ni inactivas más allá del
 * plazo de `/settings`), de la más reciente a la más antigua. `[]` si el `id`
 * no es un UUID, sin consultar la base. Nunca lee `token_hash`.
 */
export async function listUserSessions(userId: string): Promise<UserSession[]> {
  const session = await requireSession();
  const parsed = userIdSchema.safeParse(userId);
  if (!parsed.success) return [];
  const { idleTimeoutMinutes } = await getSecurityPolicy();
  const now = Date.now();
  const rows = await db.session.findMany({
    where: {
      id_user: parsed.data,
      expires_at: { gt: new Date(now) },
      last_seen_at: { gt: new Date(now - idleTimeoutMinutes * 60_000) },
    },
    select: {
      id_session: true,
      ip: true,
      user_agent: true,
      created_at: true,
      last_seen_at: true,
    },
    orderBy: [{ last_seen_at: "desc" }, { id_session: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id_session,
    device: getDeviceLabel(row.user_agent),
    ip: row.ip ?? "",
    createdAt: row.created_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
    isCurrent: row.id_session === session.sessionId,
  }));
}

/**
 * Los dispositivos de confianza vigentes (`expires_at > now`) del usuario, del
 * más reciente al más antiguo. `[]` si el `id` no es un UUID, sin consultar la
 * base. `isCurrent` compara con el token de `crm_trusted` de este navegador;
 * nunca devuelve `token_hash`.
 */
export async function listTrustedDevices(
  userId: string,
): Promise<TrustedDevice[]> {
  await requireSession();
  const parsed = userIdSchema.safeParse(userId);
  if (!parsed.success) return [];
  const [rows, currentHash] = await Promise.all([
    db.trusted_device.findMany({
      where: { id_user: parsed.data, expires_at: { gt: new Date() } },
      select: {
        id_trusted_device: true,
        token_hash: true,
        ip: true,
        user_agent: true,
        created_at: true,
        last_used_at: true,
        expires_at: true,
      },
      orderBy: [{ created_at: "desc" }, { id_trusted_device: "asc" }],
    }),
    getTrustedTokenHash(parsed.data),
  ]);
  return rows.map((row) => ({
    id: row.id_trusted_device,
    device: getDeviceLabel(row.user_agent),
    ip: row.ip ?? "",
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    isCurrent: currentHash !== null && row.token_hash === currentHash,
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
