"use server";

import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import {
  clearPendingLogin,
  createSession,
  getSafeNext,
  isAuthSecretConfigured,
  readPendingLogin,
  readTrustedDevices,
  writePendingLogin,
} from "@/features/auth/session";
import type { LoginActionResult } from "@/features/auth/types/auth";
import { isValidEmailFormat, shouldSkipCodeStep } from "@/features/auth/utils";
import { getSecurityPolicy } from "@/features/settings/queries";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";

// Acciones del login (SPEC 21). No llaman a requireActionSession: se usan sin
// sesión.

const MAX_EMAIL_LENGTH = 255;
const MAX_PASSWORD_LENGTH = 1024;
const GENERIC_ERROR = "No pudimos iniciar sesión. Inténtalo de nuevo.";
const INACTIVE_ERROR =
  "Esta cuenta está desactivada. Pide a un administrador que la reactive.";
const WRONG_PASSWORD_ERROR =
  "La contraseña no coincide. Revisa si tienes Bloq Mayús activado.";
const LOGIN_EXPIRED: LoginActionResult = {
  ok: false,
  error: "Tu inicio de sesión caducó. Empieza de nuevo.",
  expired: true,
};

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
    if (!user.active) return { ok: false, error: INACTIVE_ERROR };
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

// ── Paso 2 ────────────────────────────────────────────────────────────────

/**
 * Relee `crm_login` y el usuario y compara con `verifyPassword`. Si se salta
 * el paso 3, crea la sesión, borra `crm_login` y redirige a `next`; si no,
 * escribe `crm_login` con `step: "code"`.
 */
export async function submitPassword(input: {
  password: unknown;
}): Promise<LoginActionResult> {
  const password = typeof input.password === "string" ? input.password : "";
  if (!password) return { ok: false, error: "Escribe tu contraseña." };

  const noSecret = missingSecret();
  if (noSecret) return noSecret;

  let next: string;
  try {
    const pending = await readPendingLogin();
    if (!pending) return LOGIN_EXPIRED;

    const user = await db.users.findUnique({
      where: { id_user: pending.userId },
      select: {
        id_user: true,
        password: true,
        active: true,
        two_factor_active: true,
      },
    });
    if (!user) return LOGIN_EXPIRED;
    if (!user.active) {
      await clearPendingLogin();
      return { ok: false, error: INACTIVE_ERROR };
    }

    // Una contraseña desmesurada no llega a scrypt.
    const matches =
      password.length <= MAX_PASSWORD_LENGTH &&
      (await verifyPassword(password, user.password));
    if (!matches) return { ok: false, error: WRONG_PASSWORD_ERROR };

    const { requireTwoFactor } = await getSecurityPolicy();
    const skipCode = shouldSkipCodeStep(
      { id: user.id_user, twoFactorActive: user.two_factor_active },
      await readTrustedDevices(),
      new Date(),
      requireTwoFactor,
    );
    if (!skipCode) {
      await writePendingLogin({
        userId: user.id_user,
        step: "code",
        next: pending.next,
      });
      return { ok: true };
    }

    await createSession(user.id_user);
    await clearPendingLogin();
    next = pending.next;
  } catch (error) {
    logError("submitPassword", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  // Fuera del try: redirect lanza para interrumpir la acción.
  redirect(next);
}
