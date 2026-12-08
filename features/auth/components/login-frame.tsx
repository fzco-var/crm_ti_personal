"use client";

import type { FormEventHandler, ReactNode } from "react";
import { LogoIcon } from "@/components/icons";
import { DEMO_HINT } from "@/features/auth/constants";
import { LoginSteps } from "@/features/auth/components/login-steps";
import { useClock } from "@/features/auth/use-clock";
import {
  formatClockTime,
  formatHeaderDate,
  getStepCaption,
} from "@/features/auth/utils";

/** Armazón de las pantallas de inicio de sesión: cabecera, contenido y pie. */
export function LoginFrame({ children }: { children: ReactNode }) {
  const clock = useClock();

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-canvas text-ink">
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-7 sm:px-10">
        <span className="flex items-center gap-2.5 text-brand font-bold tracking-[-0.01em]">
          <span className="flex size-[30px] items-center justify-center rounded-lg bg-ink text-ink-inverse">
            <LogoIcon />
          </span>
          CRM TI
        </span>
        <span className="min-h-5 font-mono text-compact text-ink-muted">
          {clock ? formatHeaderDate(clock) : null}
        </span>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-8 px-4 pt-6 pb-14">
        {children}
      </main>

      <footer className="flex flex-wrap justify-center gap-x-6 gap-y-2 px-4 pt-5 pb-7 text-compact text-ink-muted sm:px-10">
        <span>Acceso privado</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono">v0.1.0</span>
        <span aria-hidden="true">·</span>
        <span>© 2026 Martín Vidal</span>
      </footer>
    </div>
  );
}

/**
 * Hora y saludo, la tarjeta con el progreso y el formulario, y la nota de
 * ejemplo (solo en desarrollo: fuera de él no se pinta ni el `<p>`). Muestra
 * "Cargando inicio de sesión…" hasta conocer la hora y mientras `loading` sea
 * verdadero.
 */
export function LoginCard({
  step,
  name,
  loading = false,
  onSubmit,
  children,
}: {
  /** El paso actual, desde 0. */
  step: number;
  /** El nombre del saludo, desde el paso 2. */
  name?: string;
  loading?: boolean;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  children?: ReactNode;
}) {
  const clock = useClock();

  if (!clock || loading) {
    return (
      <p role="status" className="text-base text-ink-muted">
        Cargando inicio de sesión…
      </p>
    );
  }

  return (
    <>
      <div className="flex flex-col items-center gap-1.5 text-center">
        <span className="font-mono text-[4rem] leading-none font-medium tracking-[-0.04em] text-ink">
          {formatClockTime(clock)}
        </span>
        <span className="text-base text-ink-muted">
          {getStepCaption(step, clock.getHours(), name)}
        </span>
      </div>

      <div className="flex w-full max-w-[440px] flex-col gap-4">
        <form
          noValidate
          onSubmit={onSubmit}
          className="crm-card crm-card-raised gap-6 p-6 sm:p-8"
        >
          <LoginSteps current={step} />
          {children}
        </form>
        {process.env.NODE_ENV === "development" ? (
          <p className="text-center text-xs text-ink-muted">{DEMO_HINT}</p>
        ) : null}
      </div>
    </>
  );
}
