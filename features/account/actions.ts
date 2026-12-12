"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  currentCodeSchema,
  getChangePasswordSchema,
  newPhoneCodeSchema,
  sessionIdSchema,
  trustedDeviceIdSchema,
} from "@/features/account/schemas";
import type {
  AccountSessionsResult,
  CancelTwoFactorChangeResult,
  ChangePasswordResult,
  ConfirmTwoFactorChangeResult,
  StartTwoFactorChangeResult,
  TrustedDevicesResult,
} from "@/features/account/types/account";
import { getChangePasswordErrors } from "@/features/account/utils";
import {
  deleteUserTrustedDevices,
  getRequestIp,
  requireActionSession,
} from "@/features/auth/session";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  formatManualKey,
  generateBackupCodes,
  getTotpQrDataUrl,
  hashBackupCode,
  isTotpKeyConfigured,
} from "@/features/auth/two-factor";
import { getCodeFormatError, WRONG_CODE_ERRORS } from "@/features/auth/utils";
import {
  acceptTotpCode,
  type AttemptFactor,
  consumeIpAttempt,
  ipLimitError,
  lockedError,
  reserveAttempt,
  resetFailures,
  spendBackupCode,
} from "@/features/auth/verification";
import { getSecurityPolicy } from "@/features/settings/queries";
import { listTrustedDevices, listUserSessions } from "@/features/users/queries";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { buildOtpauthUri, findTotpStep, generateTotpSecret } from "@/lib/totp";

// Acciones de `/account`. Todas actúan sobre el usuario de la
// sesión (`session.userId`), nunca sobre un id que mande el navegador.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";
const TWO_FACTOR_GONE = "Tu 2FA ya no está activa. Recarga la página.";
const CHANGE_GONE = "Empieza de nuevo el cambio de teléfono.";

/** Sin contraseñas, códigos, secretos ni la URL de la base. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[account] ${action} falló: ${detail}`);
}

/** `/account` y `/users` muestran la contraseña, la 2FA y las sesiones. */
function revalidateAccount() {
  revalidatePath("/account");
  revalidatePath("/users", "layout");
}

/** Los minutos de bloqueo, en el texto del login. */
function lockedText(lockedUntil: Date, now: Date) {
  return lockedError(lockedUntil, now).error;
}

/**
 * Una reserva rechazada: con la cuenta bloqueada, "Demasiados intentos…";
 * si otra petición se adelantó, el error genérico. Sin comparar.
 */
function rejectedAttempt(lockedUntil: Date | null, now: Date) {
  return {
    ok: false as const,
    formError: lockedUntil ? lockedText(lockedUntil, now) : SAVE_ERROR,
  };
}

/**
 * El bloqueo que dejó puesto la reserva (de los códigos de la cuenta, del par
 * cuenta + IP o el global), o `null` si no tocaba.
 */
function reservedLockError(lockedUntil: Date | null, now: Date) {
  return lockedUntil
    ? { ok: false as const, formError: lockedText(lockedUntil, now) }
    : null;
}

/**
 * Suma 1 al límite por IP del login (`ip:<prefijo>`), acierte o no, y dispara
 * su limpieza oportunista. Pasado el límite, el texto de `ipLimitError`.
 */
async function consumeOwnIpAttempt(ip: string | null, now: Date) {
  const windowEnd = await consumeIpAttempt(ip, now);
  return windowEnd
    ? { ok: false as const, formError: ipLimitError(windowEnd, now).error }
    : null;
}

/**
 * Reserva el intento del usuario de la sesión desde su IP, con los mismos
 * contadores que el login.
 */
function reserveOwnAttempt(
  userId: string,
  ip: string | null,
  now: Date,
  factor: AttemptFactor,
) {
  return reserveAttempt({ kind: "user", userId }, ip, now, factor);
}

// ── Contraseña ────────────────────────────────────────────────────────────

/**
 * Cambia la contraseña propia con la actual. Bloqueada, no compara. Una
 * actual errónea cuenta para el bloqueo; una nueva igual a la actual se
 * rechaza sin contar. Si acierta, en una transacción guarda la nueva, quita
 * "Temporal", fecha el cambio, borra todos los dispositivos de confianza
 * (también el de este navegador) y cierra las otras sesiones.
 */
