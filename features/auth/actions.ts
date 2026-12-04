"use server";

import { Prisma } from "@prisma/client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  LOCK_MINUTES,
  MAX_FAILED_LOGINS,
  SESSION_COOKIE,
  SESSION_TOUCH_INTERVAL_MS,
} from "@/features/auth/constants";
import {
  clearPendingLogin,
  createSession,
  deleteSession,
  getSafeNext,
  isAuthSecretConfigured,
  readPendingLogin,
  readTrustedDevices,
  requireActionSession,
  trustDevice,
  writePendingLogin,
} from "@/features/auth/session";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateBackupCodes,
  hashBackupCode,
  isTotpKeyConfigured,
} from "@/features/auth/two-factor";
import type {
  CodeMode,
  LoginActionFailure,
  LoginActionResult,
  SetupActionResult,
} from "@/features/auth/types/auth";
import {
  getCodeFormatError,
  getNextLoginStep,
  isValidEmailFormat,
  WRONG_CODE_ERRORS,
} from "@/features/auth/utils";
import { getSecurityPolicy } from "@/features/settings/queries";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { findTotpStep, generateTotpSecret } from "@/lib/totp";

// Acciones del login (SPEC 21 y SPEC 22). No llaman a requireActionSession,
// porque se usan sin sesión, salvo touchSession.

const MAX_EMAIL_LENGTH = 255;
const MAX_PASSWORD_LENGTH = 1024;
const MAX_CODE_LENGTH = 20;
const MINUTE_MS = 60_000;
const GENERIC_ERROR = "No pudimos iniciar sesión. Inténtalo de nuevo.";
const INACTIVE_ERROR =
  "Esta cuenta está desactivada. Pide a un administrador que la reactive.";
const WRONG_PASSWORD_ERROR =
  "La contraseña no coincide. Revisa si tienes Bloq Mayús activado.";
const SETUP_REQUIRED_ERROR = "La verificación en dos pasos es obligatoria.";
const LOGIN_EXPIRED: LoginActionFailure = {
  ok: false,
  error: "Tu inicio de sesión caducó. Empieza de nuevo.",
  expired: true,
};

/** Sin el correo, la contraseña, los valores ni la URL de la base. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[auth] ${action} falló: ${detail}`);
}

// ── Bloqueo ───────────────────────────────────────────────────────────────

/** `locked_until` posterior a `now`. */
function isLocked(lockedUntil: Date | null, now: Date): lockedUntil is Date {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}

