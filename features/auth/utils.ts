import {
  LOCK_BASE_MINUTES,
  LOCK_MAX_MINUTES,
  MAX_FAILED_LOGINS,
  TRUST_DEVICE_DAYS,
} from "@/features/auth/constants";
import type {
  CodeMode,
  NextLoginStep,
  TrustedDevices,
} from "@/features/auth/types/auth";
import type { PermissionKey } from "@/features/roles/types/role";
import { getFullName, getPasswordError } from "@/features/users/utils";

const DAY_MS = 24 * 60 * 60_000;

// ── Permisos ────────────────────────────────────────────────────

/** Para los componentes: ¿la lista incluye el permiso? */
export function can(permissions: PermissionKey[], key: PermissionKey) {
  return permissions.includes(key);
}

/** ¿Están todos los permisos de `target` en `mine`? (regla de subconjunto) */
export function includesAll(mine: PermissionKey[], target: PermissionKey[]) {
  const own = new Set(mine);
  return target.every((key) => own.has(key));
}

// ── Cuenta ────────────────────────────────────────────────────────────────

/** `algo@algo.algo`, sin espacios, tras quitar los del inicio y el final. */
export function isValidEmailFormat(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

// ── Bloqueo ───────────────────────────────────────────────────────────────

/**
 * Los minutos de bloqueo tras `failedCount` fallos seguidos: 0 con menos de
 * 5; si no, `min(15, 1 · 2^(fallos − 5))`: 1, 2, 4, 8, 15, 15…
 */
export function getLockMinutes(failedCount: number): number {
  if (failedCount < MAX_FAILED_LOGINS) return 0;
  const exponent = Math.min(failedCount - MAX_FAILED_LOGINS, 10);
  return Math.min(LOCK_MAX_MINUTES, LOCK_BASE_MINUTES * 2 ** exponent);
}

// ── Credenciales ──────────────────────────────────────────────────────────

/** Seis dígitos, sin más. */
export function isTotpFormat(code: string) {
  return /^\d{6}$/.test(code);
}

// ── Paso 3 ────────────────────────────────────────────────────────────────

/** El error de formato del código, o `null` si el formato sirve. */
export function getCodeFormatError(mode: CodeMode, code: string) {
  if (mode === "backup") {
    return code.trim() ? null : "Escribe un código de respaldo.";
  }
  if (!code) return "Escribe el código de 6 dígitos.";
  return isTotpFormat(code) ? null : "El código tiene 6 dígitos.";
}

/** Los errores del SPEC 11 para un código con buen formato que no vale. */
export const WRONG_CODE_ERRORS: Record<CodeMode, string> = {
  totp: "Código inválido o vencido. Espera el siguiente e inténtalo otra vez.",
  backup: "Código de respaldo inválido. Revisa que lo hayas copiado bien.",
};

/** El dispositivo es de confianza si su vencimiento es posterior a `now`. */
export function isTrustedDevice(
  userId: string,
  devices: TrustedDevices,
  now: Date,
) {
  const expiresAt = devices[userId];
  if (!expiresAt) return false;
  const time = new Date(expiresAt).getTime();
  return !Number.isNaN(time) && time > now.getTime();
}

/**
 * La confianza vigente que se concedió después del último "Restablecer 2FA"
 * (`twoFactorResetAt`) y del último cambio de contraseña que la anula
 * (`trustResetAt`). Se concedió en `vencimiento − TRUST_DEVICE_DAYS`.
 */
function hasValidTrust(
  userId: string,
  resets: { twoFactorResetAt: string | null; trustResetAt: string | null },
  devices: TrustedDevices,
  now: Date,
) {
  if (!isTrustedDevice(userId, devices, now)) return false;
  const grantedAt =
    new Date(devices[userId]).getTime() - TRUST_DEVICE_DAYS * DAY_MS;
  return [resets.twoFactorResetAt, resets.trustResetAt].every(
    (resetAt) => !resetAt || grantedAt > new Date(resetAt).getTime(),
  );
}

/**
 * Tras una contraseña correcta: con la 2FA activa, entra si el
 * dispositivo es de confianza (concedida después de `twoFactorResetAt` y de
 * `trustResetAt`) y si no pide el código; con la 2FA "Pendiente", la
 * configura. "Exigir 2FA" no decide el paso: solo si `/login/setup` ofrece
 * "Ahora no".
 */
export function getNextLoginStep(
  user: {
    id: string;
    twoFactorActive: boolean;
    twoFactorResetAt: string | null;
    trustResetAt: string | null;
  },
  devices: TrustedDevices,
  now: Date,
): NextLoginStep {
  if (!user.twoFactorActive) return "setup";
  return hasValidTrust(user.id, user, devices, now) ? "session" : "code";
}

// ── Inactividad ───────────────────────────────────────────────────────────

/** `true` si desde `lastActivity` pasaron al menos `idleTimeoutMinutes`. */
export function isIdleExpired(
  lastActivity: Date,
  now: Date,
  idleTimeoutMinutes: number,
) {
  return now.getTime() - lastActivity.getTime() >= idleTimeoutMinutes * 60_000;
}

// ── Cabecera y saludo ─────────────────────────────────────────────────────

/** "Buenos días" antes de las 12, "Buenas tardes" antes de las 20 y "Buenas noches" desde las 20. */
export function getGreeting(hour: number) {
  if (hour < 12) return "Buenos días";
  if (hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

/**
 * El error en texto de la contraseña nueva de `/login/change-password`
 * , o `undefined` si es válida. Lo usan el formulario y
 * `changeTemporaryPassword`.
 */
export function getNewPasswordErrorText(password: string, minLength: number) {
  switch (getPasswordError(password, minLength)) {
    case "empty":
      return "Escribe o genera una contraseña.";
    case "tooShort":
      return `Usa al menos ${minLength} caracteres.`;
    case "tooLong":
      return "Máximo 128 caracteres.";
    default:
      return undefined;
  }
}

/** El nombre del saludo: el nombre completo del usuario. */
export function getGreetingName(user: { firstName: string; lastName: string }) {
  return getFullName(user);
}

/**
 * El texto sobre la tarjeta: "Buenos días." (pasos 1 y 2, sin nombre),
 * "Buenos días, Martín Vidal." (`/login/setup`) y "Último paso, Martín
 * Vidal." (paso 3). `step` empieza en 0.
 */
export function getStepCaption(step: number, hour: number, name?: string) {
  const lead = step === 2 ? "Último paso" : getGreeting(hour);
  return name ? `${lead}, ${name}.` : `${lead}.`;
}

/** "sábado, 28 de noviembre", sin año, en la zona del navegador. */
export function formatHeaderDate(date: Date) {
  return date.toLocaleDateString("es-CL", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

/** "HH:MM" en la zona del navegador. */
export function formatClockTime(date: Date) {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}
