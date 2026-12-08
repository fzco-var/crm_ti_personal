"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  getSessionPermissions,
  hasPermission,
} from "@/features/auth/permissions";
import { requireActionSession } from "@/features/auth/session";
import { includesAll } from "@/features/auth/utils";
import { ALL_PERMISSIONS } from "@/features/roles/utils";
import { SETTINGS_ID } from "@/features/settings/constants";
import {
  readSettings,
  SETTINGS_SELECT,
  toStoredSettings,
} from "@/features/settings/queries";
import {
  getSettingsFieldErrors,
  hasInvalidSettings,
  settingsSchema,
} from "@/features/settings/schemas";
import type {
  SecurityPolicy,
  SettingsActionResult,
  StoredSettings,
} from "@/features/settings/types/settings";
import { db } from "@/lib/db";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

/** Registra el error sin los valores del formulario ni la consulta. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[settings] ${action} falló: ${detail}`);
}

/**
 * `true` si alguna política de Seguridad difiere de lo guardado. Lo guardado
 * trae el largo mínimo como texto y lo validado, como número.
 */
function changesSecurity(
  saved: StoredSettings["security"],
  sent: SecurityPolicy,
) {
  return (
    saved.requireTwoFactor !== sent.requireTwoFactor ||
    Number(saved.minPasswordLength) !== sent.minPasswordLength ||
    saved.idleTimeoutMinutes !== sent.idleTimeoutMinutes
  );
}

/**
 * Guarda Regional y Seguridad en la fila única. Regional pide
 * `usuarios.editar`; cambiar Seguridad pide además los 30 permisos,
 * comparando con lo guardado, porque "Guardar cambios" envía todo. No
 * comprueba concurrencia: si dos pestañas guardan, gana la última.
 */
export async function updateSettings(
  input: StoredSettings,
): Promise<SettingsActionResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: "forbidden" };
  }
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) {
    // Solo el largo mínimo se puede equivocar desde el formulario.
    if (hasInvalidSettings(parsed)) return { ok: false, formError: "invalid" };
    return { ok: false, fieldErrors: getSettingsFieldErrors(parsed) };
  }
  const { regional, security } = parsed.data;

  let saved: StoredSettings;
  try {
    saved = await readSettings();
  } catch (error) {
    logError("updateSettings", error);
    return { ok: false, formError: "server" };
  }
  // Quien no tiene todos los permisos no relaja la política de quien sí.
  if (
    changesSecurity(saved.security, security) &&
    !includesAll(await getSessionPermissions(), ALL_PERMISSIONS)
  ) {
    return { ok: false, formError: "forbidden" };
  }

  const data = {
    time_zone: regional.timeZone,
    date_format: regional.dateFormat,
    require_two_factor: security.requireTwoFactor,
    min_password_length: security.minPasswordLength,
    idle_timeout_minutes: security.idleTimeoutMinutes,
    updated_at: new Date(),
  };

  let row;
  try {
    row = await db.settings.upsert({
      where: { id_settings: SETTINGS_ID },
      create: { id_settings: SETTINGS_ID, ...data },
      update: data,
      select: SETTINGS_SELECT,
    });
  } catch (error) {
    logError("updateSettings", error);
    return { ok: false, formError: "server" };
  }

  // La política la leen layouts de todo el CRM, no solo `/settings`.
  revalidatePath("/", "layout");
  return { ok: true, settings: toStoredSettings(row) };
}
