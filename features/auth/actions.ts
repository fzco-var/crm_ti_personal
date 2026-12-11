"use server";

import { Prisma } from "@prisma/client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  SESSION_COOKIE,
  SESSION_TOUCH_INTERVAL_MS,
} from "@/features/auth/constants";
import {
  clearPendingLogin,
  createSession,
  deleteSession,
  deleteUserSessions,
  findTrustedDevice,
  getRequestIp,
  getSafeNext,
  hashLoginEmail,
  hashSetupSecret,
  isAuthSecretConfigured,
  isPendingSetupSecret,
  markTrustedDeviceUsed,
  readPendingLogin,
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
  PendingLogin,
  SetupActionResult,
} from "@/features/auth/types/auth";
import {
  getCodeFormatError,
  getNewPasswordErrorText,
  getNextLoginStep,
  isValidEmailFormat,
  WRONG_CODE_ERRORS,
} from "@/features/auth/utils";
import {
  acceptTotpCode,
  type AttemptSubject,
  consumeIpAttempt,
  getAttemptLock,
  getDummyPasswordHash,
  ipLimitError,
  lockedError,
  reserveAttempt,
  resetFailures,
  spendBackupCode,
  undoReservation,
} from "@/features/auth/verification";
import { getSecurityPolicy } from "@/features/settings/queries";
import { isTemporaryPasswordExpired } from "@/features/users/utils";
import { db } from "@/lib/db";
import { hashPassword, needsRehash, verifyPassword } from "@/lib/password";
import { findTotpStep, generateTotpSecret } from "@/lib/totp";

// Acciones del login. No llaman a requireActionSession,
// porque se usan sin sesión, salvo touchSession.

const MAX_EMAIL_LENGTH = 255;
const MAX_PASSWORD_LENGTH = 1024;
const MAX_CODE_LENGTH = 20;
const GENERIC_ERROR = "No pudimos iniciar sesión. Inténtalo de nuevo.";
const INACTIVE_ERROR =
  "Esta cuenta está desactivada. Pide a un administrador que la reactive.";
// El único error tras la contraseña: no revela si el correo tiene
// cuenta ni si la cuenta está desactivada.
const WRONG_CREDENTIALS_ERROR = "El correo o la contraseña no son correctos.";
const SETUP_REQUIRED_ERROR = "La verificación en dos pasos es obligatoria.";
const SAME_AS_TEMPORARY_ERROR = "Elige una contraseña distinta de la temporal.";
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

/**
 * Una reserva rechazada: con la cuenta bloqueada, "Demasiados intentos…";
 * si otra petición se adelantó, el error genérico. En los dos casos, sin
 * comparar.
 */
function rejectedAttempt(
  lockedUntil: Date | null,
  now: Date,
): LoginActionFailure {
  return lockedUntil
    ? lockedError(lockedUntil, now)
    : { ok: false, error: GENERIC_ERROR };
}

/**
 * Un fallo ya contado por la reserva: con el bloqueo que dejó puesto (de los
 * códigos, del par o el global), "Demasiados intentos…"; si no, el error de la
 * acción.
 */
function failedAttempt(
  lockedUntil: Date | null,
  now: Date,
  error: string,
): LoginActionFailure {
  return lockedUntil ? lockedError(lockedUntil, now) : { ok: false, error };
}

/**
 * Suma la petición al límite de su IP, acierte o no. Con más de IP_LIMIT en
 * la ventana, devuelve "Demasiados intentos desde tu conexión…" y la acción
 * responde sin leer `crm_login` ni la cuenta; si no, `null`.
 */
async function ipLimited(
  ip: string | null,
): Promise<LoginActionFailure | null> {
  const now = new Date();
  const windowEnd = await consumeIpAttempt(ip, now);
  return windowEnd ? ipLimitError(windowEnd, now) : null;
}

