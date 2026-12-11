import type { z } from "zod";
import type {
  getCreateUserSchema,
  getUpdateUserSchema,
  userFieldsSchema,
} from "@/features/users/schemas";

// Sesión de data/users.ts; el seed no las crea.
export interface SampleUserSession {
  device: string; // "Chrome · macOS"
  ip: string;
  lastSeenDaysAgo: number; // 0 es "activa ahora"
}

// Una sesión vigente de la tabla `session`, para el panel de /users/[id].
export interface UserSession {
  id: string; // id_session
  device: string; // "Chrome en Windows", "Dispositivo desconocido"
  ip: string; // "" si no se conoce
  createdAt: string; // ISO 8601
  lastSeenAt: string; // ISO 8601
  isCurrent: boolean; // la sesión de esta petición
}

// Resultado de `revokeUserSession` y `revokeUserSessions`: `sessions` es la
// lista nueva, para pintarla sin recargar.
export type UserSessionsResult =
  { ok: true; sessions: UserSession[] } | { ok: false; formError: string };

// Un dispositivo de confianza vigente, para /users/[id] y /account.
export interface TrustedDevice {
  id: string; // id_trusted_device
  device: string; // getDeviceLabel(user_agent): "Chrome en Windows", "Dispositivo desconocido"
  ip: string; // "" si no se conoce
  createdAt: string; // ISO 8601
  expiresAt: string; // ISO 8601
  lastUsedAt: string | null; // null si no se usó
  isCurrent: boolean; // su token es el de crm_trusted de este navegador
}

// Resultado de las acciones de revocar: la lista nueva, para pintarla sin recargar.
export type TrustedDevicesResult =
  | { ok: true; trustedDevices: TrustedDevice[] }
  | { ok: false; formError: string };

export interface UserActivity {
  text: string; // "Inició sesión"
  daysAgo: number;
}

// Usuario de data/users.ts, solo para el seed.
export interface SampleUser {
  id: string; // UUID
  firstName: string;
  lastName: string;
  username: string; // sin "@"
  email: string;
  roleId: string; // en data/roles.ts
  active: boolean;
  passwordTemporary: boolean;
  passwordChangedDaysAgo: number;
  sessions: SampleUserSession[];
  activity: UserActivity[]; // de la más reciente a la más antigua
  createdDaysAgo: number;
  lastAccessDaysAgo: number | null; // null es "nunca"
}

// Usuario de la base, tal como lo recibe el frontend.
export interface User {
  id: string; // UUID
  firstName: string;
  lastName: string;
  username: string; // sin "@", en minúsculas
  email: string; // en minúsculas
  roleId: string; // "" si id_rol es null
  active: boolean;
  passwordTemporary: boolean;
  passwordChangedAt: string; // ISO 8601
  twoFactorActive: boolean; // false es "Pendiente"
  backupCodesRemaining: number; // códigos de respaldo sin usar
  createdAt: string; // ISO 8601
  lastAccessAt: string | null; // null es "nunca"
}

// Campos que puede marcar el servidor. Los errores son códigos
// ("empty", "invalid", "tooLong", "tooShort", "taken") que traduce cada formulario.
export type UserActionField =
  | "firstName"
  | "lastName"
  | "username"
  | "email"
  | "roleId"
  | "password"
  | "temporaryPassword";

// Resultado de las acciones de features/users/actions.ts. Nunca lleva `password`.
export type UserActionResult =
  | { ok: true; user?: User }
  | {
      ok: false;
      fieldErrors?: Partial<Record<UserActionField, string>>;
      formError?: string;
    };

// Valores editables; el alta admite `roleId` vacío hasta validar.
export type UserFormValues = z.input<typeof userFieldsSchema>;

export type UserCreateValues = z.input<ReturnType<typeof getCreateUserSchema>>;

export type UserUpdateValues = z.input<ReturnType<typeof getUpdateUserSchema>>;
