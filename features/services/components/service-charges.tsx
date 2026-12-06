"use client";

import { useId, useState, useTransition } from "react";
import { TONE_CLASSES } from "@/components/tone";
import { MoneyField } from "@/features/services/components/money-field";
import { translateServiceErrors } from "@/features/services/components/service-errors";
import {
  hasServiceFieldErrors,
  validateChargeAmounts,
  type ServiceFieldErrors,
} from "@/features/services/schemas";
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

/** La fila en edición: sus montos, si se intentó guardar y los errores del servidor. */
interface ChargeDraft {
  id: string;
  amount: number;
  chargeCost: number;
  tried: boolean;
  serverErrors: ServiceFieldErrors;
}

/** Lo que responde `onUpdateCharge`: si guardó y, si no, los errores de campo. */
export interface ChargeUpdateResult {
  ok: boolean;
  fieldErrors?: ServiceFieldErrors;
}

/**
 * Cobros del más reciente al más antiguo. "Marcar pagado", "Desmarcar" y
 * "Editar" guardan al instante y no cuentan como cambio del formulario.
 * "Desmarcar" pide confirmación en la misma fila, y solo una fila se edita a
 * la vez. Con `readOnly` (sin `servicios.editar`), no hay botones.
 */
export function ServiceCharges({
  charges,
  paidToday,
  disabled,
  readOnly = false,
  onMarkPaid,
  onUnmarkPaid,
  onUpdateCharge,
}: {
  charges: ServiceCharge[];
  /** `id` de los cobros marcados como pagados en esta visita. */
  paidToday: string[];
  disabled?: boolean;
  readOnly?: boolean;
  onMarkPaid: (charge: ServiceCharge) => void;
  onUnmarkPaid: (charge: ServiceCharge) => void;
  onUpdateCharge: (
    charge: ServiceCharge,
    amount: number,
    chargeCost: number,
  ) => Promise<ChargeUpdateResult>;
}) {
  const id = useId();
  const { pendingCount, pendingAmount } = getChargesSummary(charges);
  // El cobro que pide "¿Volver a pendiente?".
  const [confirmingId, setConfirmingId] = useState("");
  const [draft, setDraft] = useState<ChargeDraft | null>(null);
  const [saving, startSaving] = useTransition();
  const locked = disabled || saving;

  function startEdit(charge: ServiceCharge) {
    setConfirmingId("");
    setDraft({
      id: charge.id,
      amount: charge.amount,
      chargeCost: charge.cost,
      tried: false,
      serverErrors: {},
    });
  }

  function changeDraft(
    patch: Partial<Pick<ChargeDraft, "amount" | "chargeCost">>,
  ) {
    setDraft((current) =>
      current ? { ...current, ...patch, serverErrors: {} } : current,
    );
  }

  /** Valida en el navegador y, si pasa, guarda. Si falla, la fila sigue abierta. */
  function saveDraft(charge: ServiceCharge) {
    if (!draft || saving) return;
    const codes = validateChargeAmounts(
      charge.id,
      draft.amount,
      draft.chargeCost,
    );
    if (hasServiceFieldErrors(codes)) {
      setDraft({ ...draft, tried: true });
      return;
    }
    const { amount, chargeCost } = draft;
    startSaving(async () => {
      const result = await onUpdateCharge(charge, amount, chargeCost);
      if (result.ok) {
        setDraft(null);
        return;
      }
      setDraft((current) =>
        current
          ? { ...current, tried: true, serverErrors: result.fieldErrors ?? {} }
          : current,
      );
    });
  }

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
          <table className="crm-table min-w-[560px]">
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
                <th scope="col" className="relative w-[290px] py-2.5">
                  <span className="sr-only">Acción</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {charges.map((charge) => {
                const period = formatMonth(charge.period);
                const paid = charge.paidAt !== null;

                if (draft?.id === charge.id) {
                  const errors = translateServiceErrors(
                    {
                      ...draft.serverErrors,
                      ...validateChargeAmounts(
                        charge.id,
                        draft.amount,
                        draft.chargeCost,
                      ),
                    },
                    { mode: "edit", tried: draft.tried },
                  );
                  return (
                    <tr key={charge.id}>
                      <th scope="row" className="py-3 align-top font-semibold">
                        {period}
                      </th>
                      <td colSpan={2} className="py-3">
                        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(170px,100%),1fr))] gap-3">
                          <MoneyField
                            label={`Monto de ${period}`}
                            value={draft.amount}
                            suffix="CLP"
                            error={errors.amount}
                            disabled={locked}
                            onChange={(amount) => changeDraft({ amount })}
                          />
                          <MoneyField
                            label={`Costo de ${period}`}
                            value={draft.chargeCost}
                            suffix="CLP"
                            error={errors.chargeCost}
                            disabled={locked}
                            onChange={(chargeCost) =>
                              changeDraft({ chargeCost })
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3 text-right align-top">
                        <span className="flex flex-wrap items-center justify-end gap-2 pt-7">
                          <button
                            type="button"
                            className="crm-btn crm-btn-sm crm-btn-primary whitespace-nowrap"
                            aria-label={`Guardar el cobro de ${period}`}
                            disabled={locked}
                            onClick={() => saveDraft(charge)}
                          >
                            {saving ? "Guardando…" : "Guardar"}
                          </button>
                          <button
                            type="button"
                            className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                            aria-label={`Cancelar la edición del cobro de ${period}`}
                            disabled={saving}
                            onClick={() => setDraft(null)}
                          >
                            Cancelar
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                }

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
                            disabled={locked}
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
                      ) : (
                        <span className="flex flex-wrap items-center justify-end gap-2">
                          {paid ? (
                            <>
                              <span className="text-xs text-ink-muted">
                                {paidToday.includes(charge.id)
                                  ? "Pagado hoy"
                                  : `Pagado el día ${Number(charge.paidAt?.slice(8))}`}
                              </span>
                              {!readOnly && (
                                <button
                                  type="button"
                                  className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                                  aria-label={`Desmarcar el cobro de ${period}`}
                                  disabled={locked}
                                  onClick={() => {
                                    setDraft(null);
                                    setConfirmingId(charge.id);
                                  }}
                                >
                                  Desmarcar
                                </button>
                              )}
                            </>
                          ) : (
                            !readOnly && (
                              <button
                                type="button"
                                className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                                aria-label={`Marcar como pagado el cobro de ${period}`}
                                disabled={locked}
                                onClick={() => onMarkPaid(charge)}
                              >
                                Marcar pagado
                              </button>
                            )
                          )}
                          {!readOnly && (
                            <button
                              type="button"
                              className="crm-btn crm-btn-sm crm-btn-secondary whitespace-nowrap"
                              aria-label={`Editar el cobro de ${period}`}
                              disabled={locked || draft !== null}
                              onClick={() => startEdit(charge)}
                            >
                              Editar
                            </button>
                          )}
                        </span>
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
