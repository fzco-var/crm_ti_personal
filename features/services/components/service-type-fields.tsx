"use client";

import { useId } from "react";
import { OWN_PROVIDER, SERVICE_TYPES } from "@/features/services/constants";
import type {
  ServiceFormValues,
  ServiceType,
} from "@/features/services/types/service";

/**
 * Mantención deja el costo en 0 (tu tiempo no cuenta). En la edición
 * (`original`), además fija el proveedor en "Tú", y salir de Mantención lo
 * vacía.
 */
export function ServiceTypeFields({
  values,
  onChange,
  original,
  disabled,
}: {
  values: ServiceFormValues;
  onChange: (changes: Partial<ServiceFormValues>) => void;
  original?: ServiceFormValues;
  disabled?: boolean;
}) {
  const id = useId();

  function pick(type: ServiceType) {
    if (type === "Mantención") {
      onChange(
        original
          ? { type, provider: OWN_PROVIDER, cost: 0 }
          : { type, cost: 0 },
      );
    } else if (original && values.type === "Mantención") {
      onChange({ type, provider: "" });
    } else {
      onChange({ type });
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 id={`${id}-heading`} className="crm-heading">
          {original ? "Tipo de servicio" : "¿Qué tipo de servicio es?"}
        </h2>
        {original && values.type !== original.type && (
          <span className="text-xs font-bold text-accent">· modificado</span>
        )}
      </div>
      <fieldset className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-2.5">
        <legend className="sr-only">Tipo de servicio</legend>
        {SERVICE_TYPES.map(({ value, description }) => (
          <label key={value} className="crm-option">
            <input
              type="radio"
              name={`${id}-type`}
              value={value}
              checked={values.type === value}
              disabled={disabled}
              onChange={() => pick(value)}
            />
            <span className="flex flex-col gap-1">
              <span className="text-sm font-bold">{value}</span>
              <span className="text-compact leading-[1.45] text-ink-soft">
                {description}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}
