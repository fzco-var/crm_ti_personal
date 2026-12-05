"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert } from "@/components/alert";
import { CheckIcon, CopyIcon, DownloadIcon } from "@/components/icons";
import { SubmitButton } from "@/features/auth/components/login-parts";

const COPIED_MS = 2000;
const BACKUP_FILE_NAME = "crm-ti-codigos-de-respaldo.txt";

/** "Copiada" o "Copiados" durante 2 s tras copiar al portapapeles. */
export function useCopied() {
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

/**
 * Los códigos de respaldo recién generados: aviso, lista, "Copiar",
 * "Descargar .txt", la casilla "Ya guardé mis códigos de respaldo" y el botón
 * final, de tipo `submit` y deshabilitado hasta marcarla. Va dentro del
 * `<form>` de quien lo usa (`/login/setup` y `/account`), que decide qué hace
 * el botón; por eso la casilla es controlada.
 */
export function BackupCodesPanel({
  email,
  backupCodes,
  saved,
  onSavedChange,
  submitLabel,
  submitIcon,
  loadingText,
}: {
  email: string;
  backupCodes: string[];
  saved: boolean;
  onSavedChange: (saved: boolean) => void;
  submitLabel: string;
  submitIcon: ReactNode;
  loadingText: string | null;
}) {
  const id = useId();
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

  return (
    <>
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
          onChange={(event) => onSavedChange(event.target.checked)}
        />
        Ya guardé mis códigos de respaldo
      </label>

      <SubmitButton
        loadingText={loadingText}
        disabled={!saved}
        icon={submitIcon}
      >
        {submitLabel}
      </SubmitButton>
    </>
  );
}
