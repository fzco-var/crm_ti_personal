import type { ReactNode } from "react";
import { Alert } from "@/components/alert";
import { SpinnerIcon } from "@/components/icons";

/** El `h1` del paso y su texto. */
export function StepHeading({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="text-2xl font-bold tracking-[-0.02em]">{title}</h1>
      <p className="text-field leading-normal text-ink-muted">{children}</p>
    </div>
  );
}

/** El aviso de error del campo; `id` es el destino de su `aria-describedby`. */
export function StepError({ id, children }: { id: string; children: string }) {
  return (
    <div id={id}>
      <Alert variant="danger">{children}</Alert>
    </div>
  );
}

/**
 * Botón principal a todo el ancho; con `loadingText`, deshabilitado y
 * girando. `disabled` lo deshabilita sin girar.
 */
export function SubmitButton({
  loadingText,
  icon,
  disabled = false,
  children,
}: {
  loadingText: string | null;
  icon: ReactNode;
  disabled?: boolean;
  children: string;
}) {
  return (
    <button
      type="submit"
      className="crm-btn crm-btn-primary crm-btn-lg w-full"
      disabled={disabled || loadingText !== null}
    >
      {loadingText ? (
        <>
          <SpinnerIcon size={18} className="crm-spinner" />
          <span>{loadingText}</span>
        </>
      ) : (
        <>
          <span>{children}</span>
          {icon}
        </>
      )}
    </button>
  );
}
