"use client";

import { useId } from "react";
import { TONE_CLASSES } from "@/components/tone";
import { useNow } from "@/components/use-today";
import type { User, UserSession } from "@/features/users/types/user";
import { formatSessionActivity } from "@/features/users/utils";

const BACKUP_CODE_TOTAL = 10; // BACKUP_CODE_COUNT de features/auth/constants.ts

/** "Quedan N de 10…", "Queda 1 de 10…" o "No quedan códigos de respaldo.". */
function getBackupCodesText(remaining: number) {
  if (remaining === 0) return "No quedan códigos de respaldo.";
  if (remaining === 1) {
    return `Queda 1 de ${BACKUP_CODE_TOTAL} códigos de respaldo.`;
  }
  return `Quedan ${remaining} de ${BACKUP_CODE_TOTAL} códigos de respaldo.`;
}

/**
 * 2FA, sesiones y actividad. "Restablecer 2FA" y los botones de sesiones son
 * inmediatos: no pasan por "Guardar" ni piden confirmación. En la cuenta
 * propia, "Restablecer 2FA" está deshabilitado (lo hace otro administrador) y
 * la sesión actual no se cierra. La base todavía no guarda actividad.
 */
export function UserSecurity({
  account,
  isCurrentUser,
  sessions,
  disabled,
  onResetTwoFactor,
  onRevokeSession,
  onRevokeAllSessions,
}: {
  account: Pick<User, "twoFactorActive" | "backupCodesRemaining">;
  isCurrentUser: boolean;
  sessions: UserSession[];
  disabled: boolean;
  onResetTwoFactor: () => void;
  onRevokeSession: (sessionId: string) => void;
  onRevokeAllSessions: () => void;
}) {
  const headingId = useId();
  const now = useNow();
  const { twoFactorActive, backupCodesRemaining } = account;
  // En la cuenta propia, la actual no cuenta: "Cerrar las otras sesiones".
  const closable = sessions.filter(({ isCurrent }) => !isCurrent).length;

  return (
    <aside
      aria-labelledby={headingId}
      className="crm-card min-w-0 flex-[1_1_280px] gap-[18px] p-6"
    >
      <h2 id={headingId} className="text-base font-bold">
        Seguridad
      </h2>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-semibold">
            Verificación en dos pasos
          </span>
          <span
            className={`crm-badge ${TONE_CLASSES[twoFactorActive ? "green" : "amber"]}`}
          >
            {twoFactorActive ? "Activa" : "Pendiente"}
          </span>
        </div>
        <span className="text-compact leading-[1.45] text-ink-muted">
          {twoFactorActive
            ? "Usa una app autenticadora (TOTP)."
            : "Deberá configurarla en su próximo inicio de sesión."}
        </span>
        {twoFactorActive && (
          <span
            className={`text-compact leading-[1.45] ${backupCodesRemaining === 0 ? "text-tone-amber-fg" : "text-ink-muted"}`}
          >
            {getBackupCodesText(backupCodesRemaining)}
          </span>
        )}
        <button
          type="button"
          className="crm-btn crm-btn-sm crm-btn-secondary self-start"
          disabled={!twoFactorActive || isCurrentUser || disabled}
          onClick={onResetTwoFactor}
        >
          Restablecer 2FA
        </button>
        {isCurrentUser && (
          <span className="text-compact leading-[1.45] text-ink-muted">
            Para restablecer tu 2FA, pídeselo a otro administrador.
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2.5 border-t border-line-soft pt-[18px]">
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
                {!session.isCurrent && (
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
      </div>

      <div className="flex flex-col gap-2 border-t border-line-soft pt-[18px]">
        <span className="text-sm font-semibold">Actividad reciente</span>
        <span className="text-compact text-ink-muted">
          Sin actividad registrada.
        </span>
      </div>
    </aside>
  );
}
