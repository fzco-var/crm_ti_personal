import type { TrustedDevice, UserSession } from "@/features/users/types/user";

// Resultado de revokeOwnTrustedDevice y revokeOwnTrustedDevices: el mismo que
// el de las acciones de /users/[id].
export type { TrustedDevicesResult } from "@/features/users/types/user";

// El usuario de la sesión, tal como lo muestra `/account`. Nunca lleva la
// contraseña ni los secretos TOTP.
export interface Account {
  firstName: string;
  lastName: string;
  email: string;
  roleName: string; // "" si no tiene rol
  passwordTemporary: boolean;
  passwordChangedAt: string; // ISO 8601
  twoFactorActive: boolean;
  backupCodesRemaining: number; // códigos con used_at nulo
  twoFactorChangePending: boolean; // totp_pending_secret no es NULL
}

// La fase 2 de "Cambiar de teléfono": el QR y la clave del secreto nuevo.
export interface TwoFactorChangeSetup {
  qrDataUrl: string; // QR del secreto nuevo
  manualKey: string; // formatManualKey(secreto nuevo)
}

// Resultados de features/account/actions.ts. `formError` y `fieldErrors` van
// ya en texto; `sessions` y `trustedDevices` son las listas nuevas, para
// repintar "Sesiones" (tras escribir, `trustedDevices` es `[]`).

export type ChangePasswordField = "currentPassword" | "newPassword";

export type ChangePasswordResult =
  | {
      ok: true;
      closedSessions: number;
      sessions: UserSession[];
      trustedDevices: TrustedDevice[];
    }
  | {
      ok: false;
      fieldErrors?: Partial<Record<ChangePasswordField, string>>;
      formError?: string;
    };

export type StartTwoFactorChangeResult =
  | { ok: true; setup: TwoFactorChangeSetup }
  | { ok: false; fieldErrors?: { code?: string }; formError?: string };

export type ConfirmTwoFactorChangeResult =
  | {
      ok: true;
      backupCodes: string[];
      closedSessions: number;
      sessions: UserSession[];
      trustedDevices: TrustedDevice[];
    }
  | { ok: false; fieldErrors?: { code?: string }; formError?: string };

export type CancelTwoFactorChangeResult =
  { ok: true } | { ok: false; formError: string };

export type AccountSessionsResult =
  { ok: true; sessions: UserSession[] } | { ok: false; formError: string };
