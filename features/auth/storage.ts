import { users } from "@/data/users";
import {
  LAST_ACTIVITY_KEY,
  PENDING_LOGIN_KEY,
  REMEMBERED_EMAIL_KEY,
  SESSION_STORAGE_KEY,
  TRUST_DEVICE_DAYS,
  TRUSTED_DEVICES_KEY,
} from "@/features/auth/constants";
import type {
  AuthSession,
  LoginMethod,
  StoredPendingLogin,
  TrustedDevices,
} from "@/features/auth/types/auth";

// Cada lectura y escritura va en try/catch: un valor ausente, JSON roto, una
// forma inesperada o un almacenamiento bloqueado se tratan como ausentes.

const LOGIN_METHODS: LoginMethod[] = ["password", "passkey"];
const DAY_MS = 24 * 60 * 60 * 1000;

function readJson(storage: () => Storage, key: string): unknown {
  try {
    const raw = storage().getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeItem(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    // Almacenamiento bloqueado o lleno: el flujo sigue sin recordarlo.
  }
}

function removeItem(storage: () => Storage, key: string) {
  try {
    storage().removeItem(key);
  } catch {
    // Almacenamiento bloqueado: no hay nada que borrar.
  }
}

const local = () => localStorage;
const session = () => sessionStorage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ── Sesión ────────────────────────────────────────────────────────────────

/** La sesión guardada, si es válida: su usuario existe y está activo. */
export function readSession(): AuthSession | null {
  const value = readJson(local, SESSION_STORAGE_KEY);
  if (
    !isRecord(value) ||
    typeof value.userId !== "string" ||
    !LOGIN_METHODS.includes(value.method as LoginMethod) ||
    typeof value.startedAt !== "string"
  ) {
    return null;
  }
  const user = users.find((candidate) => candidate.id === value.userId);
  if (!user?.active) return null;
  return {
    userId: value.userId,
    method: value.method as LoginMethod,
    startedAt: value.startedAt,
  };
}

export function writeSession(sessionValue: AuthSession) {
  writeItem(local, SESSION_STORAGE_KEY, JSON.stringify(sessionValue));
}

export function clearSession() {
  removeItem(local, SESSION_STORAGE_KEY);
}

/**
 * Termina el flujo: escribe la sesión, borra el progreso entre pasos y marca
 * la actividad, para que una hora vieja no cierre la sesión recién abierta.
 */
export function startSession(userId: string, method: LoginMethod) {
  const now = new Date();
  writeSession({ userId, method, startedAt: now.toISOString() });
  writeLastActivity(now);
  clearPendingLogin();
}

// ── Última actividad ──────────────────────────────────────────────────────

/** La hora de la última actividad; ausente o inválida, `null`. */
export function readLastActivity(): Date | null {
  try {
    const raw = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!raw) return null;
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

export function writeLastActivity(date: Date) {
  writeItem(local, LAST_ACTIVITY_KEY, date.toISOString());
}

// ── Progreso del flujo ────────────────────────────────────────────────────

export function readPendingLogin(): StoredPendingLogin | null {
  const value = readJson(session, PENDING_LOGIN_KEY);
  if (
    !isRecord(value) ||
    typeof value.email !== "string" ||
    typeof value.passwordOk !== "boolean"
  ) {
    return null;
  }
  return { email: value.email, passwordOk: value.passwordOk };
}

export function writePendingLogin(pending: StoredPendingLogin) {
  writeItem(session, PENDING_LOGIN_KEY, JSON.stringify(pending));
}

export function clearPendingLogin() {
  removeItem(session, PENDING_LOGIN_KEY);
}

// ── Correo recordado ──────────────────────────────────────────────────────

export function readRememberedEmail(): string | null {
  try {
    const value = localStorage.getItem(REMEMBERED_EMAIL_KEY);
    return value ? value : null;
  } catch {
    return null;
  }
}

export function writeRememberedEmail(email: string) {
  writeItem(local, REMEMBERED_EMAIL_KEY, email);
}

export function clearRememberedEmail() {
  removeItem(local, REMEMBERED_EMAIL_KEY);
}

// ── Dispositivos de confianza ─────────────────────────────────────────────

/** userId → vencimiento ISO; se descartan las entradas que no son texto. */
export function readTrustedDevices(): TrustedDevices {
  const value = readJson(local, TRUSTED_DEVICES_KEY);
  if (!isRecord(value)) return {};
  const devices: TrustedDevices = {};
  for (const [userId, expiresAt] of Object.entries(value)) {
    if (typeof expiresAt === "string") devices[userId] = expiresAt;
  }
  return devices;
}

/** Confía en este dispositivo para el usuario durante TRUST_DEVICE_DAYS. */
export function trustDevice(userId: string) {
  const expiresAt = new Date(
    Date.now() + TRUST_DEVICE_DAYS * DAY_MS,
  ).toISOString();
  writeItem(
    local,
    TRUSTED_DEVICES_KEY,
    JSON.stringify({ ...readTrustedDevices(), [userId]: expiresAt }),
  );
}
