"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { signOut, touchSession } from "@/features/auth/actions";
import {
  ACTIVITY_WRITE_INTERVAL_MS,
  IDLE_CHECK_INTERVAL_MS,
  SESSION_TOUCH_INTERVAL_MS,
} from "@/features/auth/constants";
import { readLastActivity, writeLastActivity } from "@/features/auth/storage";
import { isIdleExpired } from "@/features/auth/utils";

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"];

/**
 * Cierra la sesión tras `idleTimeoutMinutes` sin actividad en ninguna pestaña:
 * la última actividad se comparte en `localStorage`. No pinta nada. Sin sesión
 * del servidor (`hasSession`, que lee `IdleGuard`), no hace nada. Con
 * actividad, renueva `last_seen_at` con `touchSession` como mucho una vez por
 * minuto. Al cerrar, llama a `signOut` y lleva a `/login?reason=idle`.
 *
 * Todo vive en un efecto: cuando Activity oculta la pantalla, React lo limpia,
 * y al volver a mostrarla se monta de nuevo.
 */
export function IdleLogout({
  idleTimeoutMinutes,
  hasSession,
}: {
  idleTimeoutMinutes: number;
  hasSession: boolean;
}) {
  const router = useRouter();

  useEffect(() => {
    if (!hasSession) return;

    let closed = false;
    let lastWrite = 0;
    let lastTouch = 0;

    // No vuelve a mirar la sesión: si otra pestaña ya la borró por
    // inactividad, esta también va al aviso.
    function closeIfExpired() {
      if (closed) return true;
      const lastActivity = readLastActivity();
      if (
        !lastActivity ||
        !isIdleExpired(lastActivity, new Date(), idleTimeoutMinutes)
      ) {
        return false;
      }
      closed = true;
      // Primero borra la sesión: con ella, el proxy devolvería /login a
      // /dashboard.
      signOut()
        .catch(() => {})
        .finally(() => router.replace("/login?reason=idle"));
      return true;
    }

    // Comprueba antes de escribir: volver tras el plazo no reabre la sesión.
    function recordActivity() {
      if (closeIfExpired()) return;
      const now = Date.now();
      if (now - lastWrite < ACTIVITY_WRITE_INTERVAL_MS) return;
      lastWrite = now;
      writeLastActivity(new Date(now));
      if (now - lastTouch < SESSION_TOUCH_INTERVAL_MS) return;
      lastTouch = now;
      // Sin sesión válida, la acción redirige a /login?reason=expired.
      touchSession().catch(() => {});
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") closeIfExpired();
    }

    if (!readLastActivity()) writeLastActivity(new Date());
    if (closeIfExpired()) return;

    const interval = window.setInterval(closeIfExpired, IDLE_CHECK_INTERVAL_MS);
    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, recordActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(interval);
      for (const type of ACTIVITY_EVENTS) {
        window.removeEventListener(type, recordActivity);
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [hasSession, idleTimeoutMinutes, router]);

  return null;
}
