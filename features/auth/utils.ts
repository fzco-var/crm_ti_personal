import { DEMO_BACKUP_CODES, DEMO_TOTP_CODE } from "@/features/auth/constants";
import type { CodeMode, TrustedDevices } from "@/features/auth/types/auth";
import { getFullName } from "@/features/users/utils";

// ── Cuenta ────────────────────────────────────────────────────────────────

/** `algo@algo.algo`, sin espacios, tras quitar los del inicio y el final. */
export function isValidEmailFormat(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

// ── Credenciales ──────────────────────────────────────────────────────────

/** Seis dígitos, sin más. */
export function isTotpFormat(code: string) {
  return /^\d{6}$/.test(code);
}

export function isDemoTotpCode(code: string) {
  return code === DEMO_TOTP_CODE;
}

/** En mayúsculas y con o sin el guion, uno de DEMO_BACKUP_CODES. No se gasta. */
export function isDemoBackupCode(code: string) {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(upper)) return false;
  const compact = upper.replace("-", "");
  return DEMO_BACKUP_CODES.some((valid) => valid.replace("-", "") === compact);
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
 * Con un dispositivo de confianza vigente, se salta siempre. Si no, con la 2FA
 * exigida (`/settings`) no se salta, y sin ella se salta con la 2FA pendiente.
 */
export function shouldSkipCodeStep(
  user: { id: string; twoFactorActive: boolean },
  devices: TrustedDevices,
  now: Date,
  requireTwoFactor: boolean,
) {
  if (isTrustedDevice(user.id, devices, now)) return true;
  if (requireTwoFactor) return false;
  return !user.twoFactorActive;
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

/** El nombre del saludo: el nombre completo del usuario. */
export function getGreetingName(user: { firstName: string; lastName: string }) {
  return getFullName(user);
}

/**
 * El texto sobre la tarjeta: "Buenos días." (paso 1), "Buenos días, Martín
 * Vidal." (paso 2) y "Último paso, Martín Vidal." (paso 3). `step` empieza en 0.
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
