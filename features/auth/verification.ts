import "server-only";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import {
  GLOBAL_LOCK_MINUTES,
  GLOBAL_MAX_FAILED_LOGINS,
  IP_LIMIT,
  IP_WINDOW_MINUTES,
  MAX_FAILED_COUNT,
  RATE_LIMIT_CLEANUP_INTERVAL_MS,
  RATE_LIMIT_RETENTION_DAYS,
} from "@/features/auth/constants";
import { hashAttemptPair } from "@/features/auth/session";
import { decryptTotpSecret, hashBackupCode } from "@/features/auth/two-factor";
import type { LoginActionFailure } from "@/features/auth/types/auth";
import { getLockMinutes } from "@/features/auth/utils";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { findTotpStep } from "@/lib/totp";

// Bloqueo y comprobación de códigos, compartidos por el login
// (`features/auth/actions.ts`) y `/account` (`features/account/actions.ts`).

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// ── Reserva atómica del intento ─────────────────────────────────

/**
 * El resultado de las reservas anteriores(`reserveUserAttempt` y
 * `reserveUnknownEmailAttempt`). `ok: true` trae el contador ya escrito y el
 * `locked_until` que había antes, para deshacerla. `ok: false` con
 * `lockedUntil` es una cuenta bloqueada; con `null`, otra petición se
 * adelantó. Desaparece con ellas.
 */
