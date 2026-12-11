"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { Alert } from "@/components/alert";
import { FieldError } from "@/components/form-field";
import { CheckIcon, CopyIcon } from "@/components/icons";
import {
  cancelTwoFactorChange,
  confirmTwoFactorChange,
  startTwoFactorChange,
} from "@/features/account/actions";
import type {
  Account,
  TwoFactorChangeSetup,
} from "@/features/account/types/account";
import { getClosedSessionsText } from "@/features/account/utils";
import {
  BackupCodesPanel,
  useCopied,
} from "@/features/auth/components/backup-codes-panel";
import type { CodeMode } from "@/features/auth/types/auth";
import { getCodeFormatError } from "@/features/auth/utils";
import type { TrustedDevice, UserSession } from "@/features/users/types/user";
import { getBackupCodesText } from "@/features/users/utils";

const BACKUP_CODE_TOTAL = 10; // BACKUP_CODE_COUNT de features/auth/constants.ts

const CODE_MODES = {
  totp: {
    label: "Código de tu app autenticadora",
    help: "El código se renueva cada 30 segundos.",
    switchText: "Usar un código de respaldo",
  },
  backup: {
    label: "Código de respaldo",
    help: "Tiene 8 caracteres; el guion es opcional.",
    switchText: "Usar la app autenticadora",
  },
} satisfies Record<CodeMode, unknown>;

// idle: 2FA activa sin formulario; verify: fase 1 (código actual); scan:
// fase 2 (teléfono nuevo); codes: fase 3 (códigos de respaldo nuevos).
type Phase =
  | { name: "idle" }
  | { name: "verify" }
  | { name: "scan"; setup: TwoFactorChangeSetup }
  | { name: "codes"; backupCodes: string[]; closed: number };

/**
 * Tarjeta "Verificación en dos pasos". Con la 2FA "Pendiente", solo el texto:
 * se configura en `/login/setup`. Activa, "Cambiar de teléfono" pide el código
 * actual antes de mostrar un QR; con un cambio sin terminar al cargar, empieza
 * en esa fase. Recargar en la fase 3 pierde los códigos.
 */
