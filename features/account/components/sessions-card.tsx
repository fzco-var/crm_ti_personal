"use client";

import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import {
  revokeOtherSessions,
  revokeOwnSession,
} from "@/features/account/actions";
import type { AccountSessionsResult } from "@/features/account/types/account";
import { SessionList } from "@/features/users/components/session-list";
import type { UserSession } from "@/features/users/types/user";

type Notice = { variant: "success" | "danger"; text: string } | null;

/**
 * Tarjeta "Sesiones": las sesiones propias. "Cerrar" y "Cerrar las otras
 * sesiones" son inmediatos y no piden código. La lista la guarda la página,
 * porque cambiar la contraseña o el teléfono también la cambia.
 */
export function SessionsCard({
  sessions,
  onSessionsChange,
}: {
  sessions: UserSession[];
  onSessionsChange: (sessions: UserSession[]) => void;
}) {
  const headingId = useId();
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, startTransition] = useTransition();

  function run(
    action: () => Promise<AccountSessionsResult>,
    getNotice: (closed: number) => string,
  ) {
    if (pending) return;
    setNotice(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setNotice({ variant: "danger", text: result.formError });
        return;
      }
      const closed = Math.max(0, sessions.length - result.sessions.length);
      onSessionsChange(result.sessions);
      setNotice({ variant: "success", text: getNotice(closed) });
    });
  }

  return (
    <section aria-labelledby={headingId} className="crm-card gap-5">
      <h2 id={headingId} className="crm-heading">
        Sesiones
      </h2>

      {notice && (
        <Alert
          variant={notice.variant}
          onClose={
            notice.variant === "success" ? () => setNotice(null) : undefined
          }
        >
          {notice.text}
        </Alert>
      )}

      <SessionList
        sessions={sessions}
        isCurrentUser
        disabled={pending}
        onRevokeSession={(sessionId) =>
          run(
            () => revokeOwnSession(sessionId),
            () => "Sesión cerrada.",
          )
        }
        onRevokeAllSessions={() =>
          run(revokeOtherSessions, (closed) => getClosedSessionsText(closed))
        }
      />
    </section>
  );
}

/** "Cerramos 1 sesión." o "Cerramos N sesiones.". */
export function getClosedSessionsText(closed: number) {
  return closed === 1 ? "Cerramos 1 sesión." : `Cerramos ${closed} sesiones.`;
}
