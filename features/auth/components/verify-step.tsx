"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeftIcon, CheckIcon } from "@/components/icons";
import { LoginCard } from "@/features/auth/components/login-frame";
import {
  StepError,
  StepHeading,
  SubmitButton,
} from "@/features/auth/components/login-parts";
import { startSession, trustDevice } from "@/features/auth/storage";
import type { CodeMode } from "@/features/auth/types/auth";
import { useAuthDelay } from "@/features/auth/use-auth-delay";
import { useLoginGate } from "@/features/auth/use-login-gate";
import {
  findActiveUserByEmail,
  getGreetingName,
  isDemoBackupCode,
  isDemoTotpCode,
  isTotpFormat,
} from "@/features/auth/utils";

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

/** El error de validación previo a la carga, o `null` si el formato sirve. */
function getFormatError(mode: CodeMode, code: string) {
  if (mode === "backup") {
    return code.trim() ? null : "Escribe un código de respaldo.";
  }
  if (!code) return "Escribe el código de 6 dígitos.";
  return isTotpFormat(code) ? null : "El código tiene 6 dígitos.";
}

/** `bfcacheId` reinicia el formulario al entrar por un enlace, no con atrás. */
export function VerifyStep() {
  const { bfcacheId } = useRouter();
  return <VerifyGate key={bfcacheId} />;
}

function VerifyGate() {
  const gate = useLoginGate(2);
  // La guarda solo está lista con un correo de una cuenta activa.
  const user =
    gate.ready && gate.pending && findActiveUserByEmail(gate.pending.email);
  if (!user) return <LoginCard step={2} loading />;

  return <VerifyForm userId={user.id} name={getGreetingName(user)} />;
}

function VerifyForm({ userId, name }: { userId: string; name: string }) {
  const router = useRouter();
  const id = useId();
  const errorId = `${id}-error`;
  const helpId = `${id}-help`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<CodeMode>("totp");
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { loadingText, run } = useAuthDelay();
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

    const formatError = getFormatError(mode, code);
    if (formatError) {
      setError(formatError);
      return;
    }

    setError(null);
    run("Verificando…", () => {
      if (mode === "totp" && !isDemoTotpCode(code)) {
        setError(
          "Código inválido o vencido. Espera el siguiente e inténtalo otra vez.",
        );
        return;
      }
      if (mode === "backup" && !isDemoBackupCode(code)) {
        setError(
          "Código de respaldo inválido. Revisa que lo hayas copiado bien.",
        );
        return;
      }
      if (trust) trustDevice(userId);
      startSession(userId, "password");
      router.replace("/dashboard");
    });
  }

  return (
    <LoginCard step={2} name={name} onSubmit={handleSubmit}>
      <StepHeading title={texts.title}>{texts.description}</StepHeading>

      {error && <StepError id={errorId}>{error}</StepError>}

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
