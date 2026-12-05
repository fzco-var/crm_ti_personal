import "server-only";

import type { Account } from "@/features/account/types/account";
import { requireSession } from "@/features/auth/session";
import { db } from "@/lib/db";

/**
 * El usuario de la sesión para `/account`. Nunca lee `password` ni
 * `totp_secret`; de `totp_pending_secret` solo devuelve si es nulo. Si el
 * usuario ya no existe, lanza: lo recoge `app/account/error.tsx`.
 */
export async function getAccount(): Promise<Account> {
  const session = await requireSession();
  const row = await db.users.findUnique({
    where: { id_user: session.userId },
    select: {
      first_name: true,
      last_name: true,
      email: true,
      rol: { select: { rol: true } },
      password_temporary: true,
      password_changed_at: true,
      two_factor_active: true,
      totp_pending_secret: true,
      _count: {
        select: { user_backup_code: { where: { used_at: null } } },
      },
    },
  });
  if (!row) throw new Error("Account not found");
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    roleName: row.rol?.rol ?? "",
    passwordTemporary: row.password_temporary,
    passwordChangedAt: row.password_changed_at.toISOString(),
    twoFactorActive: row.two_factor_active,
    backupCodesRemaining: row._count.user_backup_code,
    twoFactorChangePending: row.totp_pending_secret !== null,
  };
}
