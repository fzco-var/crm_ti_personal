import "server-only";
import { LOCK_MINUTES, MAX_FAILED_LOGINS } from "@/features/auth/constants";
import { decryptTotpSecret, hashBackupCode } from "@/features/auth/two-factor";
import type { LoginActionFailure } from "@/features/auth/types/auth";
import { db } from "@/lib/db";
import { findTotpStep } from "@/lib/totp";

// Bloqueo y comprobación de códigos, compartidos por el login
// (`features/auth/actions.ts`) y `/account` (`features/account/actions.ts`).

const MINUTE_MS = 60_000;

// ── Bloqueo ───────────────────────────────────────────────────────────────

/** `locked_until` posterior a `now`. */
export function isLocked(
  lockedUntil: Date | null,
  now: Date,
): lockedUntil is Date {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}

/** "Vuelve a intentarlo en N minutos.", con N redondeado hacia arriba. */
export function lockedError(lockedUntil: Date, now: Date): LoginActionFailure {
  const minutes = Math.max(
    1,
    Math.ceil((lockedUntil.getTime() - now.getTime()) / MINUTE_MS),
  );
  const unit = minutes === 1 ? "minuto" : "minutos";
  return {
    ok: false,
    error: `Demasiados intentos fallidos. Vuelve a intentarlo en ${minutes} ${unit}.`,
  };
}

/**
 * Suma un fallo de contraseña o código. Al llegar a MAX_FAILED_LOGINS,
 * bloquea la cuenta LOCK_MINUTES y pone el contador a 0, y devuelve
 * `locked_until`; si no bloquea, `null`.
 */
export async function registerFailure(userId: string, now: Date) {
  const { failed_login_count } = await db.users.update({
    where: { id_user: userId },
    data: { failed_login_count: { increment: 1 } },
    select: { failed_login_count: true },
  });
  if (failed_login_count < MAX_FAILED_LOGINS) return null;
  const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * MINUTE_MS);
  await db.users.update({
    where: { id_user: userId },
    data: { failed_login_count: 0, locked_until: lockedUntil },
    select: { id_user: true },
  });
  return lockedUntil;
}

/** Al entrar: el contador vuelve a 0 y se quita el bloqueo. */
export async function resetFailures(userId: string) {
  await db.users.update({
    where: { id_user: userId },
    data: { failed_login_count: 0, locked_until: null },
    select: { id_user: true },
  });
}

// ── Códigos ───────────────────────────────────────────────────────────────

/**
 * Busca el intervalo del código en el secreto del usuario y lo acepta solo si
 * es posterior a `totp_last_step`. La condición del `updateMany` hace que el
 * mismo código no sirva dos veces, tampoco en dos peticiones a la vez.
 */
export async function acceptTotpCode(
  userId: string,
  storedSecret: string,
  code: string,
  now: Date,
) {
  const step = findTotpStep(
    decryptTotpSecret(storedSecret),
    code,
    now.getTime(),
  );
  if (step === null) return false;
  const { count } = await db.users.updateMany({
    where: {
      id_user: userId,
      OR: [{ totp_last_step: null }, { totp_last_step: { lt: step } }],
    },
    data: { totp_last_step: step },
  });
  return count === 1;
}

/** Gasta el código de respaldo si existe y no se usó; si no, `false`. */
export async function spendBackupCode(userId: string, code: string, now: Date) {
  const { count } = await db.user_backup_code.updateMany({
    where: {
      id_user: userId,
      code_hash: hashBackupCode(code),
      used_at: null,
    },
    data: { used_at: now },
  });
  return count === 1;
}