/** Sin `AUTH_SECRET` no se pueden firmar las cookies del login. */
function missingSecret(): LoginActionFailure | null {
  if (isAuthSecretConfigured()) return null;
  console.error("[auth] AUTH_SECRET no está definida");
  return { ok: false, error: GENERIC_ERROR };
}

/**
 * Rehace con los parámetros actuales de scrypt el hash de una contraseña
 * recién verificada. Condicionado al hash leído, para no pisar un
 * cambio de otra petición; no toca `password_changed_at` ni
 * `password_temporary`. Si falla, lo registra y el login sigue.
 */
async function rehashPassword(
  userId: string,
  storedHash: string,
  password: string,
) {
  try {
    await db.users.updateMany({
      where: { id_user: userId, password: storedHash },
      data: { password: await hashPassword(password) },
    });
  } catch (error) {
    logError("rehash", error);
  }
}

/**
 * Con la contraseña temporal, en vez de crear la sesión: escribe `crm_login`
 * con `step: "change"` (mismo usuario, correo y `next`), para
 * `/login/change-password`.
 */
async function requirePasswordChange(pending: PendingLogin) {
  await writePendingLogin({
    userId: pending.userId,
    email: pending.email,
    step: "change",
    next: pending.next,
  });
}

/** Sin `TOTP_ENCRYPTION_KEY` no se puede cifrar ni descifrar el secreto TOTP. */
function missingTotpKey(): LoginActionFailure | null {
  if (isTotpKeyConfigured()) return null;
  console.error("[auth] TOTP_ENCRYPTION_KEY no está definida");
  return { ok: false, error: GENERIC_ERROR };
}

// ── Paso 1 ────────────────────────────────────────────────────────────────

