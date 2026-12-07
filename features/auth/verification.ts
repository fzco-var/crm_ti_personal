import "server-only";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import {
  IP_LIMIT,
  IP_WINDOW_MINUTES,
  LOCK_MINUTES,
  MAX_FAILED_COUNT,
  MAX_FAILED_LOGINS,
} from "@/features/auth/constants";
import { decryptTotpSecret, hashBackupCode } from "@/features/auth/two-factor";
import type { LoginActionFailure } from "@/features/auth/types/auth";
import { getLockMinutes } from "@/features/auth/utils";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { findTotpStep } from "@/lib/totp";

// Bloqueo y comprobación de códigos, compartidos por el login
// (`features/auth/actions.ts`) y `/account` (`features/account/actions.ts`).

const MINUTE_MS = 60_000;

// ── Reserva atómica del intento ─────────────────────────────────

/**
 * El resultado de reservar un intento. `ok: true` trae el contador ya
 * escrito y el `locked_until` que había antes, para deshacerla. `ok: false`
 * con `lockedUntil` es una cuenta bloqueada; con `null`, otra petición se
 * adelantó.
 */
export type Reservation =
  | { ok: true; count: number; previousLockedUntil: Date | null }
  | { ok: false; lockedUntil: Date | null };

/** El bloqueo `locked_until` sigue vigente en `now`. */
function isLockedAt(lockedUntil: Date | null, now: Date): lockedUntil is Date {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}

/** El contador y el bloqueo que deja el fallo número `current + 1`. */
function getReservedFailure(current: number, now: Date) {
  const failedCount = Math.min(current + 1, MAX_FAILED_COUNT);
  const minutes = getLockMinutes(current + 1);
  return {
    failedCount,
    lockedUntil:
      minutes > 0 ? new Date(now.getTime() + minutes * MINUTE_MS) : undefined,
  };
}

/** La condición del compare-and-swap: sin bloqueo vigente en `now`. */
function notLockedAt(now: Date) {
  return [{ locked_until: null }, { locked_until: { lte: now } }];
}

/**
 * Cuenta el intento como fallo ANTES de comparar la contraseña o el código:
 * un `updateMany` condicionado al contador leído (compare-and-swap) y a que
 * no haya bloqueo vigente. Si el fallo toca bloqueo, lo pone ya. Así, con
 * muchas peticiones a la vez, como mucho una por valor del contador llega a
 * comparar.
 */
export async function reserveUserAttempt(
  userId: string,
  now: Date,
): Promise<Reservation> {
  const row = await db.users.findUnique({
    where: { id_user: userId },
    select: { failed_login_count: true, locked_until: true },
  });
  if (!row) return { ok: false, lockedUntil: null };
  if (isLockedAt(row.locked_until, now)) {
    return { ok: false, lockedUntil: row.locked_until };
  }

  const { failedCount, lockedUntil } = getReservedFailure(
    row.failed_login_count,
    now,
  );
  const { count } = await db.users.updateMany({
    where: {
      id_user: userId,
      failed_login_count: row.failed_login_count,
      OR: notLockedAt(now),
    },
    data: {
      failed_login_count: failedCount,
      ...(lockedUntil ? { locked_until: lockedUntil } : {}),
    },
  });
  if (count === 1) {
    return {
      ok: true,
      count: failedCount,
      previousLockedUntil: row.locked_until,
    };
  }

  // Otra petición se adelantó: bloqueada o no, esta no compara.
  const current = await db.users.findUnique({
    where: { id_user: userId },
    select: { locked_until: true },
  });
  const locked = current?.locked_until ?? null;
  return { ok: false, lockedUntil: isLockedAt(locked, now) ? locked : null };
}

/**
 * Deshace la reserva de una contraseña correcta que lleva al paso 3 o a
 * `/login/setup`: vuelve al contador y al bloqueo de antes, solo si nadie
 * cambió el contador desde la reserva.
 */
export async function undoUserReservation(
  userId: string,
  reservation: { count: number; previousLockedUntil: Date | null },
): Promise<void> {
  await db.users.updateMany({
    where: { id_user: userId, failed_login_count: reservation.count },
    data: {
      failed_login_count: Math.max(0, reservation.count - 1),
      locked_until: reservation.previousLockedUntil,
    },
  });
}

