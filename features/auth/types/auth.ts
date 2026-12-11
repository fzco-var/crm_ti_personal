// Progreso entre pasos, en la cookie firmada crm_login.
export interface PendingLogin {
  userId: string | null; // UUID de users; null si el correo no tiene cuenta (solo con step "password")
  email: string; // el correo escrito en el paso 1, recortado; lo muestra el paso 2
  // El paso al que puede entrar. "change": contraseña temporal pendiente de
  // cambiar (/login/change-password); siempre lleva userId.
  step: "password" | "code" | "setup" | "change";
  next: string; // ruta interna a la que volver; "/dashboard" por defecto
  expiresAt: string; // ISO 8601; ahora + 10 min
  // Solo con step "setup": SHA-256 en hexadecimal del totp_secret cifrado
  // que generó este login. Ata el QR de /login/setup a esta cookie.
  setupSecretHash?: string;
}

// Cookie firmada crm_trusted: userId → token (32 bytes aleatorios en
// base64url, 43 caracteres). La base guarda solo su SHA-256.
export type TrustedTokens = Record<string, string>;

// La sesión validada que devuelven getSession y requireSession.
export interface ServerSession {
  sessionId: string;
  userId: string;
  expiresAt: string; // ISO 8601
}

export type CodeMode = "totp" | "backup";

// Lo que sigue a una contraseña correcta: entrar, el código (/login/verify) o
// configurar la 2FA (/login/setup).
export type NextLoginStep = "session" | "code" | "setup";

// Respuesta de las acciones del login. `expired` es true si `crm_login` venció:
// el formulario enlaza a /login. `step` lo da submitPassword cuando no entra:
// "change" si entra por un dispositivo de confianza con la contraseña temporal.
export type LoginActionResult =
  { ok: true; step?: "code" | "setup" | "change" } | LoginActionFailure;

export interface LoginActionFailure {
  ok: false;
  error: string;
  expired?: boolean;
}

// Resultado de confirmTwoFactorSetup: la sesión ya está creada, salvo con la
// contraseña temporal (`next` es entonces "/login/change-password"). Los
// códigos de respaldo solo existen en claro en esta respuesta.
export type SetupActionResult =
  { ok: true; backupCodes: string[]; next: string } | LoginActionFailure;
