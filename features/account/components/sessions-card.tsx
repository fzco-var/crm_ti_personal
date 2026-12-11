"use client";

import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import {
  revokeOtherSessions,
  revokeOwnSession,
  revokeOwnTrustedDevice,
  revokeOwnTrustedDevices,
} from "@/features/account/actions";
import type {
  AccountSessionsResult,
  TrustedDevicesResult,
} from "@/features/account/types/account";
import { getClosedSessionsText } from "@/features/account/utils";
import { SessionList } from "@/features/users/components/session-list";
import { TrustedDeviceList } from "@/features/users/components/trusted-device-list";
import type { TrustedDevice, UserSession } from "@/features/users/types/user";
import { getRevokedDevicesText } from "@/features/users/utils";

type Notice = { variant: "success" | "danger"; text: string } | null;

/**
 * Tarjeta "Sesiones": las sesiones propias y, debajo, los dispositivos de
 * confianza. "Cerrar", "Cerrar las otras sesiones", "Revocar" y "Revocar
 * todos" son inmediatos y no piden código; revocar el dispositivo de este
 * navegador no cierra la sesión. Las listas las guarda la página, porque
 * cambiar la contraseña o el teléfono también las cambia.
 */
export function SessionsCard({
  sessions,
  trustedDevices,
  onSessionsChange,
  onTrustedDevicesChange,
}: {
  sessions: UserSession[];
  trustedDevices: TrustedDevice[];
  onSessionsChange: (sessions: UserSession[]) => void;
  onTrustedDevicesChange: (devices: TrustedDevice[]) => void;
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

  function runDevices(
    action: () => Promise<TrustedDevicesResult>,
    getNotice: (revoked: number) => string,
  ) {
    if (pending) return;
    setNotice(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setNotice({ variant: "danger", text: result.formError });
        return;
      }
      const revoked = Math.max(
        0,
        trustedDevices.length - result.trustedDevices.length,
      );
      onTrustedDevicesChange(result.trustedDevices);
      setNotice({ variant: "success", text: getNotice(revoked) });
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
          run(revokeOtherSessions, getClosedSessionsText)
        }
      />

      <TrustedDeviceList
        className="border-t border-line-soft pt-5"
        devices={trustedDevices}
        disabled={pending}
        onRevokeDevice={(deviceId) =>
          runDevices(
            () => revokeOwnTrustedDevice(deviceId),
            () => "Dispositivo revocado.",
          )
        }
        onRevokeAllDevices={() =>
          runDevices(revokeOwnTrustedDevices, getRevokedDevicesText)
        }
      />
    </section>
  );
}
