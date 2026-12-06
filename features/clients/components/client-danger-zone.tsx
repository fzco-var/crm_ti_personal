"use client";

import { useId, useState, type ReactNode } from "react";

/** Sin `ticketCount` (el rol no ve los tickets), no habla de ellos. */
function getConfirmText(ticketCount: number | null) {
  const tickets =
    ticketCount === 1
      ? " Su ticket quedará a nombre de «contacto eliminado»."
      : ` Sus ${ticketCount} tickets quedarán a nombre de «contacto eliminado».`;
  return `¿Seguro? Se borra para siempre.${ticketCount ? tickets : ""}`;
}

/**
 * `archivePending` y `deletePending` deshabilitan su botón mientras el
 * servidor responde. Si la eliminación falla, la confirmación sigue abierta
 * para reintentar. `canArchive` y `canDelete` muestran cada fila; sin
 * ninguna, no hay zona de peligro.
 */
export function ClientDangerZone({
  ticketCount,
  archived,
  disabled,
  canArchive,
  canDelete,
  archivePending = false,
  deletePending = false,
  onToggleArchived,
  onDelete,
}: {
  /** `null` si el rol no tiene `tickets.ver`. */
  ticketCount: number | null;
  archived: boolean;
  disabled: boolean;
  canArchive: boolean;
  canDelete: boolean;
  archivePending?: boolean;
  deletePending?: boolean;
  onToggleArchived: () => void;
  onDelete: () => void;
}) {
  const headingId = useId();
  const [confirming, setConfirming] = useState(false);

  function handleDelete() {
    if (confirming) onDelete();
    else setConfirming(true);
  }

  if (!canArchive && !canDelete) return null;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col divide-y divide-tone-red-line overflow-hidden rounded-card border border-tone-red-line bg-surface"
    >
      <h2 id={headingId} className="crm-heading px-7 py-5 text-tone-red-fg">
        Zona de peligro
      </h2>
      {canArchive && (
        <DangerRow
          title={archived ? "Restaurar contacto" : "Archivar contacto"}
          text={
            archived
              ? "Está archivado: no aparece en el listado ni en las búsquedas. Restáuralo para volver a verlo."
              : "Lo oculta del listado sin borrar su historial. Útil si ya no trabaja en la empresa."
          }
        >
          <button
            type="button"
            className="crm-btn crm-btn-md crm-btn-danger"
            disabled={disabled || archivePending || deletePending}
            onClick={onToggleArchived}
          >
            {archived ? "Restaurar" : "Archivar"}
          </button>
        </DangerRow>
      )}
      {canDelete && (
        <DangerRow
          title="Eliminar contacto"
          text={
            confirming
              ? getConfirmText(ticketCount)
              : "Borra el contacto para siempre. Si solo dejó la empresa, mejor archívalo."
          }
        >
          {confirming && !disabled && (
            <button
              type="button"
              className="crm-btn crm-btn-md crm-btn-secondary"
              disabled={deletePending}
              onClick={() => setConfirming(false)}
            >
              Cancelar
            </button>
          )}
          <button
            key="delete"
            type="button"
            className="crm-btn crm-btn-md crm-btn-danger-solid"
            disabled={disabled || deletePending || archivePending}
            onClick={handleDelete}
          >
            {deletePending
              ? "Eliminando…"
              : confirming && !disabled
                ? "Sí, eliminar definitivamente"
                : "Eliminar…"}
          </button>
        </DangerRow>
      )}
    </section>
  );
}

function DangerRow({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-7 py-5">
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
        <span className="text-field font-bold">{title}</span>
        <span aria-live="polite" className="text-sm text-ink-muted">
          {text}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
