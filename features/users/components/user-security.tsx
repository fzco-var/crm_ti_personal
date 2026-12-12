"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { TONE_CLASSES } from "@/components/tone";
import { PasswordField } from "@/features/users/components/password-field";
import { SessionList } from "@/features/users/components/session-list";
import { TrustedDeviceList } from "@/features/users/components/trusted-device-list";
import type {
  TrustedDevice,
  User,
  UserActionResult,
  UserSession,
} from "@/features/users/types/user";
import { getBackupCodesText, getPasswordError } from "@/features/users/utils";

/** Los textos de "Definir contraseña temporal", más el de la vacía. */
function getResetPasswordMessage(code: string | null, minLength: number) {
  if (!code) return undefined;
  if (code === "empty") return "Escribe o genera una contraseña.";
  if (code === "tooLong") return "Máximo 128 caracteres.";
  return `Necesita al menos ${minLength} caracteres.`;
}

/**
 * 2FA, sesiones, dispositivos de confianza y actividad. "Restablecer 2FA"
 * abre un panel que pide una contraseña temporal; su botón y los de sesiones
 * y dispositivos son inmediatos: no pasan por "Guardar" ni piden
 * confirmación. En la cuenta propia, "Restablecer 2FA"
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
  minPasswordLength,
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
  /** El de la política de Seguridad; el servidor vuelve a comprobarlo. */
  minPasswordLength: number;
  /** Restablece con la contraseña temporal y entrega el resultado a `onResult`. */
  onResetTwoFactor: (
    temporaryPassword: string,
    onResult: (result: UserActionResult) => void,
  ) => void;
  onRevokeSession: (sessionId: string) => void;
  onRevokeAllSessions: () => void;
  onRevokeTrustedDevice: (deviceId: string) => void;
  onRevokeAllTrustedDevices: () => void;
}) {
  const headingId = useId();
  const { twoFactorActive, backupCodesRemaining } = account;
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [resetTried, setResetTried] = useState(false);
  // El error del servidor, mientras el campo conserve la contraseña enviada.
  const [serverError, setServerError] = useState<{
    submitted: string;
    code: string;
  } | null>(null);
  const clientCode = getPasswordError(resetPassword, minPasswordLength) ?? null;
  const resetCode =
    (resetTried ? clientCode : null) ??
    (serverError?.submitted === resetPassword ? serverError.code : null);

  function closeReset() {
    setResetOpen(false);
    setResetPassword("");
    setResetTried(false);
    setServerError(null);
  }

  function submitReset() {
    setResetTried(true);
    if (clientCode || disabled) return;
    const submitted = resetPassword;
    onResetTwoFactor(submitted, (result) => {
      if (result.ok) {
        closeReset();
        return;
      }
      const code = result.fieldErrors?.temporaryPassword;
      setServerError(code ? { submitted, code } : null);
    });
  }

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
            aria-expanded={resetOpen}
            disabled={!twoFactorActive || isCurrentUser || disabled}
            onClick={() => setResetOpen(true)}
          >
            Restablecer 2FA
          </button>
        )}
        {canManage && resetOpen && twoFactorActive && !isCurrentUser && (
          <div
            className="flex flex-col gap-3 rounded-xl border border-line bg-surface-muted p-4"
            onKeyDown={(event) => {
              // El panel está dentro del formulario: Enter no debe guardarlo.
              if (
                event.key === "Enter" &&
                event.target instanceof HTMLInputElement
              ) {
                event.preventDefault();
                submitReset();
              }
            }}
          >
            <p className="text-compact leading-[1.45] text-ink-soft">
              Elige una contraseña temporal. La actual dejará de servir, y la
              nueva caduca a las 72 horas.
            </p>
            <PasswordField
              label="Contraseña temporal"
              placeholder={`Mínimo ${minPasswordLength} caracteres`}
              emptyLabel="Escribe o genera una"
              revealable
              value={resetPassword}
              error={getResetPasswordMessage(resetCode, minPasswordLength)}
              disabled={disabled}
              onChange={setResetPassword}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="crm-btn crm-btn-sm crm-btn-primary"
                disabled={disabled}
                onClick={submitReset}
              >
                Restablecer 2FA
              </button>
              <button
                type="button"
                className="crm-btn crm-btn-sm crm-btn-secondary"
                disabled={disabled}
                onClick={closeReset}
              >
                Cancelar
              </button>
            </div>
          </div>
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
