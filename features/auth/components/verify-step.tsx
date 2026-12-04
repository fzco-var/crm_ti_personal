"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { ArrowLeftIcon, CheckIcon } from "@/components/icons";
import { LoginCard } from "@/features/auth/components/login-frame";
import {
  StepError,
  StepHeading,
  SubmitButton,
} from "@/features/auth/components/login-parts";
import { submitCode } from "@/features/auth/actions";
import { writeLastActivity } from "@/features/auth/storage";
import type { CodeMode } from "@/features/auth/types/auth";
import { getCodeFormatError } from "@/features/auth/utils";

const MODES = {
  totp: {
    title: "Código de verificación",
    description:
      "Abre tu app autenticadora y escribe el código de 6 dígitos de CRM TI.",
    label: "Código",
    help: "El código se renueva cada 30 segundos.",
    switchText: "Usar un código de respaldo",
  },
  backup: {
    title: "Código de respaldo",
    description:
      "Escribe uno de los códigos de respaldo que guardaste al activar la 2FA.",
    label: "Código de respaldo",
    help: "Tiene 8 caracteres; el guion es opcional.",
    switchText: "Usar la app autenticadora",
  },
} satisfies Record<CodeMode, unknown>;

/** `bfcacheId` reinicia el formulario al entrar por un enlace, no con atrás. */
export function VerifyStep({ name }: { name: string }) {
  const { bfcacheId } = useRouter();
  return <VerifyForm key={bfcacheId} name={name} />;
}

function VerifyForm({ name }: { name: string }) {
  const id = useId();
  const errorId = `${id}-error`;
  const helpId = `${id}-help`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<CodeMode>("totp");
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<{
    text: string;
    expired: boolean;
  } | null>(null);
  const [isPending, startTransition] = useTransition();
  const loadingText = isPending ? "Verificando…" : null;
  const texts = MODES[mode];

  function switchMode() {
    setMode(mode === "totp" ? "backup" : "totp");
    setCode("");
    setError(null);
    // El campo es el mismo nodo en los dos modos: se puede enfocar ya.
    inputRef.current?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loadingText) return;

    const formatError = getCodeFormatError(mode, code);
    if (formatError) {
      setError({ text: formatError, expired: false });
      return;
    }

    setError(null);
    startTransition(async () => {
      // Si acierta, la acción crea la sesión y redirige a `next`. Enviar
      // cuenta como actividad: una hora vieja no cierra la sesión nueva.
      writeLastActivity(new Date());
      const result = await submitCode({ mode, code, trustDevice: trust });
      if (!result.ok) {
        setError({ text: result.error, expired: result.expired === true });
      }
    });
  }

  return (
    <LoginCard step={2} name={name} onSubmit={handleSubmit}>
      <StepHeading title={texts.title}>{texts.description}</StepHeading>

      {error && (
        <div className="flex flex-col gap-2">
          <StepError id={errorId}>{error.text}</StepError>
          {error.expired && (
            <Link
              href="/login"
              className="crm-link crm-hit self-start text-sm text-ink-soft hover:text-ink"
            >
              Volver al paso 1
            </Link>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-code`} className="crm-label">
          {texts.label}
        </label>
        <input
          ref={inputRef}
          id={`${id}-code`}
          name="code"
          type="text"
          spellCheck={false}
          className={
            mode === "totp"
              ? "crm-field h-16 text-center font-mono text-[1.875rem] tracking-[0.5em]"
              : "crm-field font-mono uppercase"
          }
          {...(mode === "totp"
            ? {
                inputMode: "numeric",
                autoComplete: "one-time-code",
                maxLength: 6,
                placeholder: "000000",
              }
            : { autoComplete: "off", maxLength: 9, placeholder: "ABCD-1234" })}
          value={code}
          onChange={(event) => {
            setCode(
              mode === "backup"
                ? event.target.value.toUpperCase()
                : event.target.value,
            );
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : helpId}
        />
        <p id={helpId} className="text-compact text-ink-muted">
          {texts.help}
        </p>
      </div>

      <label className="-mt-2 text-ink">
        <input
          type="checkbox"
          name="trust"
          className="crm-checkbox"
          checked={trust}
          onChange={(event) => setTrust(event.target.checked)}
        />
        Confiar en este dispositivo por 30 días
      </label>

      <SubmitButton loadingText={loadingText} icon={<CheckIcon size={18} />}>
        Verificar y entrar
      </SubmitButton>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link
          href="/login/password"
          className="crm-hit -ml-1 flex min-h-10 items-center gap-1.5 rounded-lg pr-2 pl-1 font-semibold text-ink-soft hover:text-ink"
        >
          <ArrowLeftIcon />
          Volver
        </Link>
        <button
          type="button"
          className="crm-link crm-hit text-ink-soft hover:text-ink"
          onClick={switchMode}
        >
          {texts.switchText}
        </button>
      </div>
    </LoginCard>
  );
}