/** `P2002`: dos peticiones crearon la misma clave a la vez. */
function isUniqueViolation(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/**
 * La reserva de `reserveUserAttempt` para un correo sin cuenta, sobre la fila
 * `email:<hmac>` de `login_rate_limit` (la crea si no existe), con el mismo
 * contador y la misma espera que una cuenta real.
 */
export async function reserveUnknownEmailAttempt(
  emailHash: string,
  now: Date,
): Promise<Reservation> {
  const key = `email:${emailHash}`;
  const row = await db.login_rate_limit.findUnique({
    where: { key },
    select: { failed_login_count: true, locked_until: true },
  });

  if (!row) {
    const { failedCount, lockedUntil } = getReservedFailure(0, now);
    try {
      await db.login_rate_limit.create({
        data: {
          key,
          failed_login_count: failedCount,
          locked_until: lockedUntil ?? null,
          updated_at: now,
        },
        select: { id_rate_limit: true },
      });
      return { ok: true, count: failedCount, previousLockedUntil: null };
    } catch (error) {
      // Otra petición creó la fila a la vez: se adelantó.
      if (isUniqueViolation(error)) return { ok: false, lockedUntil: null };
      throw error;
    }
  }

  if (isLockedAt(row.locked_until, now)) {
    return { ok: false, lockedUntil: row.locked_until };
  }

  const { failedCount, lockedUntil } = getReservedFailure(
    row.failed_login_count,
    now,
  );
  const { count } = await db.login_rate_limit.updateMany({
    where: {
      key,
      failed_login_count: row.failed_login_count,
      OR: notLockedAt(now),
    },
    data: {
      failed_login_count: failedCount,
      updated_at: now,
      ...(lockedUntil ? { locked_until: lockedUntil } : {}),
    },
  });
  if (count === 1) {
    return {
      ok: true,
      count: failedCount,
      previousLockedUntil: row.locked_until,
    };
  }

  const current = await db.login_rate_limit.findUnique({
    where: { key },
    select: { locked_until: true },
  });
  const locked = current?.locked_until ?? null;
  return { ok: false, lockedUntil: isLockedAt(locked, now) ? locked : null };
}

// ── Límite por IP ───────────────────────────────────────────────

function getWindowEnd(windowStart: Date) {
  return new Date(windowStart.getTime() + IP_WINDOW_MINUTES * MINUTE_MS);
}

async function consumeIpAttemptOnce(key: string, now: Date) {
  const row = await db.login_rate_limit.findUnique({
    where: { key },
    select: { window_start: true },
  });

  if (!row) {
    await db.login_rate_limit.create({
      data: { key, window_start: now, count: 1, updated_at: now },
      select: { id_rate_limit: true },
    });
    return null;
  }

  // Ventana fija: al vencer, la siguiente petición la reinicia con count = 1.
  if (getWindowEnd(row.window_start).getTime() <= now.getTime()) {
    const { count } = await db.login_rate_limit.updateMany({
      where: { key, window_start: row.window_start },
      data: { window_start: now, count: 1, updated_at: now },
    });
    if (count === 1) return null;
    // Otra petición la reinició antes: esta suma en la ventana nueva.
  }

  const updated = await db.login_rate_limit.update({
    where: { key },
    data: { count: { increment: 1 }, updated_at: now },
    select: { count: true, window_start: true },
  });
  return updated.count > IP_LIMIT ? getWindowEnd(updated.window_start) : null;
}

/**
 * Suma 1 a la IP (`"ip:<ip>"`, o `"ip:unknown"` sin IP), acierte o no la
 * acción. Devuelve `null` si se permite o, con más de IP_LIMIT peticiones en
 * la ventana, la hora en que acaba. Si dos peticiones crean la fila a la vez
 * (`P2002`), se reintenta una vez.
 */
export async function consumeIpAttempt(
  ip: string | null,
  now: Date,
): Promise<Date | null> {
  const key = `ip:${ip ?? "unknown"}`;
  try {
    return await consumeIpAttemptOnce(key, now);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return consumeIpAttemptOnce(key, now);
  }
}

// ── Hash ficticio ───────────────────────────────────────────────

let dummyPasswordHash: Promise<string> | null = null;

/**
 * El hash scrypt de una contraseña aleatoria, calculado una vez por proceso.
 * Los correos sin cuenta se comparan contra él, para que la respuesta tarde
 * lo mismo que con una cuenta real.
 */
export async function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHash) {
    dummyPasswordHash = hashPassword(randomBytes(32).toString("base64url"));
    // Si falla, la siguiente llamada lo vuelve a intentar.
    dummyPasswordHash.catch(() => {
      dummyPasswordHash = null;
    });
  }
  return dummyPasswordHash;
}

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
 * El bloqueo que dejó puesto una reserva, si el fallo reservado lo tocaba
 * (el quinto y los siguientes); si no, `null`. Tras un fallo, la acción
 * responde `lockedError` con él en vez de su error normal.
 */
export function getReservedLock(count: number, now: Date): Date | null {
  const minutes = getLockMinutes(count);
  return minutes > 0 ? new Date(now.getTime() + minutes * MINUTE_MS) : null;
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
