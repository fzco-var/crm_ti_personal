// Progreso entre pasos, en la cookie firmada crm_login.
export interface PendingLogin {
  userId: string; // UUID de users
  step: "password" | "code"; // el paso al que puede entrar
  next: string; // ruta interna a la que volver; "/dashboard" por defecto
  expiresAt: string; // ISO 8601; ahora + 10 min
}

// userId → fecha ISO de vencimiento.
export type TrustedDevices = Record<string, string>;

// La sesión validada que devuelven getSession y requireSession.
export interface ServerSession {
  sessionId: string;
  userId: string;
  expiresAt: string; // ISO 8601
}

export type CodeMode = "totp" | "backup";

// Respuesta de las acciones del login. `expired` es true si `crm_login` venció:
// el formulario enlaza a /login.
export type LoginActionResult =
  { ok: true } | { ok: false; error: string; expired?: boolean };
