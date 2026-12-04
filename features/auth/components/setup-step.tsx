"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { Alert } from "@/components/alert";
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
} from "@/components/icons";
import {
  confirmTwoFactorSetup,
  skipTwoFactorSetup,
} from "@/features/auth/actions";
import { LoginCard } from "@/features/auth/components/login-frame";
import {
  StepError,
  StepHeading,
  SubmitButton,
} from "@/features/auth/components/login-parts";
import { writeLastActivity } from "@/features/auth/storage";
import { getCodeFormatError } from "@/features/auth/utils";

const COPIED_MS = 2000;
const BACKUP_FILE_NAME = "crm-ti-codigos-de-respaldo.txt";

/** Lo que necesita la fase 1; `null` cuando la página se vuelve a pintar tras confirmar. */
export interface SetupData {
  qrDataUrl: string;
  manualKey: string; // en grupos de 4
  canSkip: boolean; // "Exigir 2FA" desactivada
}

type StepErrorState = { text: string; expired: boolean } | null;

/**
 * `/login/setup`: fase 1 (escanear y confirmar el primer código) y fase 2
 * (los códigos de respaldo). `bfcacheId` reinicia el formulario al entrar por
 * un enlace, no con atrás.
 */
export function SetupStep(props: {
  name: string;
  email: string;
  setup: SetupData | null;
}) {
  const { bfcacheId } = useRouter();
  return <SetupFlow key={bfcacheId} {...props} />;
}

function SetupFlow({
  name,
  email,
  setup,
}: {
  name: string;
  email: string;
  setup: SetupData | null;
}) {
  // Los códigos solo están en la respuesta de confirmTwoFactorSetup: se
  // guardan aquí para la fase 2.
  const [confirmed, setConfirmed] = useState<{
    backupCodes: string[];
    next: string;
  } | null>(null);

  if (confirmed) {
    return (
      <BackupCodesPhase
        name={name}
        email={email}
        backupCodes={confirmed.backupCodes}
        next={confirmed.next}
      />
    );
  }
  // Tras confirmar, la sesión ya existe: sin códigos no hay nada que mostrar.
  if (!setup) {
    return (
      <LoginCard step={2} name={name}>
        <StepHeading title="Verificación en dos pasos activada">
          Ya puedes entrar al CRM.
        </StepHeading>
        <Link
          href="/dashboard"
          className="crm-btn crm-btn-primary crm-btn-lg w-full"
        >
          Entrar al CRM
        </Link>
      </LoginCard>
    );
  }
  return <ScanPhase name={name} setup={setup} onConfirmed={setConfirmed} />;
}

/** "Copiada" o "Copiados" durante 2 s tras copiar al portapapeles. */
function useCopied() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // Sin permiso o sin contexto seguro: no hace nada.
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }

  return { copied, copy };
}

// ── Fase 1 — Escanear ─────────────────────────────────────────────────────

