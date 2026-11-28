export type LoginMethod = "password" | "passkey";

export interface AuthSession {
  userId: string; // UUID de data/users.ts
  method: LoginMethod;
  startedAt: string; // ISO 8601
}

// Progreso del flujo entre pasos, en sessionStorage.
export interface PendingLogin {
  email: string; // tal como se escribió, sin espacios al inicio ni al final
  passwordOk: boolean; // true tras el paso 2
}

// userId → fecha ISO de vencimiento.
export type TrustedDevices = Record<string, string>;

export type CodeMode = "totp" | "backup";
