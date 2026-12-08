"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { hasPermission } from "@/features/auth/permissions";
import { requireActionSession } from "@/features/auth/session";
import { SETTINGS_ID } from "@/features/settings/constants";
import { SETTINGS_SELECT, toStoredSettings } from "@/features/settings/queries";
import {
  getSettingsFieldErrors,
  hasInvalidSettings,
  settingsSchema,
} from "@/features/settings/schemas";
import type {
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
 * Guarda Regional y Seguridad en la fila única. No compara con lo guardado:
 * si dos pestañas guardan, gana la última.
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
