"use client";

import { useId, useState } from "react";
import { TONE_CLASSES } from "@/components/tone";
import type { ServiceCharge } from "@/features/services/types/service";
import {
  formatCLP,
  formatMonth,
  getChargesSummary,
} from "@/features/services/utils";

function getPendingText(count: number, amount: number) {
  const label =
    count === 1 ? "1 cobro pendiente" : `${count} cobros pendientes`;
  return `${label} · ${formatCLP(amount)}`;
}

/**
 * Cobros del más reciente al más antiguo. "Marcar pagado" y "Desmarcar"
 * guardan al instante y no cuentan como cambio del formulario. "Desmarcar"
 * pide confirmación en la misma fila.
 */
export function ServiceCharges({
  charges,
  paidToday,
  disabled,
  onMarkPaid,
  onUnmarkPaid,
}: {
  charges: ServiceCharge[];
  /** `id` de los cobros marcados como pagados en esta visita. */
  paidToday: string[];
  disabled?: boolean;
  onMarkPaid: (charge: ServiceCharge) => void;
  onUnmarkPaid: (charge: ServiceCharge) => void;
}) {
  const id = useId();
  const { pendingCount, pendingAmount } = getChargesSummary(charges);
  // El cobro que pide "¿Volver a pendiente?".
  const [confirmingId, setConfirmingId] = useState("");

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-heading`} className="crm-heading">
          Cobros al cliente
        </h2>
        <span
          className={`text-compact font-bold ${
            pendingCount ? "text-tone-orange-fg" : "text-tone-green-fg"
          }`}
        >
          {pendingCount
            ? getPendingText(pendingCount, pendingAmount)
            : "Todo al día"}
        </span>
      </div>

      {charges.length === 0 ? (
        <p className="text-sm text-ink-muted">Aún no hay cobros registrados.</p>
      ) : (
        <div className="crm-table-wrap rounded-xl border border-line">
          <table className="crm-table min-w-[520px]">
            <thead>
              <tr>
                <th scope="col" className="py-2.5">
                  Periodo
                </th>
                <th scope="col" className="py-2.5">
                  Monto
                </th>
                <th scope="col" className="py-2.5">
                  Estado
                </th>
                {/* `relative` evita que el texto oculto desborde la página. */}
                <th scope="col" className="relative w-[240px] py-2.5">
                  <span className="sr-only">Acción</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {charges.map((charge) => {
                const period = formatMonth(charge.period);
                const paid = charge.paidAt !== null;
                return (
                  <tr key={charge.id}>
                    <th scope="row" className="py-3 font-semibold">
                      {period}
                    </th>
                    <td className="py-3 font-mono">
                      {formatCLP(charge.amount)}
                    </td>
                    <td className="py-3">
                      <span
                        className={`crm-badge ${TONE_CLASSES[paid ? "green" : "orange"]}`}
                      >
                        {paid ? "Pagado" : "Pendiente"}
                      </span>
                    </td>
                    <td className="py-2 text-right">
                      {paid && confirmingId === charge.id ? (
                        <span className="flex flex-wrap items-center justify-end gap-2">
                          <span className="text-xs font-semibold text-ink">
                            ¿Volver a pendiente?
                          </span>
                          <button
                            type="button"
                            className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                            aria-label={`Sí, desmarcar el cobro de ${period}`}
                            disabled={disabled}
                            onClick={() => {
                              setConfirmingId("");
                              onUnmarkPaid(charge);
                            }}
                          >
                            Sí, desmarcar
                          </button>
                          <button
                            type="button"
                            className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                            aria-label={`Cancelar: el cobro de ${period} sigue pagado`}
                            onClick={() => setConfirmingId("")}
                          >
                            Cancelar
                          </button>
                        </span>
                      ) : paid ? (
                        <span className="flex flex-wrap items-center justify-end gap-2">
                          <span className="text-xs text-ink-muted">
                            {paidToday.includes(charge.id)
                              ? "Pagado hoy"
                              : `Pagado el día ${Number(charge.paidAt?.slice(8))}`}
                          </span>
                          <button
                            type="button"
                            className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                            aria-label={`Desmarcar el cobro de ${period}`}
                            disabled={disabled}
                            onClick={() => setConfirmingId(charge.id)}
                          >
                            Desmarcar
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                          aria-label={`Marcar como pagado el cobro de ${period}`}
                          disabled={disabled}
                          onClick={() => onMarkPaid(charge)}
                        >
                          Marcar pagado
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