type UserReservation =
  | { ok: true; count: number; previousLockedUntil: Date | null }
  | { ok: false; lockedUntil: Date | null };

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
): Promise<UserReservation> {
  const row = await db.users.findUnique({
    where: { id_user: userId },
    select: { failed_login_count: true, locked_until: true },
  });
  if (!row) return { ok: false, lockedUntil: null };
  if (isLocked(row.locked_until, now)) {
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
  return { ok: false, lockedUntil: isLocked(locked, now) ? locked : null };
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
): Promise<UserReservation> {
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

  if (isLocked(row.locked_until, now)) {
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
  return { ok: false, lockedUntil: isLocked(locked, now) ? locked : null };
}

// ── Reserva por par cuenta + IP y tope global ─────────

/** De quién es el intento: una cuenta o un correo sin cuenta. */
export type AttemptSubject =
  { kind: "user"; userId: string } | { kind: "email"; emailHash: string };

/**
 * Un contador de fallos con su bloqueo: el de `users` (el tope global de una
 * cuenta) o una fila de `login_rate_limit` (`pair:<hmac>`, o `email:<hmac>`
 * como tope global de un correo sin cuenta).
 */
type RowCounter = { kind: "row"; key: string };
type Counter = { kind: "user"; userId: string } | RowCounter;

/** Lo que guarda un contador: fallos seguidos y bloqueo. */
interface CounterValue {
  count: number;
  lockedUntil: Date | null;
}

/**
 * Lo necesario para deshacer la reserva de un contador: lo que había antes y
 * lo que dejó escrito la reserva. `created` si la reserva creó la fila.
 */
interface CounterSnapshot {
  created: boolean;
  previous: CounterValue;
  stored: CounterValue;
}

/**
 * ok: true trae el bloqueo que dejó puesto esta reserva (el del par, el global
 * o el más tardío de los dos; null si ninguno) y lo necesario para deshacerla.
 * ok: false con lockedUntil es un bloqueo vigente; con null, otra petición se
 * adelantó.
 */
export type Reservation =
  | {
      ok: true;
      lockedUntil: Date | null;
      pair: CounterSnapshot;
      global: CounterSnapshot;
    }
  | { ok: false; lockedUntil: Date | null };

/** La reserva de un solo contador. */
type CounterReservation =
  | { ok: true; lockedUntil: Date | null; snapshot: CounterSnapshot }
  | { ok: false; lockedUntil: Date | null };

/** `user:<id_user>` o `email:<hmac del correo>`: el sujeto de la clave del par. */
function getSubjectKey(subject: AttemptSubject) {
  return subject.kind === "user"
    ? `user:${subject.userId}`
    : `email:${subject.emailHash}`;
}

/** La fila `pair:<hmac>` del sujeto con esa IP. */
function getPairCounter(
  subject: AttemptSubject,
  ip: string | null,
): RowCounter {
  return {
    kind: "row",
    key: `pair:${hashAttemptPair(getSubjectKey(subject), ip)}`,
  };
}

/** El tope global: `users` para una cuenta, `email:<hmac>` sin cuenta. */
function getGlobalCounter(subject: AttemptSubject): Counter {
  return subject.kind === "user"
    ? { kind: "user", userId: subject.userId }
    : { kind: "row", key: `email:${subject.emailHash}` };
}

/** Espera creciente del par: el fallo `current + 1`, con su bloqueo si toca. */
function getNextPairValue(current: number, now: Date): CounterValue {
  const minutes = getLockMinutes(current + 1);
  return {
    count: Math.min(current + 1, MAX_FAILED_COUNT),
    lockedUntil:
      minutes > 0 ? new Date(now.getTime() + minutes * MINUTE_MS) : null,
  };
}

/**
 * Tope global: el fallo número GLOBAL_MAX_FAILED_LOGINS seguido bloquea
 * GLOBAL_LOCK_MINUTES y reinicia el contador. Con `>=`, un contador que ya
 * pasaba de 50 (del bloqueo anterior al SPEC 30) también bloquea.
 */
function getNextGlobalValue(current: number, now: Date): CounterValue {
  if (current + 1 >= GLOBAL_MAX_FAILED_LOGINS) {
    return {
      count: 0,
      lockedUntil: new Date(now.getTime() + GLOBAL_LOCK_MINUTES * MINUTE_MS),
    };
  }
  return { count: current + 1, lockedUntil: null };
}

async function readCounter(counter: Counter): Promise<CounterValue | null> {
  const select = { failed_login_count: true, locked_until: true } as const;
  const row =
    counter.kind === "user"
      ? await db.users.findUnique({
          where: { id_user: counter.userId },
          select,
        })
      : await db.login_rate_limit.findUnique({
          where: { key: counter.key },
          select,
        });
  return row
    ? { count: row.failed_login_count, lockedUntil: row.locked_until }
    : null;
}

/** Condición de un `updateMany` sobre un contador. */
interface CounterWhere {
  failed_login_count: number;
  locked_until?: Date | null;
  OR?: ReturnType<typeof notLockedAt>;
}

/**
 * `updateMany` del contador condicionado a `where` (compare-and-swap):
 * `true` si escribió la fila. En `login_rate_limit` escribe también
 * `updated_at`, para que la limpieza no la borre.
 */
async function writeCounter(
  counter: Counter,
  where: CounterWhere,
  value: { count: number; lockedUntil?: Date | null },
  now: Date,
): Promise<boolean> {
  const data = {
    failed_login_count: value.count,
    ...(value.lockedUntil !== undefined
      ? { locked_until: value.lockedUntil }
      : {}),
  };
  const { count } =
    counter.kind === "user"
      ? await db.users.updateMany({
          where: { id_user: counter.userId, ...where },
          data,
        })
      : await db.login_rate_limit.updateMany({
          where: { key: counter.key, ...where },
          data: { ...data, updated_at: now },
        });
  return count === 1;
}

/**
 * Reserva un fallo en un contador: si no existe la fila de
 * `login_rate_limit`, la crea con el fallo ya contado; con un bloqueo
 * vigente, no escribe; si no, un `updateMany` condicionado al contador leído
 * y a no tener bloqueo vigente escribe `next(contador)`. Si otra petición se
 * adelantó (o `P2002` al crear), o la cuenta ya no existe,
 * `{ ok: false, lockedUntil: null }`.
 */
async function reserveCounter(
  counter: Counter,
  now: Date,
  next: (current: number, now: Date) => CounterValue,
): Promise<CounterReservation> {
  const row = await readCounter(counter);

  if (!row) {
    if (counter.kind === "user") return { ok: false, lockedUntil: null };
    const value = next(0, now);
    try {
      await db.login_rate_limit.create({
        data: {
          key: counter.key,
          failed_login_count: value.count,
          locked_until: value.lockedUntil,
          updated_at: now,
        },
        select: { id_rate_limit: true },
      });
    } catch (error) {
      // Otra petición creó la fila a la vez: se adelantó.
      if (isUniqueViolation(error)) return { ok: false, lockedUntil: null };
      throw error;
    }
    return {
      ok: true,
      lockedUntil: value.lockedUntil,
      snapshot: {
        created: true,
        previous: { count: 0, lockedUntil: null },
        stored: value,
      },
    };
  }

  if (isLocked(row.lockedUntil, now)) {
    return { ok: false, lockedUntil: row.lockedUntil };
  }

  const value = next(row.count, now);
  const written = await writeCounter(
    counter,
    { failed_login_count: row.count, OR: notLockedAt(now) },
    // Sin bloqueo nuevo, locked_until se queda como estaba (vencido o nulo).
    value.lockedUntil ? value : { count: value.count },
    now,
  );
  if (!written) return { ok: false, lockedUntil: null };
  return {
    ok: true,
    lockedUntil: value.lockedUntil,
    snapshot: {
      created: false,
      previous: row,
      stored: {
        count: value.count,
        lockedUntil: value.lockedUntil ?? row.lockedUntil,
      },
    },
  };
}

/**
 * Vuelve un contador a lo que tenía antes de la reserva, condicionado a lo que
 * dejó escrito: si otra petición lo cambió, no lo toca. Una fila que creó la
 * reserva se borra.
 */
async function undoCounter(
  counter: Counter,
  snapshot: CounterSnapshot,
  now: Date,
): Promise<void> {
  const where = {
    failed_login_count: snapshot.stored.count,
    locked_until: snapshot.stored.lockedUntil,
  };
  if (snapshot.created && counter.kind === "row") {
    await db.login_rate_limit.deleteMany({
      where: { key: counter.key, ...where },
    });
    return;
  }
  await writeCounter(counter, where, snapshot.previous, now);
}

/** El más tardío de dos bloqueos, o `null` si no hay ninguno. */
function getLatestLock(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

/**
 * Cuenta el intento como fallo ANTES de comparar la contraseña o el código,
 * en dos pasos: el par cuenta (o correo sin cuenta) + IP, con la espera
 * creciente, y el tope global de la cuenta (o de la fila `email:`), con
 * GLOBAL_MAX_FAILED_LOGINS. Si el global está bloqueado o falla, deshace el
 * par. Cada paso es un compare-and-swap: con muchas peticiones a la vez, como
 * mucho una por valor del contador llega a comparar.
 */
export async function reserveAttempt(
  subject: AttemptSubject,
  ip: string | null,
  now: Date,
): Promise<Reservation> {
  const pairCounter = getPairCounter(subject, ip);
  const pair = await reserveCounter(pairCounter, now, getNextPairValue);
  if (!pair.ok) return pair;

  const global = await reserveCounter(
    getGlobalCounter(subject),
    now,
    getNextGlobalValue,
  );
  if (!global.ok) {
    await undoCounter(pairCounter, pair.snapshot, now);
    return global;
  }

  return {
    ok: true,
    lockedUntil: getLatestLock(pair.lockedUntil, global.lockedUntil),
    pair: pair.snapshot,
    global: global.snapshot,
  };
}

/**
 * Deshace la reserva de una contraseña correcta que lleva al paso 3 o a
 * `/login/setup`: vuelve el par y el global a su contador y su bloqueo de
 * antes, cada uno condicionado a lo que escribió la reserva.
 */
export async function undoReservation(
  subject: AttemptSubject,
  ip: string | null,
  reservation: Reservation & { ok: true },
): Promise<void> {
  const now = new Date();
  await undoCounter(getPairCounter(subject, ip), reservation.pair, now);
  await undoCounter(getGlobalCounter(subject), reservation.global, now);
}

/**
 * El bloqueo vigente más tardío del par y del global, o `null`, sin
 * escribir. Lo usa `skipTwoFactorSetup`.
 */
export async function getAttemptLock(
  subject: AttemptSubject,
  ip: string | null,
  now: Date,
): Promise<Date | null> {
  const [pair, global] = await Promise.all([
    readCounter(getPairCounter(subject, ip)),
    readCounter(getGlobalCounter(subject)),
  ]);
  const pairLock =
    pair && isLocked(pair.lockedUntil, now) ? pair.lockedUntil : null;
  const globalLock =
    global && isLocked(global.lockedUntil, now) ? global.lockedUntil : null;
  return getLatestLock(pairLock, globalLock);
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
 * acción, y luego limpia `login_rate_limit` (`cleanupRateLimits`). Devuelve
 * `null` si se permite o, con más de IP_LIMIT peticiones en la ventana, la
 * hora en que acaba. Si dos peticiones crean la fila a la vez (`P2002`), se
 * reintenta una vez.
 */
export async function consumeIpAttempt(
  ip: string | null,
  now: Date,
): Promise<Date | null> {
  const key = `ip:${ip ?? "unknown"}`;
  let windowEnd: Date | null;
  try {
    windowEnd = await consumeIpAttemptOnce(key, now);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    windowEnd = await consumeIpAttemptOnce(key, now);
  }
  await cleanupRateLimits(now);
  return windowEnd;
}

// ── Limpieza de login_rate_limit ────────────────────────────────

// Última limpieza de este proceso (ms desde la época); null si nunca.
let lastCleanupAt: number | null = null;

/**
 * Borra las filas de `login_rate_limit` sin cambios en RATE_LIMIT_RETENTION_DAYS
 * y sin bloqueo vigente, como mucho una vez cada
 * RATE_LIMIT_CLEANUP_INTERVAL_MS por proceso (la hora se escribe antes de
 * borrar). Si el borrado falla, lo registra y sigue: nunca hace fallar el
 * login.
 */
async function cleanupRateLimits(now: Date): Promise<void> {
  if (
    lastCleanupAt !== null &&
    now.getTime() - lastCleanupAt < RATE_LIMIT_CLEANUP_INTERVAL_MS
  ) {
    return;
  }
  lastCleanupAt = now.getTime();
  try {
    await db.login_rate_limit.deleteMany({
      where: {
        updated_at: {
          lt: new Date(now.getTime() - RATE_LIMIT_RETENTION_DAYS * DAY_MS),
        },
        OR: notLockedAt(now),
      },
    });
  } catch (error) {
    const detail =
      error instanceof Prisma.PrismaClientKnownRequestError
        ? `Prisma ${error.code}`
        : error instanceof Error
          ? error.name
          : typeof error;
    console.error(`[auth] limpieza de login_rate_limit falló: ${detail}`);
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

/** "N minutos" hasta `until`, con N redondeado hacia arriba y mínimo 1. */
function formatMinutesUntil(until: Date, now: Date) {
  const minutes = Math.max(
    1,
    Math.ceil((until.getTime() - now.getTime()) / MINUTE_MS),
  );
  return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

/** "Vuelve a intentarlo en N minutos.", con N redondeado hacia arriba. */
export function lockedError(lockedUntil: Date, now: Date): LoginActionFailure {
  return {
    ok: false,
    error: `Demasiados intentos fallidos. Vuelve a intentarlo en ${formatMinutesUntil(lockedUntil, now)}.`,
  };
}

/** El límite por IP: hasta que acabe la ventana, sin consultar la cuenta. */
export function ipLimitError(windowEnd: Date, now: Date): LoginActionFailure {
  return {
    ok: false,
    error: `Demasiados intentos desde tu conexión. Vuelve a intentarlo en ${formatMinutesUntil(windowEnd, now)}.`,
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
 * Al acertar: el contador global de la cuenta vuelve a 0, se quita su bloqueo
 * y se borra la fila del par de esa cuenta con esa IP. Las filas de par de
 * otras IP se quedan: un acierto de la víctima no desbloquea al atacante.
 * Sin `ip`, solo reinicia el global.
 */
export async function resetFailures(userId: string, ip?: string | null) {
  await db.users.update({
    where: { id_user: userId },
    data: { failed_login_count: 0, locked_until: null },
    select: { id_user: true },
  });
  if (ip === undefined) return;
  const { key } = getPairCounter({ kind: "user", userId }, ip);
  await db.login_rate_limit.deleteMany({ where: { key } });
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
