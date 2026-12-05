"use client";

import { useId } from "react";
import { TONE_CLASSES } from "@/components/tone";
import type { User } from "@/features/users/types/user";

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
 * 2FA, sesiones y actividad. "Restablecer 2FA" es inmediato: no pasa por
 * "Guardar". En la cuenta propia está deshabilitado: lo hace otro
 * administrador. La base todavía no guarda sesiones ni actividad.
 */
export function UserSecurity({
  account,
  isCurrentUser,
  disabled,
  onResetTwoFactor,
}: {
  account: Pick<User, "twoFactorActive" | "backupCodesRemaining">;
  isCurrentUser: boolean;
  disabled: boolean;
  onResetTwoFactor: () => void;
}) {
  const headingId = useId();
  const { twoFactorActive, backupCodesRemaining } = account;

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
          <span className="font-mono text-compact">0</span>
        </div>
        <span className="text-compact text-ink-muted">
          No hay sesiones abiertas.
        </span>
        <button
          type="button"
          className="crm-btn crm-btn-sm crm-btn-secondary self-start"
          disabled
        >
          Cerrar todas las sesiones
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
