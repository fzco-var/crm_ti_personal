"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { sessionIdSchema } from "@/features/account/schemas";
import type { AccountSessionsResult } from "@/features/account/types/account";
import { requireActionSession } from "@/features/auth/session";
import { listUserSessions } from "@/features/users/queries";
import { db } from "@/lib/db";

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
