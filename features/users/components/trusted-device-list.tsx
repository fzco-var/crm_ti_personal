"use client";

import { TONE_CLASSES } from "@/components/tone";
import { useNow } from "@/components/use-today";
import type { TrustedDevice } from "@/features/users/types/user";
import {
  formatTrustedDevicePeriod,
  formatTrustedDeviceUse,
} from "@/features/users/utils";

/**
 * Los dispositivos de confianza vigentes de un usuario: total, filas con
 * dispositivo, IP, periodo y último uso, y los botones para revocarlos. El de
 * este navegador lleva "Este navegador" y también se puede revocar: no cierra
 * la sesión. Los usan `/users/[id]` y `/account`. Con `readOnly` no hay
 * botones.
 */
export function TrustedDeviceList({
  devices,
  disabled,
  readOnly = false,
  onRevokeDevice,
  onRevokeAllDevices,
  className = "",
}: {
  devices: TrustedDevice[];
  disabled: boolean;
  readOnly?: boolean;
  onRevokeDevice: (deviceId: string) => void;
  onRevokeAllDevices: () => void;
  className?: string;
}) {
  const now = useNow();

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">Dispositivos de confianza</span>
        <span className="font-mono text-compact">{devices.length}</span>
      </div>
      <span className="text-compact text-ink-muted">
        Entran sin pedir el código 2FA hasta su vencimiento.
      </span>
      {!readOnly && (
        <span className="text-compact text-ink-muted">
          Revocar no cierra las sesiones abiertas; ciérralas en Sesiones
          abiertas.
        </span>
      )}
      {devices.length === 0 ? (
        <span className="text-compact text-ink-muted">
          No hay dispositivos de confianza.
        </span>
      ) : (
        <ul className="flex flex-col divide-y divide-line-soft">
          {devices.map((device) => (
            <li
              key={device.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 first:pt-0 last:pb-0"
            >
              <span className="flex min-w-0 flex-[1_1_160px] flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold break-words">
                    {device.device}
                  </span>
                  {device.isCurrent && (
                    <span className={`crm-badge ${TONE_CLASSES.green}`}>
                      Este navegador
                    </span>
                  )}
                </span>
                <span className="font-mono text-xs break-all text-ink-muted">
                  {device.ip || "IP desconocida"}
                </span>
                <span className="text-xs text-ink-muted">
                  {formatTrustedDevicePeriod(
                    device.createdAt,
                    device.expiresAt,
                  )}
                </span>
                {now !== null && (
                  <span className="text-xs text-ink-muted">
                    {formatTrustedDeviceUse(device.lastUsedAt, now)}
                  </span>
                )}
              </span>
              {!readOnly && (
                <button
                  type="button"
                  className="crm-btn crm-btn-sm crm-btn-secondary"
                  aria-label={`Revocar la confianza en ${device.device}`}
                  disabled={disabled}
                  onClick={() => onRevokeDevice(device.id)}
                >
                  Revocar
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
          disabled={devices.length === 0 || disabled}
          onClick={onRevokeAllDevices}
        >
          Revocar todos
        </button>
      )}
    </div>
  );
}
