"use client";

import { useId } from "react";
import type { ServiceActivity } from "@/features/services/types/service";
import { toLocalDate } from "@/features/services/utils";
import { formatDate } from "@/features/tickets/utils";

/** "10 dic 2026, 14:30", en la fecha y la hora locales del navegador. */
function formatWhen(createdAt: string) {
  const time = new Date(createdAt).toLocaleTimeString("es-CL", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${formatDate(toLocalDate(createdAt))}, ${time}`;
}

/**
 * Lo que pasó con el servicio, de lo más reciente a lo más antiguo. Solo se
 * monta en el navegador: la hora local no se conoce en el servidor.
 */
export function ServiceHistory({ entries }: { entries: ServiceActivity[] }) {
  const id = useId();

  return (
    <section aria-labelledby={id} className="crm-card gap-2 p-6">
      <h2 id={id} className="text-base font-bold">
        Historial
      </h2>
      {entries.length === 0 ? (
        <p className="text-compact text-ink-muted">Sin actividad registrada.</p>
      ) : (
        <ul className="flex flex-col gap-2.5 text-compact leading-[1.45]">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-0.5">
              <span className="text-ink-soft">{entry.text}</span>
              <span className="text-xs text-ink-muted">
                {formatWhen(entry.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
