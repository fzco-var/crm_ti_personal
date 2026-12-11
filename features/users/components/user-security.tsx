"use client";

import Link from "next/link";
import { useId } from "react";
import { TONE_CLASSES } from "@/components/tone";
import { SessionList } from "@/features/users/components/session-list";
import { TrustedDeviceList } from "@/features/users/components/trusted-device-list";
import type {
  TrustedDevice,
  User,
  UserSession,
} from "@/features/users/types/user";
import { getBackupCodesText } from "@/features/users/utils";

/**
 * 2FA, sesiones, dispositivos de confianza y actividad. "Restablecer 2FA" y
 * los botones de sesiones y dispositivos son inmediatos: no pasan por
 * "Guardar" ni piden confirmación. En la cuenta propia, "Restablecer 2FA"
 * está deshabilitado (la 2FA propia se cambia en `/account`) y la sesión
 * actual no se cierra, pero el dispositivo de este navegador sí se revoca. La base todavía no guarda actividad.
 * Sin `canManage` (`usuarios.editar` y la regla contra la escalada), no hay
 * botones.
 */
export function UserSecurity({
  account,
  isCurrentUser,
  sessions,
  trustedDevices,
  disabled,
  canManage,
  onResetTwoFactor,
  onRevokeSession,
  onRevokeAllSessions,
  onRevokeTrustedDevice,
  onRevokeAllTrustedDevices,
}: {
  account: Pick<User, "twoFactorActive" | "backupCodesRemaining">;
  isCurrentUser: boolean;
  sessions: UserSession[];
  trustedDevices: TrustedDevice[];
  disabled: boolean;
  canManage: boolean;
  onResetTwoFactor: () => void;
  onRevokeSession: (sessionId: string) => void;
  onRevokeAllSessions: () => void;
  onRevokeTrustedDevice: (deviceId: string) => void;
  onRevokeAllTrustedDevices: () => void;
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
        {canManage && (
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary self-start"
            disabled={!twoFactorActive || isCurrentUser || disabled}
            onClick={onResetTwoFactor}
          >
            Restablecer 2FA
          </button>
        )}
        {isCurrentUser && (
          <span className="text-compact leading-[1.45] text-ink-muted">
            Para cambiar tu 2FA, ve a{" "}
            <Link
              href="/account"
              className="crm-link crm-hit text-ink-soft hover:text-ink"
            >
              Mi cuenta
            </Link>
            .
          </span>
        )}
      </div>

      <SessionList
        className="border-t border-line-soft pt-[18px]"
        sessions={sessions}
        isCurrentUser={isCurrentUser}
        disabled={disabled}
        readOnly={!canManage}
        onRevokeSession={onRevokeSession}
        onRevokeAllSessions={onRevokeAllSessions}
      />

      <TrustedDeviceList
        className="border-t border-line-soft pt-[18px]"
        devices={trustedDevices}
        disabled={disabled}
        readOnly={!canManage}
        onRevokeDevice={onRevokeTrustedDevice}
        onRevokeAllDevices={onRevokeAllTrustedDevices}
      />

      <div className="flex flex-col gap-2 border-t border-line-soft pt-[18px]">
        <span className="text-sm font-semibold">Actividad reciente</span>
        <span className="text-compact text-ink-muted">
          Sin actividad registrada.
        </span>
      </div>
    </aside>
  );
}