function ScanPhase({
  name,
  setup,
  onConfirmed,
}: {
  name: string;
  setup: SetupData;
  onConfirmed: (value: { backupCodes: string[]; next: string }) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const keyId = `${id}-key`;
  const [code, setCode] = useState("");
  const [error, setError] = useState<StepErrorState>(null);
  const [action, setAction] = useState<"confirm" | "skip" | null>(null);
  const [isPending, startTransition] = useTransition();
  const { copied, copy } = useCopied();
  const busy = isPending ? action : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const formatError = getCodeFormatError("totp", code);
    if (formatError) {
      setError({ text: formatError, expired: false });
      return;
    }

    setError(null);
    setAction("confirm");
    startTransition(async () => {
      // La acción crea la sesión. Enviar cuenta como actividad: una hora
      // vieja no cierra la sesión nueva.
      writeLastActivity(new Date());
      const result = await confirmTwoFactorSetup({ code });
      if (!result.ok) {
        setError({ text: result.error, expired: result.expired === true });
        return;
      }
      onConfirmed({ backupCodes: result.backupCodes, next: result.next });
    });
  }

  function handleSkip() {
    if (busy) return;
    setError(null);
    setAction("skip");
    startTransition(async () => {
      // Si se puede omitir, la acción crea la sesión y redirige a `next`.
      writeLastActivity(new Date());
      const result = await skipTwoFactorSetup();
      if (!result.ok) {
        setError({ text: result.error, expired: result.expired === true });
      }
    });
  }

  return (
    <LoginCard step={2} name={name} onSubmit={handleSubmit}>
      <StepHeading title="Configura la verificación en dos pasos">
        Escanea el código QR con tu app autenticadora (Google Authenticator,
        Microsoft Authenticator, 1Password…).
      </StepHeading>

      <div className="flex justify-center">
        {/* Data URL generada en el servidor: next/image no aporta nada. El PNG
            trae su propio fondo blanco, legible también en tema oscuro. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={setup.qrDataUrl}
          alt="Código QR para tu app autenticadora"
          width={176}
          height={176}
          className="size-44 rounded-lg border border-line [image-rendering:pixelated]"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <p id={keyId} className="text-compact text-ink-muted">
          ¿No puedes escanearlo? Escribe esta clave:
        </p>
        <div className="flex items-center gap-2 rounded-control border border-line bg-surface-muted py-1.5 pr-1.5 pl-3.5">
          <code
            aria-labelledby={keyId}
            className="min-w-0 flex-1 font-mono text-sm break-words text-ink"
          >
            {setup.manualKey}
          </code>
          <button
            type="button"
            className="crm-btn crm-btn-secondary crm-btn-sm flex-none"
            onClick={() => copy(setup.manualKey.replace(/\s/g, ""))}
          >
            {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
            <span aria-live="polite">{copied ? "Copiada" : "Copiar"}</span>
          </button>
        </div>
      </div>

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
          Código de 6 dígitos
        </label>
        <input
          id={`${id}-code`}
          name="code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="000000"
          spellCheck={false}
          className="crm-field h-16 text-center font-mono text-[1.875rem] tracking-[0.5em]"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
      </div>

      <SubmitButton
        loadingText={busy === "confirm" ? "Verificando…" : null}
        disabled={busy !== null}
        icon={<CheckIcon size={18} />}
      >
        Activar 2FA
      </SubmitButton>

      {setup.canSkip && (
        <div className="-mt-2 flex flex-col items-center gap-1.5 text-center">
          <button
            type="button"
            className="crm-btn crm-btn-secondary w-full"
            disabled={busy !== null}
            onClick={handleSkip}
          >
            {busy === "skip" ? "Entrando…" : "Ahora no"}
          </button>
          <p className="text-compact text-ink-muted">
            Te lo volveremos a pedir la próxima vez que entres.
          </p>
        </div>
      )}
    </LoginCard>
  );
}

// ── Fase 2 — Códigos de respaldo ──────────────────────────────────────────

function BackupCodesPhase({
  name,
  email,
  backupCodes,
  next,
}: {
  name: string;
  email: string;
  backupCodes: string[];
  next: string;
}) {
  const router = useRouter();
  const id = useId();
  const [saved, setSaved] = useState(false);
  const [entering, setEntering] = useState(false);
  const { copied, copy } = useCopied();
  const text = backupCodes.join("\n");

  function handleDownload() {
    const content = [
      "CRM TI · Códigos de respaldo de la verificación en dos pasos",
      `Cuenta: ${email}`,
      `Generados: ${new Date().toLocaleString("es-CL")}`,
      "",
      "Cada código sirve una sola vez.",
      "",
      text,
      "",
    ].join("\n");
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = BACKUP_FILE_NAME;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || entering) return;
    setEntering(true);
    router.replace(next);
  }

  return (
    <LoginCard step={2} name={name} onSubmit={handleSubmit}>
      <StepHeading title="Guarda tus códigos de respaldo">
        Úsalos para entrar si no tienes tu app autenticadora a mano.
      </StepHeading>

      <Alert variant="warning">
        Cada código sirve una sola vez. Úsalos si pierdes tu teléfono. No
        volverás a verlos.
      </Alert>

      <ol
        aria-label="Códigos de respaldo"
        className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-control border border-line bg-surface-muted px-4 py-3.5 text-center font-mono text-field tracking-[0.04em] text-ink"
      >
        {backupCodes.map((backupCode) => (
          <li key={backupCode}>{backupCode}</li>
        ))}
      </ol>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="crm-btn crm-btn-secondary crm-btn-md"
          onClick={() => copy(text)}
        >
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
          <span aria-live="polite">{copied ? "Copiados" : "Copiar"}</span>
        </button>
        <button
          type="button"
          className="crm-btn crm-btn-secondary crm-btn-md"
          onClick={handleDownload}
        >
          <DownloadIcon size={16} />
          Descargar .txt
        </button>
      </div>

      <label htmlFor={`${id}-saved`} className="text-ink">
        <input
          id={`${id}-saved`}
          type="checkbox"
          className="crm-checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />
        Ya guardé mis códigos de respaldo
      </label>

      <SubmitButton
        loadingText={entering ? "Entrando…" : null}
        disabled={!saved}
        icon={<ChevronRightIcon />}
      >
        Entrar al CRM
      </SubmitButton>
    </LoginCard>
  );
}
