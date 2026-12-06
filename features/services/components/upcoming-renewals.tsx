import { ClockIcon } from "@/components/icons";
import { RENEWAL_URGENT_DAYS } from "@/features/services/constants";
import type { Client } from "@/features/clients/types/client";
import type { Service } from "@/features/services/types/service";
import {
  formatCLP,
  getRenewalDays,
  getServiceCompany,
  getUpcomingRenewals,
} from "@/features/services/utils";

/**
 * Activos que renuevan en 30 días; se oculta si no hay ninguno. Mientras se
 * guarda una renovación, los botones quedan deshabilitados y el del servicio
 * `pendingId` dice "Guardando…". Sin `onRenew` (el rol no tiene
 * `servicios.editar`), no hay "Registrar renovación".
 */
export function UpcomingRenewals({
  services,
  clients,
  today,
  pendingId = "",
  disabled = false,
  onRenew,
}: {
  services: Service[];
  clients: Client[];
  today: string;
  pendingId?: string;
  disabled?: boolean;
  onRenew?: (service: Service) => void;
}) {
  const upcoming = getUpcomingRenewals(services, today);
  if (upcoming.length === 0) return null;

  return (
    <section
      aria-labelledby="upcoming-renewals-title"
      className="flex flex-col gap-3 rounded-tile border border-tone-amber-line bg-tone-amber-bg px-5 py-[18px]"
    >
      <h2
        id="upcoming-renewals-title"
        className="flex items-center gap-2 text-field font-bold text-tone-amber-fg"
      >
        <ClockIcon className="text-tone-amber-dot" />
        Próximas renovaciones (30 días)
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-2">
        {upcoming.map((service) => {
          const days = getRenewalDays(service, today);
          return (
            <li
              key={service.id}
              className="flex items-center gap-3 rounded-control border border-tone-amber-line bg-surface px-3 py-2.5"
            >
              <span
                className={`w-[46px] flex-none text-center font-mono text-compact font-bold ${
                  days <= RENEWAL_URGENT_DAYS ? "text-danger" : "text-warning"
                }`}
              >
                {days === 0 ? "hoy" : `${days} d`}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-compact font-bold text-ink">
                  {service.name}
                </span>
                <span className="text-xs text-ink-muted">
                  {getServiceCompany(clients, service) || "Sin contacto"} ·{" "}
                  {formatCLP(service.charge)} / {service.period}
                </span>
              </span>
              {service.autoRenew ? (
                <span className="flex-none text-xs font-semibold text-ink-muted">
                  Automática
                </span>
              ) : (
                onRenew && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRenew(service)}
                    aria-label={`Registrar renovación de ${service.name}`}
                    className="crm-btn crm-btn-sm flex-none border-tone-amber-line bg-surface px-2.5 text-xs text-tone-amber-fg hover:bg-tone-amber-bg"
                  >
                    {pendingId === service.id
                      ? "Guardando…"
                      : "Registrar renovación"}
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