/** "Vuelve a intentarlo en N minutos.", con N redondeado hacia arriba. */
function lockedError(lockedUntil: Date, now: Date): LoginActionFailure {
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
async function registerFailure(userId: string, now: Date) {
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
async function resetFailures(userId: string) {
  await db.users.update({
    where: { id_user: userId },
    data: { failed_login_count: 0, locked_until: null },
    select: { id_user: true },
  });
}

/** Sin `AUTH_SECRET` no se pueden firmar las cookies del login. */
function missingSecret(): LoginActionFailure | null {
  if (isAuthSecretConfigured()) return null;
  console.error("[auth] AUTH_SECRET no está definida");
  return { ok: false, error: GENERIC_ERROR };
}

/** Sin `TOTP_ENCRYPTION_KEY` no se puede cifrar ni descifrar el secreto TOTP. */
function missingTotpKey(): LoginActionFailure | null {
  if (isTotpKeyConfigured()) return null;
  console.error("[auth] TOTP_ENCRYPTION_KEY no está definida");
  return { ok: false, error: GENERIC_ERROR };
}

// ── Paso 1 ────────────────────────────────────────────────────────────────

/**
 * Busca la cuenta sin distinguir mayúsculas. Si existe y está activa, escribe
 * `crm_login` con `step: "password"` y `next`.
 */
export async function startLogin(input: {
  email: unknown;
  next: unknown;
}): Promise<LoginActionResult> {
  const email = typeof input.email === "string" ? input.email.trim() : "";
  if (!email) return { ok: false, error: "Escribe tu correo." };
  if (email.length > MAX_EMAIL_LENGTH || !isValidEmailFormat(email)) {
    return {
      ok: false,
      error: "Escribe un correo válido, como nombre@empresa.cl.",
    };
  }

  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  try {
    const user = await db.users.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id_user: true, active: true },
    });
    if (!user) {
      return { ok: false, error: "No encontramos una cuenta con ese correo." };
    }
    if (!user.active) return { ok: false, error: INACTIVE_ERROR };
    await writePendingLogin({
      userId: user.id_user,
      step: "password",
      next: getSafeNext(input.next),
    });
    return { ok: true };
  } catch (error) {
    logError("startLogin", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

// ── Paso 2 ────────────────────────────────────────────────────────────────

/**
 * Relee `crm_login` y el usuario y compara con `verifyPassword`. Según
 * `getNextLoginStep`: con `"session"`, crea la sesión, borra `crm_login` y
 * redirige a `next`; con `"code"`, escribe `crm_login` con `step: "code"`; con
 * `"setup"`, genera y guarda cifrado el secreto TOTP si el usuario no tiene
 * uno y escribe `crm_login` con `step: "setup"`. Devuelve el paso al que ir.
 */
export async function submitPassword(input: {
  password: unknown;
}): Promise<LoginActionResult> {
  const password = typeof input.password === "string" ? input.password : "";
  if (!password) return { ok: false, error: "Escribe tu contraseña." };

  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  let next: string;
  try {
    const pending = await readPendingLogin();
    if (!pending) return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        password: true,
        active: true,
        two_factor_active: true,
        two_factor_reset_at: true,
        totp_secret: true,
        locked_until: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    // Bloqueada, no compara la contraseña.
    const now = new Date();
    if (isLocked(user.locked_until, now)) {
      return lockedError(user.locked_until, now);
    }

    // Una contraseña desmesurada no llega a scrypt.
    const matches =
      password.length <= MAX_PASSWORD_LENGTH &&
      (await verifyPassword(password, user.password));
    if (!matches) {
      const lockedUntil = await registerFailure(user.id_user, now);
      return lockedUntil
        ? lockedError(lockedUntil, now)
        : { ok: false, error: WRONG_PASSWORD_ERROR };
    }

    const step = getNextLoginStep(
      {
        id: user.id_user,
        twoFactorActive: user.two_factor_active,
        twoFactorResetAt: user.two_factor_reset_at?.toISOString() ?? null,
      },
      await readTrustedDevices(),
      now,
    );

    // Con "setup" o "code", el contador se conserva: lo reinicia el código.
    if (step === "setup") {
      const noKey = missingTotpKey();
      if (noKey) return noKey;
      // Sin secreto, genera uno; con uno sin confirmar, lo reutiliza. La
      // condición evita pisar el de otra pestaña que se adelantó.
      if (!user.totp_secret) {
        await db.users.updateMany({
          where: { id_user: user.id_user, totp_secret: null },
          data: {
            totp_secret: encryptTotpSecret(generateTotpSecret()),
            two_factor_active: false,
          },
        });
      }
    }
    if (step !== "session") {
      await writePendingLogin({
        userId: user.id_user,
        step,
        next: pending.next,
      });
      return { ok: true, step };
    }

    await resetFailures(user.id_user);
    await createSession(user.id_user);
    await clearPendingLogin();
    next = pending.next;
  } catch (error) {
    logError("submitPassword", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  // Fuera del try: redirect lanza para interrumpir la acción.
  redirect(next);
}

// ── Configuración de la 2FA (/login/setup) ────────────────────────────────

/**
 * Exige `crm_login` con `step: "setup"` y comprueba el primer código contra el
 * secreto sin confirmar. Si acierta, activa la 2FA y reemplaza los códigos de
 * respaldo en una transacción, reinicia los fallos, crea la sesión y borra
 * `crm_login`. No redirige: los códigos solo existen en esta respuesta.
 */
export async function confirmTwoFactorSetup(input: {
  code: unknown;
}): Promise<SetupActionResult> {
  const code =
    typeof input.code === "string" ? input.code.slice(0, MAX_CODE_LENGTH) : "";
  const formatError = getCodeFormatError("totp", code);
  if (formatError) return { ok: false, error: formatError };

  const noSecret = missingSecret() ?? missingTotpKey();
  if (noSecret) return noSecret;

  try {
    const pending = await readPendingLogin();
    if (pending?.step !== "setup") return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        active: true,
        locked_until: true,
        two_factor_active: true,
        totp_secret: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    const now = new Date();
    if (isLocked(user.locked_until, now)) {
      return lockedError(user.locked_until, now);
    }

    // Otra pestaña ya la confirmó, o la restablecieron entre pasos.
    const storedSecret = user.totp_secret;
    if (user.two_factor_active || !storedSecret) return LOGIN_EXPIRED;

    const step = findTotpStep(
      decryptTotpSecret(storedSecret),
      code,
      now.getTime(),
    );
    if (step === null) {
      const lockedUntil = await registerFailure(user.id_user, now);
      return lockedUntil
        ? lockedError(lockedUntil, now)
        : { ok: false, error: WRONG_CODE_ERRORS.totp };
    }

    // La condición sobre two_factor_active y el secreto hace que, si dos
    // pestañas confirman a la vez, solo una active la 2FA y genere códigos.
    const backupCodes = generateBackupCodes();
    const confirmed = await db.$transaction(async (tx) => {
      const { count } = await tx.users.updateMany({
        where: {
          id_user: user.id_user,
          two_factor_active: false,
          totp_secret: storedSecret,
        },
        data: { two_factor_active: true, totp_last_step: step },
      });
      if (count === 0) return false;
      await tx.user_backup_code.deleteMany({
        where: { id_user: user.id_user },
      });
      await tx.user_backup_code.createMany({
        data: backupCodes.map((backupCode) => ({
          id_user: user.id_user,
          code_hash: hashBackupCode(backupCode),
        })),
      });
      return true;
    });
    if (!confirmed) return LOGIN_EXPIRED;

    await resetFailures(user.id_user);
    await createSession(user.id_user);
    await clearPendingLogin();
    return { ok: true, backupCodes, next: pending.next };
  } catch (error) {
    logError("confirmTwoFactorSetup", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

/**
 * "Ahora no": exige `crm_login` con `step: "setup"` y relee la política. Con
 * "Exigir 2FA", no crea la sesión. Si no, reinicia los fallos, crea la sesión,
 * borra `crm_login` y redirige a `next`; el secreto queda sin activar y se
 * reutiliza la próxima vez.
 */
export async function skipTwoFactorSetup(): Promise<LoginActionResult> {
  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  let next: string;
  try {
    const pending = await readPendingLogin();
    if (pending?.step !== "setup") return LOGIN_EXPIRED;

    const { requireTwoFactor } = await getSecurityPolicy();
    if (requireTwoFactor) return { ok: false, error: SETUP_REQUIRED_ERROR };

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: { id_user: true, active: true, locked_until: true },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }
    // Bloqueada por códigos erróneos en /login/setup, tampoco se omite.
    const now = new Date();
    if (isLocked(user.locked_until, now)) {
      return lockedError(user.locked_until, now);
    }

    await resetFailures(user.id_user);
    await createSession(user.id_user);
    await clearPendingLogin();
    next = pending.next;
  } catch (error) {
    logError("skipTwoFactorSetup", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  redirect(next);
}

// ── Paso 3 ────────────────────────────────────────────────────────────────

/**
 * Busca el intervalo del código en el secreto del usuario y lo acepta solo si
 * es posterior a `totp_last_step`. La condición del `updateMany` hace que el
 * mismo código no sirva dos veces, tampoco en dos peticiones a la vez.
 */
async function acceptTotpCode(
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
async function spendBackupCode(userId: string, code: string, now: Date) {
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

/**
 * Exige `crm_login` con `step: "code"` y comprueba el TOTP del usuario (con
 * anti-reuso por `totp_last_step`) o un código de respaldo sin usar, que se
 * gasta. Si acierta, confía en el dispositivo si se pidió, crea la sesión,
 * borra `crm_login` y redirige a `next`.
 */
export async function submitCode(input: {
  mode: unknown;
  code: unknown;
  trustDevice: unknown;
}): Promise<LoginActionResult> {
  const mode: CodeMode = input.mode === "backup" ? "backup" : "totp";
  const code =
    typeof input.code === "string" ? input.code.slice(0, MAX_CODE_LENGTH) : "";
  const formatError = getCodeFormatError(mode, code);
  if (formatError) return { ok: false, error: formatError };

  const noSecret = missingSecret() ?? missingTotpKey();
  if (noSecret) return noSecret;

  let next: string;
  try {
    const pending = await readPendingLogin();
    if (pending?.step !== "code") return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        active: true,
        locked_until: true,
        two_factor_active: true,
        totp_secret: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    const now = new Date();
    if (isLocked(user.locked_until, now)) {
      return lockedError(user.locked_until, now);
    }

    // Le restablecieron la 2FA entre el paso 2 y este: empezar de nuevo.
    if (!user.two_factor_active || !user.totp_secret) return LOGIN_EXPIRED;

    const valid =
      mode === "totp"
        ? await acceptTotpCode(user.id_user, user.totp_secret, code, now)
        : await spendBackupCode(user.id_user, code, now);
    if (!valid) {
      const lockedUntil = await registerFailure(user.id_user, now);
      return lockedUntil
        ? lockedError(lockedUntil, now)
        : { ok: false, error: WRONG_CODE_ERRORS[mode] };
    }

    await resetFailures(user.id_user);
    if (input.trustDevice === true) await trustDevice(user.id_user);
    await createSession(user.id_user);
    await clearPendingLogin();
    next = pending.next;
  } catch (error) {
    logError("submitCode", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  redirect(next);
}

// ── Cierre e inactividad ──────────────────────────────────────────────────

/**
 * Borra la fila de la sesión, `crm_session` y `crm_login`. No borra
 * `crm_trusted`. Si la base falla, borra igualmente las cookies.
 */
export async function signOut(): Promise<void> {
  try {
    await deleteSession();
  } catch (error) {
    logError("signOut", error);
    (await cookies()).delete(SESSION_COOKIE);
  }
  await clearPendingLogin();
}

/**
 * Renueva `last_seen_at` de la sesión válida, como mucho una vez por minuto
 * aunque la llamen varias pestañas. Sin sesión, redirige a
 * `/login?reason=expired&next=<ruta>`.
 */
export async function touchSession(): Promise<void> {
  const session = await requireActionSession();
  const now = new Date();
  try {
    await db.session.updateMany({
      where: {
        id_session: session.sessionId,
        last_seen_at: {
          lte: new Date(now.getTime() - SESSION_TOUCH_INTERVAL_MS),
        },
      },
      data: { last_seen_at: now },
    });
  } catch (error) {
    logError("touchSession", error);
  }
}