/**
 * Respuesta uniforme: busca la cuenta sin distinguir mayúsculas y,
 * exista o no y esté o no activa, escribe `crm_login` con `step: "password"`,
 * el correo escrito, el `userId` de la cuenta (o `null`) y `next`.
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
    const limited = await ipLimited(await getRequestIp());
    if (limited) return limited;

    const user = await db.users.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id_user: true },
    });
    await writePendingLogin({
      userId: user?.id_user ?? null,
      email,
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
 * Relee `crm_login` y el usuario y compara con `verifyPassword`. Un correo
 * sin cuenta se compara contra un hash ficticio, con el mismo bloqueo que una
 * cuenta real; una contraseña errónea, un correo sin cuenta, una cuenta
 * desactivada y una contraseña temporal caducada responden el mismo error. Si
 * acierta, según `getNextLoginStep`: con `"session"`, crea la sesión, borra
 * `crm_login` y redirige a `next`; con `"code"`, escribe `crm_login` con
 * `step: "code"`; con `"setup"`, genera siempre un secreto TOTP nuevo, lo
 * guarda cifrado (reemplaza el sin confirmar que hubiera) y escribe `crm_login`
 * con `step: "setup"` y el hash de ese secreto. Con `"session"` y la
 * contraseña temporal, escribe `crm_login` con `step: "change"` en vez de
 * crear la sesión. Devuelve el paso al que ir.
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
    const ip = await getRequestIp();
    const limited = await ipLimited(ip);
    if (limited) return limited;

    const pending = await readPendingLogin();
    if (!pending) return LOGIN_EXPIRED;

    const now = new Date();
    const user = pending.userId
      ? await db.users.findUnique({
          where: { id_user: pending.userId },
          select: {
            id_user: true,
            password: true,
            active: true,
            two_factor_active: true,
            password_temporary: true,
            password_changed_at: true,
          },
        })
      : null;

    // Correo sin cuenta (o la cuenta ya no existe): mismo bloqueo, mismo
    // coste de scrypt y mismo error que una contraseña errónea.
    if (!user) {
      const reservation = await reserveAttempt(
        { kind: "email", emailHash: hashLoginEmail(pending.email) },
        ip,
        now,
        "password",
      );
      if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);
      if (password.length <= MAX_PASSWORD_LENGTH) {
        await verifyPassword(password, await getDummyPasswordHash());
      }
      return failedAttempt(
        reservation.lockedUntil,
        now,
        WRONG_CREDENTIALS_ERROR,
      );
    }

    // El intento cuenta como fallo (en el par cuenta + IP y en el tope
    // global) antes de comparar; bloqueada, no compara.
    const subject: AttemptSubject = { kind: "user", userId: user.id_user };
    const reservation = await reserveAttempt(subject, ip, now, "password");
    if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);

    // Una contraseña desmesurada no llega a scrypt. Una cuenta desactivada o
    // una contraseña temporal caducada dan el mismo error aunque la contraseña
    // coincida: no se revela que era la correcta.
    const matches =
      password.length <= MAX_PASSWORD_LENGTH &&
      (await verifyPassword(password, user.password));
    const expired = isTemporaryPasswordExpired(
      user.password_temporary,
      user.password_changed_at,
      now,
    );
    if (!matches || !user.active || expired) {
      return failedAttempt(
        reservation.lockedUntil,
        now,
        WRONG_CREDENTIALS_ERROR,
      );
    }

    if (needsRehash(user.password)) {
      await rehashPassword(user.id_user, user.password, password);
    }

    // Con la 2FA activa, la fila vigente del token de crm_trusted.
    const deviceId = user.two_factor_active
      ? await findTrustedDevice(user.id_user, now)
      : null;
    const step = getNextLoginStep(
      { twoFactorActive: user.two_factor_active },
      deviceId !== null,
    );
    if (deviceId !== null) await markTrustedDeviceUsed(deviceId, now);

    // Con "setup" o "code", los contadores del par y global se conservan (se
    // deshace la reserva): los reinicia el código.
    if (step !== "session") {
      await undoReservation(subject, ip, reservation);
    }
    let setupSecretHash: string | undefined;
    if (step === "setup") {
      const noKey = missingTotpKey();
      if (noKey) return noKey;
      // Siempre un secreto nuevo, que reemplaza el sin confirmar que hubiera:
      // un QR visto en otro login deja de valer, y crm_login guarda el hash
      // de este. Si la 2FA se activó entretanto, empezar de nuevo.
      const storedSecret = encryptTotpSecret(generateTotpSecret());
      const { count } = await db.users.updateMany({
        where: { id_user: user.id_user, two_factor_active: false },
        data: { totp_secret: storedSecret },
      });
      if (count === 0) return LOGIN_EXPIRED;
      setupSecretHash = hashSetupSecret(storedSecret);
    }
    if (step !== "session") {
      await writePendingLogin({
        userId: user.id_user,
        email: pending.email,
        step,
        next: pending.next,
        setupSecretHash,
      });
      return { ok: true, step };
    }

    await resetFailures(user.id_user, ip, "password");
    // Dispositivo de confianza con la contraseña temporal: antes de la
    // sesión, el cambio obligatorio.
    if (user.password_temporary) {
      await requirePasswordChange(pending);
      return { ok: true, step: "change" };
    }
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
 * Exige `crm_login` con `step: "setup"` y que el secreto sin confirmar sea el
 * de esa cookie (si no, `LOGIN_EXPIRED` sin contar fallo), y comprueba el
 * primer código contra él. Si acierta, activa la 2FA y reemplaza los códigos de
 * respaldo en una transacción, reinicia los fallos, crea la sesión y borra
 * `crm_login`; con la contraseña temporal, en vez de la sesión escribe
 * `crm_login` con `step: "change"` y `next` es `/login/change-password`. No
 * redirige: los códigos solo existen en esta respuesta.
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
    const ip = await getRequestIp();
    const limited = await ipLimited(ip);
    if (limited) return limited;

    const pending = await readPendingLogin();
    if (pending?.step !== "setup" || !pending.userId) return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        active: true,
        two_factor_active: true,
        totp_secret: true,
        password_temporary: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    // Otra pestaña ya la confirmó, o la restablecieron entre pasos.
    const storedSecret = user.totp_secret;
    if (user.two_factor_active || !storedSecret) return LOGIN_EXPIRED;
    // Un login posterior generó otro secreto: este crm_login ya no vale. Sin
    // contar fallo, porque no se comparó ningún código.
    if (!isPendingSetupSecret(pending, storedSecret)) return LOGIN_EXPIRED;

    // El intento cuenta como fallo (también en los códigos de la cuenta, desde
    // cualquier IP) antes de comparar; bloqueada, no compara.
    const now = new Date();
    const reservation = await reserveAttempt(
      { kind: "user", userId: user.id_user },
      ip,
      now,
      "code",
    );
    if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);

    const step = findTotpStep(
      decryptTotpSecret(storedSecret),
      code,
      now.getTime(),
    );
    if (step === null) {
      return failedAttempt(
        reservation.lockedUntil,
        now,
        WRONG_CODE_ERRORS.totp,
      );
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

    await resetFailures(user.id_user, ip, "code");
    // Con la contraseña temporal, sin sesión: "Entrar al CRM" lleva al cambio.
    if (user.password_temporary) {
      await requirePasswordChange(pending);
      return { ok: true, backupCodes, next: "/login/change-password" };
    }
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
 * borra `crm_login` y redirige a `next` (con la contraseña temporal, escribe
 * `crm_login` con `step: "change"` y va a `/login/change-password`). Antes
 * borra el secreto sin confirmar de este `crm_login` (si ya es otro,
 * `LOGIN_EXPIRED`): ningún secreto sin confirmar sobrevive a su login.
 */
