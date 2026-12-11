"use client";

import { useState } from "react";
import { PasswordCard } from "@/features/account/components/password-card";
import { SessionsCard } from "@/features/account/components/sessions-card";
import { TwoFactorCard } from "@/features/account/components/two-factor-card";
import type { Account } from "@/features/account/types/account";
import type { TrustedDevice, UserSession } from "@/features/users/types/user";
import { getFullName } from "@/features/users/utils";
import { getInitials } from "@/lib/text";

/**
 * `/account`: la cabecera y las tarjetas de la cuenta propia. Sin miga de pan
 * ni "Guardar" común: cada botón es inmediato. Guarda las listas de sesiones
 * y de dispositivos de confianza, que repintan "Sesiones", "Contraseña" y
 * "Verificación en dos pasos".
 */
export function AccountView({
  account,
  sessions: initialSessions,
  trustedDevices: initialTrustedDevices,
  minPasswordLength,
}: {
  account: Account;
  sessions: UserSession[];
  trustedDevices: TrustedDevice[];
  /** El de la política de Seguridad; el servidor vuelve a comprobarlo. */
  minPasswordLength: number;
}) {
  const [sessions, setSessions] = useState(initialSessions);
  const [trustedDevices, setTrustedDevices] = useState(initialTrustedDevices);
  const fullName = getFullName(account);

  return (
    <div className="crm-content">
      <div className="flex min-w-0 items-center gap-4">
        <span
          aria-hidden="true"
          className="flex size-14 flex-none items-center justify-center rounded-full bg-ink font-mono text-brand font-medium text-ink-inverse"
        >
          {getInitials(account.firstName, account.lastName)}
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
            Mi cuenta
          </h1>
          <span className="text-sm break-words text-ink-muted">
            {fullName} · <span className="break-words">{account.email}</span> ·{" "}
            {account.roleName || "Sin rol"}
          </span>
        </div>
      </div>

      <div className="flex max-w-[760px] flex-col gap-6">
        <PasswordCard
          account={account}
          minPasswordLength={minPasswordLength}
          onSessionsChange={setSessions}
          onTrustedDevicesChange={setTrustedDevices}
        />
        <TwoFactorCard
          account={account}
          onSessionsChange={setSessions}
          onTrustedDevicesChange={setTrustedDevices}
        />
        <SessionsCard
          sessions={sessions}
          trustedDevices={trustedDevices}
          onSessionsChange={setSessions}
          onTrustedDevicesChange={setTrustedDevices}
        />
      </div>
    </div>
  );
}
