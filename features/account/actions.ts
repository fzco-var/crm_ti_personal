"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  getChangePasswordSchema,
  sessionIdSchema,
} from "@/features/account/schemas";
import type {
  AccountSessionsResult,
  ChangePasswordResult,
} from "@/features/account/types/account";
import { getChangePasswordErrors } from "@/features/account/utils";
import { requireActionSession } from "@/features/auth/session";
import {
  isLocked,
  lockedError,
  registerFailure,
  resetFailures,
} from "@/features/auth/verification";
import { getSecurityPolicy } from "@/features/settings/queries";
import { listUserSessions } from "@/features/users/queries";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";

// Acciones de `/account` (SPEC 24). Todas actúan sobre el usuario de la
// sesión (`session.userId`), nunca sobre un id que mande el navegador.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

/** Sin contraseñas, códigos, secretos ni la URL de la base. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[account] ${action} falló: ${detail}`);
}

/** `/account` y `/users` muestran la contraseña, la 2FA y las sesiones. */
function revalidateAccount() {
  revalidatePath("/account");
  revalidatePath("/users", "layout");
}

/** Los minutos de bloqueo, en el texto del login. */
function lockedText(lockedUntil: Date, now: Date) {
  return lockedError(lockedUntil, now).error;
}

// ── Contraseña ────────────────────────────────────────────────────────────

/**
 * Cambia la contraseña propia con la actual. Bloqueada, no compara. Una
 * actual errónea cuenta para el bloqueo; una nueva igual a la actual se
 * rechaza sin contar. Si acierta, en una transacción guarda la nueva, quita
 * "Temporal", fecha el cambio y cierra las otras sesiones.
 */
export async function changePassword(
  input: unknown,
): Promise<ChangePasswordResult> {
  const session = await requireActionSession();
  const { minPasswordLength } = await getSecurityPolicy();
  const parsed = getChangePasswordSchema(minPasswordLength).safeParse(input);
  if (!parsed.success) {
    const values = input as Record<string, unknown> | null;
    const currentPassword = values?.currentPassword;
    const newPassword = values?.newPassword;
    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string"
    ) {
      return { ok: false, formError: SAVE_ERROR };
    }
    const fieldErrors = getChangePasswordErrors(
      { currentPassword, newPassword },
      minPasswordLength,
    );
    return Object.keys(fieldErrors).length > 0
      ? { ok: false, fieldErrors }
      : { ok: false, formError: SAVE_ERROR };
  }
  const { currentPassword, newPassword } = parsed.data;

  try {
    const user = await db.users.findUnique({
      where: { id_user: session.userId },
      select: { password: true, locked_until: true },
    });
    if (!user) return { ok: false, formError: SAVE_ERROR };

    const now = new Date();
    if (isLocked(user.locked_until, now)) {
      return { ok: false, formError: lockedText(user.locked_until, now) };
    }

    if (!(await verifyPassword(currentPassword, user.password))) {
      const lockedUntil = await registerFailure(session.userId, now);
      return lockedUntil
        ? { ok: false, formError: lockedText(lockedUntil, now) }
        : {
            ok: false,
            fieldErrors: {
              currentPassword: "La contraseña actual no es correcta.",
            },
          };
    }
    if (await verifyPassword(newPassword, user.password)) {
      return {
        ok: false,
        fieldErrors: {
          newPassword: "Elige una contraseña distinta de la actual.",
        },
      };
    }

    const hash = await hashPassword(newPassword);
    const closedSessions = await db.$transaction(async (tx) => {
      await tx.users.update({
        where: { id_user: session.userId },
        data: {
          password: hash,
          password_temporary: false,
          password_changed_at: new Date(),
        },
        select: { id_user: true },
      });
      const { count } = await tx.session.deleteMany({
        where: {
          id_user: session.userId,
          NOT: { id_session: session.sessionId },
        },
      });
      return count;
    });

    await resetFailures(session.userId);
    revalidateAccount();
    const sessions = await listUserSessions(session.userId);
    return { ok: true, closedSessions, sessions };
  } catch (error) {
    logError("changePassword", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

// ── Sesiones ──────────────────────────────────────────────────────────────

/**
 * Cierra una sesión propia: la borra si es del usuario de la sesión. La que se
 * está usando no se cierra. Una sesión que ya no existe no es un error:
 * devuelve la lista actual.
 */
export async function revokeOwnSession(
  sessionId: unknown,
): Promise<AccountSessionsResult> {
  const session = await requireActionSession();
  const parsed = sessionIdSchema.safeParse(sessionId);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  if (parsed.data === session.sessionId) {
    return {
      ok: false,
      formError: "No puedes cerrar la sesión que estás usando.",
    };
  }

  try {
    await db.session.deleteMany({
      where: { id_session: parsed.data, id_user: session.userId },
    });
    const sessions = await listUserSessions(session.userId);
    revalidateAccount();
    return { ok: true, sessions };
  } catch (error) {
    logError("revokeOwnSession", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/** Cierra todas las sesiones propias menos la que se está usando. */
export async function revokeOtherSessions(): Promise<AccountSessionsResult> {
  const session = await requireActionSession();

  try {
    await db.session.deleteMany({
      where: {
        id_user: session.userId,
        NOT: { id_session: session.sessionId },
      },
    });
    const sessions = await listUserSessions(session.userId);
    revalidateAccount();
    return { ok: true, sessions };
  } catch (error) {
    logError("revokeOtherSessions", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}
