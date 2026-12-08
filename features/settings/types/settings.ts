import type { MinPasswordLengthError } from "@/features/settings/utils";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export type Accent = "orange" | "blue" | "green" | "purple";
export type TimeZone =
  "America/Santiago" | "America/Punta_Arenas" | "Pacific/Easter" | "UTC";
export type DateFormat = "short" | "numeric" | "iso"; // 27 nov 2026 · 27-11-2026 · 2026-11-27
export type IdleTimeout = 15 | 30 | 60 | 240; // minutos

export interface Appearance {
  theme: ThemeMode;
  accent: Accent;
}

export interface RegionalSettings {
  timeZone: TimeZone;
  dateFormat: DateFormat;
}

export interface SecuritySettings {
  requireTwoFactor: boolean;
  minPasswordLength: string; // texto del campo; válido si es un entero de 8 a 15
  idleTimeoutMinutes: IdleTimeout;
}

export interface SettingsValues {
  appearance: Appearance;
  regional: RegionalSettings;
  security: SecuritySettings;
}

// Lo que se guarda en la base: todo salvo la apariencia.
export type StoredSettings = Omit<SettingsValues, "appearance">;

// Lo que aplican usuarios, el login y el cierre por inactividad.
export type SecurityPolicy = {
  requireTwoFactor: boolean;
  minPasswordLength: number; // entero entre 8 y 15
  idleTimeoutMinutes: IdleTimeout;
};

// "invalid": una entrada manipulada; "server": falló la base; "forbidden": el
// rol de la sesión no tiene `usuarios.editar` o, si cambia Seguridad, no tiene
// los 30 permisos.
export type SettingsFormError = "invalid" | "server" | "forbidden";

export type SettingsActionResult =
  | { ok: true; settings: StoredSettings }
  | {
      ok: false;
      fieldErrors?: { minPasswordLength?: MinPasswordLengthError };
      formError?: SettingsFormError;
    };
