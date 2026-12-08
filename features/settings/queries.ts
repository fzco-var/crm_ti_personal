import "server-only";

import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { requireSession } from "@/features/auth/session";
import { DEFAULT_SETTINGS, SETTINGS_ID } from "@/features/settings/constants";
import { settingsSchema } from "@/features/settings/schemas";
import type {
  SecurityPolicy,
  StoredSettings,
} from "@/features/settings/types/settings";
import { db } from "@/lib/db";

// Lectura de la fila única de `settings`.

export const SETTINGS_SELECT = {
  time_zone: true,
  date_format: true,
  require_two_factor: true,
  min_password_length: true,
  idle_timeout_minutes: true,
} satisfies Prisma.settingsSelect;

type SettingsRow = Prisma.settingsGetPayload<{
  select: typeof SETTINGS_SELECT;
}>;

const { regional, security } = settingsSchema.shape;

/** `value` si lo acepta `schema`; si no (un dato editado a mano), `fallback`. */
function validOr<T>(schema: z.ZodType, value: unknown, fallback: T): T {
  return schema.safeParse(value).success ? (value as T) : fallback;
}

/** Cada campo inválido toma su valor por defecto; el largo mínimo, como texto. */
export function toStoredSettings(row: SettingsRow): StoredSettings {
  const defaults = DEFAULT_SETTINGS;
  return {
    regional: {
      timeZone: validOr(
        regional.shape.timeZone,
        row.time_zone,
        defaults.regional.timeZone,
      ),
      dateFormat: validOr(
        regional.shape.dateFormat,
        row.date_format,
        defaults.regional.dateFormat,
      ),
    },
    security: {
      requireTwoFactor: row.require_two_factor,
      minPasswordLength: validOr(
        security.shape.minPasswordLength,
        String(row.min_password_length),
        defaults.security.minPasswordLength,
      ),
      idleTimeoutMinutes: validOr(
        security.shape.idleTimeoutMinutes,
        row.idle_timeout_minutes,
        defaults.security.idleTimeoutMinutes,
      ),
    },
  };
}

/**
 * Sin fila, los valores por defecto; los inválidos, sustituidos como en
 * `getSettings`. Sin comprobar la sesión: la usan `getSecurityPolicy` y
 * `updateSettings` (que ya la comprobó) para comparar Seguridad con lo
 * guardado.
 */
export async function readSettings(): Promise<StoredSettings> {
  const row = await db.settings.findUnique({
    where: { id_settings: SETTINGS_ID },
    select: SETTINGS_SELECT,
  });
  return row ? toStoredSettings(row) : DEFAULT_SETTINGS;
}

/** Los ajustes de `/settings`; exige sesión. */
export async function getSettings(): Promise<StoredSettings> {
  await requireSession();
  return readSettings();
}

function toSecurityPolicy({ security }: StoredSettings): SecurityPolicy {
  return {
    requireTwoFactor: security.requireTwoFactor,
    minPasswordLength: Number(security.minPasswordLength),
    idleTimeoutMinutes: security.idleTimeoutMinutes,
  };
}

/**
 * Las políticas de Seguridad que aplican usuarios, el login y el cierre por
 * inactividad. No comprueba la sesión: la usan el proxy y los pasos del login.
 * Nunca falla: si la base falla, devuelve las de
 * `DEFAULT_SETTINGS`, que son las estrictas.
 */
export async function getSecurityPolicy(): Promise<SecurityPolicy> {
  try {
    return toSecurityPolicy(await readSettings());
  } catch (error) {
    // Sin los valores ni la URL de la base.
    const detail =
      error instanceof Prisma.PrismaClientKnownRequestError
        ? `Prisma ${error.code}`
        : error instanceof Error
          ? error.name
          : typeof error;
    console.error(`[settings] getSecurityPolicy falló: ${detail}`);
    return toSecurityPolicy(DEFAULT_SETTINGS);
  }
}
