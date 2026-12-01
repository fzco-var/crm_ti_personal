"use client";

import { useId } from "react";
import { FieldError } from "@/components/form-field";
import type { ClientFieldsProps } from "@/features/clients/components/form-field";
import { CLIENT_MAX_LENGTH } from "@/features/clients/constants";

export function NotesField({
  values,
  errors,
  onChange,
  original,
}: Pick<ClientFieldsProps, "values" | "errors" | "onChange" | "original">) {
  const id = useId();
  const errorId = `${id}-error`;
  const modified = original && values.notes !== original.notes;

  return (
    <section aria-labelledby={`${id}-label`} className="crm-card gap-3">
      <label id={`${id}-label`} htmlFor={id} className="crm-heading">
        Notas
        {!original && (
          <span className="text-sm font-medium text-ink-muted">
            {" "}
            (opcional)
          </span>
        )}
        {modified && (
          <span className="text-xs font-bold text-accent"> · modificado</span>
        )}
      </label>
      <textarea
        id={id}
        rows={3}
        className="crm-textarea"
        placeholder={
          original
            ? undefined
            : "Horario preferido, cómo prefiere que lo contactes, accesos al edificio…"
        }
        value={values.notes}
        maxLength={CLIENT_MAX_LENGTH.notes}
        aria-invalid={errors.notes ? true : undefined}
        aria-describedby={errors.notes ? errorId : undefined}
        onChange={(event) => onChange({ notes: event.target.value })}
      />
      <FieldError id={errorId}>{errors.notes}</FieldError>
    </section>
  );
}
