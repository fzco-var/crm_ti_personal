"use client";

import { TONE_CLASSES } from "@/components/tone";
import { useNow } from "@/components/use-today";
import type { UserSession } from "@/features/users/types/user";
import { formatSessionActivity } from "@/features/users/utils";

/**
 * Las sesiones abiertas de un usuario: total, filas con dispositivo, IP y
 * "Activa hace N min", y los botones para cerrarlas. En la cuenta propia, la
 * sesión actual lleva "Esta sesión" sin botón y el botón general cierra "las
 * otras"; en la de otro usuario, "todas". Los usan `/users/[id]` y `/account`.
 * Con `readOnly` no hay botones.
 */
export function SessionList({
  sessions,
  isCurrentUser,
  disabled,
  readOnly = false,
  onRevokeSession,
  onRevokeAllSessions,
  className = "",
}: {
  sessions: UserSession[];
  isCurrentUser: boolean;
  disabled: boolean;
  readOnly?: boolean;
  onRevokeSession: (sessionId: string) => void;
  onRevokeAllSessions: () => void;
  className?: string;
}) {
  const now = useNow();
  // En la cuenta propia, la actual no cuenta: "Cerrar las otras sesiones".
  const closable = sessions.filter(({ isCurrent }) => !isCurrent).length;

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">Sesiones abiertas</span>
        <span className="font-mono text-compact">{sessions.length}</span>
      </div>
      {sessions.length === 0 ? (
        <span className="text-compact text-ink-muted">
          No hay sesiones abiertas.
        </span>
      ) : (
        <ul className="flex flex-col divide-y divide-line-soft">
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 first:pt-0 last:pb-0"
            >
              <span className="flex min-w-0 flex-[1_1_160px] flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold break-words">
                    {session.device}
                  </span>
                  {session.isCurrent && (
                    <span className={`crm-badge ${TONE_CLASSES.green}`}>
                      Esta sesión
                    </span>
                  )}
                </span>
                <span className="font-mono text-xs break-all text-ink-muted">
                  {session.ip || "IP desconocida"}
                </span>
                {now !== null && (
                  <span className="text-xs text-ink-muted">
                    {formatSessionActivity(session.lastSeenAt, now)}
                  </span>
                )}
              </span>
              {!session.isCurrent && !readOnly && (
                <button
                  type="button"
                  className="crm-btn crm-btn-sm crm-btn-secondary"
                  aria-label={`Cerrar la sesión de ${session.device}`}
                  disabled={disabled}
                  onClick={() => onRevokeSession(session.id)}
                >
                  Cerrar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <button
          type="button"
          className="crm-btn crm-btn-sm crm-btn-secondary self-start"
          disabled={closable === 0 || disabled}
          onClick={onRevokeAllSessions}
        >
          {isCurrentUser
            ? "Cerrar las otras sesiones"
            : "Cerrar todas las sesiones"}
        </button>
      )}
    </div>
  );
}
