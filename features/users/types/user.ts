import type { z } from "zod";
import type {
  createUserSchema,
  userFieldsSchema,
} from "@/features/users/schemas";

export interface UserSession {
  device: string; // "Chrome · macOS"
  ip: string;
  lastSeenDaysAgo: number; // 0 es "activa ahora"
}

export interface UserActivity {
  text: string; // "Inició sesión"
  daysAgo: number;
}

// Usuario de data/users.ts, solo para el seed y el login simulado.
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
  twoFactorActive: boolean; // false es "Pendiente"
  sessions: UserSession[];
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
  createdAt: string; // ISO 8601
  lastAccessAt: string | null; // null es "nunca"
}

// Valores editables; el alta admite `roleId` vacío hasta validar.
export type UserFormValues = z.input<typeof userFieldsSchema>;

export type UserCreateValues = z.input<typeof createUserSchema>;