export function TwoFactorCard({
  account,
  onSessionsChange,
  onTrustedDevicesChange,
}: {
  account: Pick<
    Account,
    | "email"
    | "twoFactorActive"
    | "backupCodesRemaining"
    | "twoFactorChangePending"
  >;
  onSessionsChange: (sessions: UserSession[]) => void;
  onTrustedDevicesChange: (devices: TrustedDevice[]) => void;
}) {
  const headingId = useId();
  const [remaining, setRemaining] = useState(account.backupCodesRemaining);
  // Hay un secreto nuevo guardado en la base: "Cancelar" lo descarta.
  const [changePending, setChangePending] = useState(
    account.twoFactorChangePending,
  );
  const [phase, setPhase] = useState<Phase>(
    account.twoFactorChangePending ? { name: "verify" } : { name: "idle" },
  );
  const [formError, setFormError] = useState("");
  const [pending, startTransition] = useTransition();

  function cancel() {
    if (pending) return;
    setFormError("");
    if (!changePending) {
      setPhase({ name: "idle" });
      return;
    }
    startTransition(async () => {
      const result = await cancelTwoFactorChange();
      if (!result.ok) {
        setFormError(result.formError);
        return;
      }
      setChangePending(false);
      setPhase({ name: "idle" });
    });
  }

  return (
    <section aria-labelledby={headingId} className="crm-card gap-5">
      <h2 id={headingId} className="crm-heading">
        Verificación en dos pasos
      </h2>

      {!account.twoFactorActive ? (
        <p className="text-sm text-ink-muted">
          Pendiente. La configurarás la próxima vez que entres.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <p className="text-sm text-ink-muted">
              Activa · Usa una app autenticadora (TOTP).
            </p>
            {phase.name !== "codes" && (
              <p
                className={`text-sm ${remaining === 0 ? "text-tone-amber-fg" : "text-ink-muted"}`}
              >
                {getBackupCodesText(remaining)}
              </p>
            )}
          </div>

          {formError && !pending && <Alert variant="danger">{formError}</Alert>}

          {phase.name === "idle" && (
            <button
              type="button"
              className="crm-btn crm-btn-secondary self-start"
              onClick={() => {
                setFormError("");
                setPhase({ name: "verify" });
              }}
            >
              Cambiar de teléfono
            </button>
          )}

          {phase.name === "verify" && (
            <VerifyPhase
              resumed={changePending}
              cancelling={pending}
              onFormError={setFormError}
              onCancel={cancel}
              onVerified={(setup, usedBackupCode) => {
                // Un código de respaldo aceptado queda gastado.
                if (usedBackupCode) {
                  setRemaining((count) => Math.max(0, count - 1));
                }
                setChangePending(true);
                setPhase({ name: "scan", setup });
              }}
            />
          )}

          {phase.name === "scan" && (
            <ScanPhase
              setup={phase.setup}
              cancelling={pending}
              onFormError={setFormError}
              onCancel={cancel}
              onConfirmed={(backupCodes, closed, newSessions, newDevices) => {
                setChangePending(false);
                onSessionsChange(newSessions);
                onTrustedDevicesChange(newDevices);
                setPhase({ name: "codes", backupCodes, closed });
              }}
            />
          )}

          {phase.name === "codes" && (
            <CodesPhase
              email={account.email}
              backupCodes={phase.backupCodes}
              closed={phase.closed}
              onDone={() => {
                setRemaining(BACKUP_CODE_TOTAL);
                setPhase({ name: "idle" });
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

// ── Fase 1 — Código actual ────────────────────────────────────────────────

function VerifyPhase({
  resumed,
  cancelling,
  onFormError,
  onCancel,
  onVerified,
}: {
  /** Hay un cambio sin terminar: lo dice antes del campo. */
  resumed: boolean;
  cancelling: boolean;
  onFormError: (text: string) => void;
  onCancel: () => void;
  onVerified: (setup: TwoFactorChangeSetup, usedBackupCode: boolean) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const helpId = `${id}-help`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<CodeMode>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const texts = CODE_MODES[mode];
  const busy = pending || cancelling;

  function switchMode() {
    setMode(mode === "totp" ? "backup" : "totp");
    setCode("");
    setError("");
    inputRef.current?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const formatError = getCodeFormatError(mode, code);
    if (formatError) {
      setError(formatError);
      return;
    }
    setError("");
    onFormError("");
    startTransition(async () => {
      const result = await startTwoFactorChange({ mode, code });
      if (!result.ok) {
        setError(result.fieldErrors?.code ?? "");
        onFormError(result.formError ?? "");
        return;
      }
      onVerified(result.setup, mode === "backup");
    });
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex max-w-[440px] flex-col gap-4"
    >
      {resumed && (
        <Alert variant="warning">
          Tienes un cambio de teléfono sin terminar.
        </Alert>
      )}
      <p className="text-sm text-ink-muted">
        Para ver el código QR nuevo, confirma que eres tú con un código de tu
        app autenticadora actual o un código de respaldo.
      </p>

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
              ? "crm-field h-14 text-center font-mono text-2xl tracking-[0.5em]"
              : "crm-field font-mono uppercase"
          }
          {...(mode === "totp"
            ? {
                inputMode: "numeric",
                autoComplete: "one-time-code",
                maxLength: 6,
                placeholder: "000000",
              }
            : { autoComplete: "off", maxLength: 9, placeholder: "XXXX-XXXX" })}
          value={code}
          disabled={busy}
          onChange={(event) => {
            setCode(
              mode === "backup"
                ? event.target.value.toUpperCase()
                : event.target.value,
            );
            setError("");
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : helpId}
        />
        <FieldError id={errorId}>{error}</FieldError>
        <p id={helpId} className="text-compact text-ink-muted">
          {texts.help}
        </p>
        <button
          type="button"
          className="crm-link crm-hit self-start text-sm text-ink-soft hover:text-ink"
          disabled={busy}
          onClick={switchMode}
        >
          {texts.switchText}
        </button>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <button
          type="submit"
          className="crm-btn crm-btn-primary"
          disabled={busy}
        >
          {pending ? "Verificando…" : "Continuar"}
        </button>
        <button
          type="button"
          className="crm-btn crm-btn-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

// ── Fase 2 — Teléfono nuevo ───────────────────────────────────────────────

function ScanPhase({
  setup,
  cancelling,
  onFormError,
  onCancel,
  onConfirmed,
}: {
  setup: TwoFactorChangeSetup;
  cancelling: boolean;
  onFormError: (text: string) => void;
  onCancel: () => void;
  onConfirmed: (
    backupCodes: string[],
    closed: number,
    sessions: UserSession[],
    trustedDevices: TrustedDevice[],
  ) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const keyId = `${id}-key`;
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const { copied, copy } = useCopied();
  const busy = pending || cancelling;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const formatError = getCodeFormatError("totp", code);
    if (formatError) {
      setError(formatError);
      return;
    }
    setError("");
    onFormError("");
    startTransition(async () => {
      const result = await confirmTwoFactorChange({ code });
      if (!result.ok) {
        setError(result.fieldErrors?.code ?? "");
        onFormError(result.formError ?? "");
        return;
      }
      onConfirmed(
        result.backupCodes,
        result.closedSessions,
        result.sessions,
        result.trustedDevices,
      );
    });
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex max-w-[440px] flex-col gap-4"
    >
      <p className="text-sm text-ink-muted">
        Escanea el código QR con la app autenticadora de tu teléfono nuevo y
        escribe el código que te muestre. Hasta confirmar, tu teléfono actual
        sigue sirviendo para entrar.
      </p>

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
          className="crm-field h-14 text-center font-mono text-2xl tracking-[0.5em]"
          value={code}
          disabled={busy}
          onChange={(event) => {
            setCode(event.target.value);
            setError("");
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        <FieldError id={errorId}>{error}</FieldError>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <button
          type="submit"
          className="crm-btn crm-btn-primary"
          disabled={busy}
        >
          {pending ? "Verificando…" : "Confirmar cambio"}
        </button>
        <button
          type="button"
          className="crm-btn crm-btn-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

// ── Fase 3 — Códigos de respaldo ──────────────────────────────────────────

function CodesPhase({
  email,
  backupCodes,
  closed,
  onDone,
}: {
  email: string;
  backupCodes: string[];
  closed: number;
  onDone: () => void;
}) {
  const [saved, setSaved] = useState(false);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (saved) onDone();
      }}
      className="flex max-w-[440px] flex-col gap-4"
    >
      <Alert variant="success">
        {closed > 0
          ? `Cambiaste de teléfono. ${getClosedSessionsText(closed)}`
          : "Cambiaste de teléfono."}
      </Alert>
      <BackupCodesPanel
        email={email}
        backupCodes={backupCodes}
        saved={saved}
        onSavedChange={setSaved}
        submitLabel="Listo"
        submitIcon={<CheckIcon size={18} />}
        loadingText={null}
      />
    </form>
  );
}