export async function skipTwoFactorSetup(): Promise<LoginActionResult> {
  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  let next: string;
  try {
    const pending = await readPendingLogin();
    if (pending?.step !== "setup" || !pending.userId) return LOGIN_EXPIRED;

    const { requireTwoFactor } = await getSecurityPolicy();
    if (requireTwoFactor) return { ok: false, error: SETUP_REQUIRED_ERROR };

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        active: true,
        password_temporary: true,
        totp_secret: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }
    // Bloqueada (los códigos de la cuenta, el par cuenta + IP o el tope
    // global) por códigos erróneos en /login/setup, tampoco se omite.
    const ip = await getRequestIp();
    const now = new Date();
    const lockedUntil = await getAttemptLock(
      { kind: "user", userId: user.id_user },
      ip,
      now,
    );
    if (lockedUntil) return lockedError(lockedUntil, now);

    // Borra el secreto sin confirmar de este login. Condicionado a que siga
    // siendo el de crm_login: si otro login lo reemplazó, no se toca.
    const storedSecret = user.totp_secret;
    if (!storedSecret || !isPendingSetupSecret(pending, storedSecret)) {
      return LOGIN_EXPIRED;
    }
    const { count } = await db.users.updateMany({
      where: {
        id_user: user.id_user,
        two_factor_active: false,
        totp_secret: storedSecret,
      },
      data: { totp_secret: null },
    });
    if (count === 0) return LOGIN_EXPIRED;

    await resetFailures(user.id_user, ip, "password");
    if (user.password_temporary) {
      await requirePasswordChange(pending);
      next = "/login/change-password";
    } else {
      await createSession(user.id_user);
      await clearPendingLogin();
      next = pending.next;
    }
  } catch (error) {
    logError("skipTwoFactorSetup", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  redirect(next);
}

// ── Paso 3 ────────────────────────────────────────────────────────────────

/**
 * Exige `crm_login` con `step: "code"` y comprueba el TOTP del usuario (con
 * anti-reuso por `totp_last_step`) o un código de respaldo sin usar, que se
 * gasta. Si acierta, confía en el dispositivo si se pidió, crea la sesión,
 * borra `crm_login` y redirige a `next`. Con la contraseña temporal, en vez
 * de la sesión escribe `crm_login` con `step: "change"` y redirige a
 * `/login/change-password`.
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
    const ip = await getRequestIp();
    const limited = await ipLimited(ip);
    if (limited) return limited;

    const pending = await readPendingLogin();
    if (pending?.step !== "code" || !pending.userId) return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        active: true,
        two_factor_active: true,
        totp_secret: true,
        password_temporary: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    // Le restablecieron la 2FA entre el paso 2 y este: empezar de nuevo.
    if (!user.two_factor_active || !user.totp_secret) return LOGIN_EXPIRED;

    // El intento cuenta como fallo (también en los códigos de la cuenta, desde
    // cualquier IP) antes de comparar; bloqueada, no compara.
    const now = new Date();
    const reservation = await reserveAttempt(
      { kind: "user", userId: user.id_user },
      ip,
      now,
      "code",
    );
    if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);

    const valid =
      mode === "totp"
        ? await acceptTotpCode(user.id_user, user.totp_secret, code, now)
        : await spendBackupCode(user.id_user, code, now);
    if (!valid) {
      return failedAttempt(
        reservation.lockedUntil,
        now,
        WRONG_CODE_ERRORS[mode],
      );
    }

    await resetFailures(user.id_user, ip, "code");
    if (input.trustDevice === true) await trustDevice(user.id_user);
    if (user.password_temporary) {
      await requirePasswordChange(pending);
      next = "/login/change-password";
    } else {
      await createSession(user.id_user);
      await clearPendingLogin();
      next = pending.next;
    }
  } catch (error) {
    logError("submitCode", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  redirect(next);
}

// ── Contraseña temporal (/login/change-password) ─────────────────────────

/**
 * Exige `crm_login` con `step: "change"` y un usuario activo con la
 * contraseña temporal. Valida la nueva con el mínimo de la política
 * y rechaza la temporal sin contar fallo: la contraseña y la 2FA ya se
 * demostraron, así que no reserva intentos. En una transacción, condicionada
 * a la temporal leída, guarda la nueva y cierra todas sus sesiones; luego
 * crea la sesión, borra `crm_login` y redirige a `next`. No anula los
 * dispositivos de confianza: la concedida en este mismo login es legítima.
 */
export async function changeTemporaryPassword(input: {
  newPassword: unknown;
}): Promise<LoginActionResult> {
  const newPassword =
    typeof input.newPassword === "string" ? input.newPassword : "";
  // Tipo y largo máximo antes de tocar la base (el mínimo, tras la política).
  const shapeError = getNewPasswordErrorText(newPassword, 1);
  if (shapeError) return { ok: false, error: shapeError };

  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  let next: string;
  try {
    const limited = await ipLimited(await getRequestIp());
    if (limited) return limited;

    const pending = await readPendingLogin();
    if (pending?.step !== "change" || !pending.userId) return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        active: true,
        password: true,
        password_temporary: true,
      },
    });
    // Otra pestaña ya la cambió, o el usuario ya no existe.
    if (!user?.password_temporary) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    const { minPasswordLength } = await getSecurityPolicy();
    const lengthError = getNewPasswordErrorText(newPassword, minPasswordLength);
    if (lengthError) return { ok: false, error: lengthError };

    if (await verifyPassword(newPassword, user.password)) {
      return { ok: false, error: SAME_AS_TEMPORARY_ERROR };
    }

    const hash = await hashPassword(newPassword);
    const changed = await db.$transaction(async (tx) => {
      const { count } = await tx.users.updateMany({
        where: {
          id_user: user.id_user,
          password_temporary: true,
          password: user.password,
        },
        data: {
          password: hash,
          password_temporary: false,
          password_changed_at: new Date(),
        },
      });
      if (count === 0) return false;
      await deleteUserSessions(tx, user.id_user);
      return true;
    });
    if (!changed) return LOGIN_EXPIRED;

    await createSession(user.id_user);
    await clearPendingLogin();
    next = pending.next;
  } catch (error) {
    logError("changeTemporaryPassword", error);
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