export async function changePassword(
  input: unknown,
): Promise<ChangePasswordResult> {
  const session = await requireActionSession();
  const { minPasswordLength } = await getSecurityPolicy();
  const parsed = getChangePasswordSchema(minPasswordLength).safeParse(input);
  if (!parsed.success) {
    const values = input as Record<string, unknown> | null;
    const currentPassword = values?.currentPassword;
    const newPassword = values?.newPassword;
    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string"
    ) {
      return { ok: false, formError: SAVE_ERROR };
    }
    const fieldErrors = getChangePasswordErrors(
      { currentPassword, newPassword },
      minPasswordLength,
    );
    return Object.keys(fieldErrors).length > 0
      ? { ok: false, fieldErrors }
      : { ok: false, formError: SAVE_ERROR };
  }
  const { currentPassword, newPassword } = parsed.data;

  try {
    const ip = await getRequestIp();
    const now = new Date();
    const ipLimited = await consumeOwnIpAttempt(ip, now);
    if (ipLimited) return ipLimited;

    const user = await db.users.findUnique({
      where: { id_user: session.userId },
      select: { password: true },
    });
    if (!user) return { ok: false, formError: SAVE_ERROR };

    // El intento cuenta como fallo antes de comparar; bloqueada, no compara.
    const reservation = await reserveOwnAttempt(
      session.userId,
      ip,
      now,
      "password",
    );
    if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);

    if (!(await verifyPassword(currentPassword, user.password))) {
      return (
        reservedLockError(reservation.lockedUntil, now) ?? {
          ok: false,
          fieldErrors: {
            currentPassword: "La contraseña actual no es correcta.",
          },
        }
      );
    }
    // La actual es correcta: el contador vuelve a 0 antes de mirar la nueva.
    await resetFailures(session.userId, ip, "password");
    if (await verifyPassword(newPassword, user.password)) {
      return {
        ok: false,
        fieldErrors: {
          newPassword: "Elige una contraseña distinta de la actual.",
        },
      };
    }

    const hash = await hashPassword(newPassword);
    const closedSessions = await db.$transaction(async (tx) => {
      const changedAt = new Date();
      await tx.users.update({
        where: { id_user: session.userId },
        data: {
          password: hash,
          password_temporary: false,
          password_changed_at: changedAt,
        },
        select: { id_user: true },
      });
      // Anula todos los dispositivos de confianza, también este.
      await deleteUserTrustedDevices(tx, session.userId);
      const { count } = await tx.session.deleteMany({
        where: {
          id_user: session.userId,
          NOT: { id_session: session.sessionId },
        },
      });
      return count;
    });

    revalidateAccount();
    const sessions = await listUserSessions(session.userId);
    // La transacción borró todos los dispositivos de confianza.
    return { ok: true, closedSessions, sessions, trustedDevices: [] };
  } catch (error) {
    logError("changePassword", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

// ── Cambiar de teléfono ───────────────────────────────────────────────────

/** Sin `TOTP_ENCRYPTION_KEY` no se puede cifrar ni descifrar el secreto. */
function missingTotpKey(): { ok: false; formError: string } | null {
  if (isTotpKeyConfigured()) return null;
  console.error("[account] TOTP_ENCRYPTION_KEY no está definida");
  return { ok: false, formError: SAVE_ERROR };
}

/**
 * Fase 1: comprueba el código actual (TOTP con anti-reuso o de respaldo, que
 * se gasta) y, si acierta, devuelve el QR del secreto nuevo. Sin cambio en
 * curso, genera el secreto y lo guarda cifrado en `totp_pending_secret`; con
 * uno, lo reutiliza. El secreto nunca sale del servidor, solo su QR y su clave.
 */
export async function startTwoFactorChange(
  input: unknown,
): Promise<StartTwoFactorChangeResult> {
  const session = await requireActionSession();
  const parsed = currentCodeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  const { mode, code } = parsed.data;
  const formatError = getCodeFormatError(mode, code);
  if (formatError) return { ok: false, fieldErrors: { code: formatError } };

  const noKey = missingTotpKey();
  if (noKey) return noKey;

  try {
    const ip = await getRequestIp();
    const now = new Date();
    const ipLimited = await consumeOwnIpAttempt(ip, now);
    if (ipLimited) return ipLimited;

    const user = await db.users.findUnique({
      where: { id_user: session.userId },
      select: {
        email: true,
        two_factor_active: true,
        totp_secret: true,
        totp_pending_secret: true,
      },
    });
    if (!user) return { ok: false, formError: SAVE_ERROR };
    if (!user.two_factor_active || !user.totp_secret) {
      return { ok: false, formError: TWO_FACTOR_GONE };
    }

    // El intento cuenta como fallo antes de comparar; bloqueada, no compara.
    const reservation = await reserveOwnAttempt(
      session.userId,
      ip,
      now,
      "code",
    );
    if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);

    const valid =
      mode === "totp"
        ? await acceptTotpCode(session.userId, user.totp_secret, code, now)
        : await spendBackupCode(session.userId, code, now);
    if (!valid) {
      return (
        reservedLockError(reservation.lockedUntil, now) ?? {
          ok: false,
          fieldErrors: { code: WRONG_CODE_ERRORS[mode] },
        }
      );
    }

    // Con un cambio en curso, el mismo secreto: el QR no cambia al recargar.
    // La condición evita pisar el de otra pestaña que se adelantó.
    let storedPending = user.totp_pending_secret;
    if (!storedPending) {
      await db.users.updateMany({
        where: {
          id_user: session.userId,
          two_factor_active: true,
          totp_pending_secret: null,
        },
        data: {
          totp_pending_secret: encryptTotpSecret(generateTotpSecret()),
        },
      });
      const reread = await db.users.findUnique({
        where: { id_user: session.userId },
        select: { totp_pending_secret: true },
      });
      storedPending = reread?.totp_pending_secret ?? null;
      if (!storedPending) return { ok: false, formError: TWO_FACTOR_GONE };
    }

    await resetFailures(session.userId, ip, "code");
    const secret = decryptTotpSecret(storedPending);
    const qrDataUrl = await getTotpQrDataUrl(
      buildOtpauthUri(secret, user.email),
    );
    return {
      ok: true,
      setup: { qrDataUrl, manualKey: formatManualKey(secret) },
    };
  } catch (error) {
    logError("startTwoFactorChange", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/**
 * Fase 2: comprueba el código del teléfono nuevo contra el secreto pendiente
 * (el actual no sirve). Si acierta, en una transacción condicionada a ese
 * secreto lo pasa a `totp_secret`, borra todos los dispositivos de confianza,
 * reemplaza los 10 códigos de respaldo y cierra las otras sesiones. Los
 * códigos solo existen en claro en esta respuesta.
 */
export async function confirmTwoFactorChange(
  input: unknown,
): Promise<ConfirmTwoFactorChangeResult> {
  const session = await requireActionSession();
  const parsed = newPhoneCodeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  const { code } = parsed.data;
  const formatError = getCodeFormatError("totp", code);
  if (formatError) return { ok: false, fieldErrors: { code: formatError } };

  const noKey = missingTotpKey();
  if (noKey) return noKey;

  try {
    const ip = await getRequestIp();
    const now = new Date();
    const ipLimited = await consumeOwnIpAttempt(ip, now);
    if (ipLimited) return ipLimited;

    const user = await db.users.findUnique({
      where: { id_user: session.userId },
      select: { totp_pending_secret: true },
    });
    if (!user) return { ok: false, formError: SAVE_ERROR };
    const storedPending = user.totp_pending_secret;
    if (!storedPending) return { ok: false, formError: CHANGE_GONE };

    // El intento cuenta como fallo antes de comparar; bloqueada, no compara.
    const reservation = await reserveOwnAttempt(
      session.userId,
      ip,
      now,
      "code",
    );
    if (!reservation.ok) return rejectedAttempt(reservation.lockedUntil, now);

    const step = findTotpStep(
      decryptTotpSecret(storedPending),
      code,
      now.getTime(),
    );
    if (step === null) {
      return (
        reservedLockError(reservation.lockedUntil, now) ?? {
          ok: false,
          fieldErrors: { code: WRONG_CODE_ERRORS.totp },
        }
      );
    }

    // Si otra pestaña confirmó o canceló, o un administrador restableció la
    // 2FA, el secreto ya no es el leído y no se actualiza ninguna fila.
    const backupCodes = generateBackupCodes();
    const closedSessions = await db.$transaction(async (tx) => {
      const { count } = await tx.users.updateMany({
        where: { id_user: session.userId, totp_pending_secret: storedPending },
        data: {
          totp_secret: storedPending,
          totp_pending_secret: null,
          totp_last_step: step,
          two_factor_reset_at: now,
        },
      });
      if (count === 0) return null;
      await deleteUserTrustedDevices(tx, session.userId);
      await tx.user_backup_code.deleteMany({
        where: { id_user: session.userId },
      });
      await tx.user_backup_code.createMany({
        data: backupCodes.map((backupCode) => ({
          id_user: session.userId,
          code_hash: hashBackupCode(backupCode),
        })),
      });
      const closed = await tx.session.deleteMany({
        where: {
          id_user: session.userId,
          NOT: { id_session: session.sessionId },
        },
      });
      return closed.count;
    });
    if (closedSessions === null) return { ok: false, formError: CHANGE_GONE };

    await resetFailures(session.userId, ip, "code");
    revalidateAccount();
    const sessions = await listUserSessions(session.userId);
    // La transacción borró todos los dispositivos de confianza.
    return {
      ok: true,
      backupCodes,
      closedSessions,
      sessions,
      trustedDevices: [],
    };
  } catch (error) {
    logError("confirmTwoFactorChange", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/** Descarta el cambio en curso. No pide código; sin cambio, no escribe. */
export async function cancelTwoFactorChange(): Promise<CancelTwoFactorChangeResult> {
  const session = await requireActionSession();
  try {
    const { count } = await db.users.updateMany({
      where: { id_user: session.userId, totp_pending_secret: { not: null } },
      data: { totp_pending_secret: null },
    });
    if (count > 0) revalidatePath("/account");
    return { ok: true };
  } catch (error) {
    logError("cancelTwoFactorChange", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

// ── Sesiones ──────────────────────────────────────────────────────────────

/**
 * Cierra una sesión propia: la borra si es del usuario de la sesión. La que se
 * está usando no se cierra. Una sesión que ya no existe no es un error:
 * devuelve la lista actual.
 */
export async function revokeOwnSession(
  sessionId: unknown,
): Promise<AccountSessionsResult> {
  const session = await requireActionSession();
  const parsed = sessionIdSchema.safeParse(sessionId);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  if (parsed.data === session.sessionId) {
    return {
      ok: false,
      formError: "No puedes cerrar la sesión que estás usando.",
    };
  }

  try {
    await db.session.deleteMany({
      where: { id_session: parsed.data, id_user: session.userId },
    });
    const sessions = await listUserSessions(session.userId);
    revalidateAccount();
    return { ok: true, sessions };
  } catch (error) {
    logError("revokeOwnSession", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/** Cierra todas las sesiones propias menos la que se está usando. */
export async function revokeOtherSessions(): Promise<AccountSessionsResult> {
  const session = await requireActionSession();

  try {
    await db.session.deleteMany({
      where: {
        id_user: session.userId,
        NOT: { id_session: session.sessionId },
      },
    });
    const sessions = await listUserSessions(session.userId);
    revalidateAccount();
    return { ok: true, sessions };
  } catch (error) {
    logError("revokeOtherSessions", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

// ── Dispositivos de confianza ─────────────────────────────────────────────

/**
 * Revoca un dispositivo de confianza propio: lo borra si es del usuario de la
 * sesión, también el de este navegador (no cierra la sesión). No pide código:
 * revocar nunca da acceso. Un dispositivo que ya no existe no es un error:
 * devuelve la lista actual.
 */
export async function revokeOwnTrustedDevice(
  deviceId: unknown,
): Promise<TrustedDevicesResult> {
  const session = await requireActionSession();
  const parsed = trustedDeviceIdSchema.safeParse(deviceId);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };

  try {
    await db.trusted_device.deleteMany({
      where: { id_trusted_device: parsed.data, id_user: session.userId },
    });
    const trustedDevices = await listTrustedDevices(session.userId);
    revalidateAccount();
    return { ok: true, trustedDevices };
  } catch (error) {
    logError("revokeOwnTrustedDevice", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/** Revoca todos los dispositivos de confianza propios, también este. */
export async function revokeOwnTrustedDevices(): Promise<TrustedDevicesResult> {
  const session = await requireActionSession();

  try {
    await db.trusted_device.deleteMany({ where: { id_user: session.userId } });
    const trustedDevices = await listTrustedDevices(session.userId);
    revalidateAccount();
    return { ok: true, trustedDevices };
  } catch (error) {
    logError("revokeOwnTrustedDevices", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}
