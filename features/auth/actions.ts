"use server";

import { Prisma } from "@prisma/client";
import {
  getSafeNext,
  isAuthSecretConfigured,
  writePendingLogin,
} from "@/features/auth/session";
import type { LoginActionResult } from "@/features/auth/types/auth";
import { isValidEmailFormat } from "@/features/auth/utils";
import { db } from "@/lib/db";

// Acciones del login (SPEC 21). No llaman a requireActionSession: se usan sin
// sesión.

const MAX_EMAIL_LENGTH = 255;
const GENERIC_ERROR = "No pudimos iniciar sesión. Inténtalo de nuevo.";

/** Sin el correo, la contraseña, los valores ni la URL de la base. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[auth] ${action} falló: ${detail}`);
}

/** Sin `AUTH_SECRET` no se pueden firmar las cookies del login. */
function missingSecret(): LoginActionResult | null {
  if (isAuthSecretConfigured()) return null;
  console.error("[auth] AUTH_SECRET no está definida");
  return { ok: false, error: GENERIC_ERROR };
}

// ── Paso 1 ────────────────────────────────────────────────────────────────

/**
 * Busca la cuenta sin distinguir mayúsculas. Si existe y está activa, escribe
 * `crm_login` con `step: "password"` y `next`.
 */
export async function startLogin(input: {
  email: unknown;
  next: unknown;
}): Promise<LoginActionResult> {
  const email = typeof input.email === "string" ? input.email.trim() : "";
  if (!email) return { ok: false, error: "Escribe tu correo." };
  if (email.length > MAX_EMAIL_LENGTH || !isValidEmailFormat(email)) {
    return {
      ok: false,
      error: "Escribe un correo válido, como nombre@empresa.cl.",
    };
  }

  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  try {
    const user = await db.users.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id_user: true, active: true },
    });
    if (!user) {
      return { ok: false, error: "No encontramos una cuenta con ese correo." };
    }
    if (!user.active) {
      return {
        ok: false,
        error:
          "Esta cuenta está desactivada. Pide a un administrador que la reactive.",
      };
    }
    await writePendingLogin({
      userId: user.id_user,
      step: "password",
      next: getSafeNext(input.next),
    });
    return { ok: true };
  } catch (error) {
    logError("startLogin", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}
