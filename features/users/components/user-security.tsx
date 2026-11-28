"use client";

import { useId } from "react";
import { TONE_CLASSES } from "@/components/tone";
import type { User } from "@/features/users/types/user";

/**
 * 2FA, sesiones y actividad. "Restablecer 2FA" es inmediato: no pasa por
 * "Guardar". La base todavía no guarda sesiones ni actividad.
 */
export function UserSecurity({
  account,
  disabled,
  onResetTwoFactor,
}: {
  account: Pick<User, "twoFactorActive">;
  disabled: boolean;
  onResetTwoFactor: () => void;
}) {
  const headingId = useId();
  const { twoFactorActive } = account;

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
        <button
          type="button"
          className="crm-btn crm-btn-sm crm-btn-secondary self-start"
          disabled={!twoFactorActive || disabled}
          onClick={onResetTwoFactor}
        >
          Restablecer 2FA
        </button>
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
