import {
  LAST_ACTIVITY_KEY,
  REMEMBERED_EMAIL_KEY,
} from "@/features/auth/constants";

// Lo que el login guarda en el navegador, que no es secreto: el correo
// recordado y la última actividad. La sesión, el progreso entre pasos y los
// dispositivos de confianza viven en cookies httpOnly (features/auth/session.ts).
// Cada lectura y escritura va en try/catch: un valor ausente o un
// almacenamiento bloqueado se tratan como ausentes.

function writeItem(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Almacenamiento bloqueado o lleno: el flujo sigue sin recordarlo.
  }
}

function removeItem(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Almacenamiento bloqueado: no hay nada que borrar.
  }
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
  writeItem(LAST_ACTIVITY_KEY, date.toISOString());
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
  writeItem(REMEMBERED_EMAIL_KEY, email);
}

export function clearRememberedEmail() {
  removeItem(REMEMBERED_EMAIL_KEY);
}
