"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { CheckIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import { FORBIDDEN_ERROR } from "@/features/auth/constants";
import { updateSettings } from "@/features/settings/actions";
import {
  applyAppearance,
  readAppearance,
  writeAppearance,
} from "@/features/settings/appearance";
import { AppearanceSection } from "@/features/settings/components/appearance-section";
import { RegionalSection } from "@/features/settings/components/regional-section";
import { SecuritySection } from "@/features/settings/components/security-section";
import {
  getSettingsFieldErrors,
  settingsSchema,
} from "@/features/settings/schemas";
import type {
  SettingsActionResult,
  SettingsFormError,
  SettingsValues,
  StoredSettings,
} from "@/features/settings/types/settings";
import {
  getChangeNames,
  getSettingsChanges,
  MIN_PASSWORD_LENGTH_ERRORS,
} from "@/features/settings/utils";

const FORM_ERRORS: Record<SettingsFormError, string> = {
  invalid: "Algún ajuste no es válido. Recarga la página e inténtalo de nuevo.",
  server: "No pudimos guardar los ajustes. Inténtalo de nuevo.",
  forbidden: FORBIDDEN_ERROR,
};

type FailedResult = Extract<SettingsActionResult, { ok: false }>;

/**
 * `bfcacheId` reinicia la pantalla al entrar por un enlace, no con atrás.
 * "Hoy" y la apariencia guardada solo se conocen en el navegador.
 * `initialSettings` es lo guardado en la base: Regional y Seguridad.
 */
export function SettingsForm({
  initialSettings,
}: {
  initialSettings: StoredSettings;
}) {
  const { bfcacheId } = useRouter();
  const today = useToday();

  if (!today) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        Cargando ajustes…
      </p>
    );
  }
  return (
    <Form key={bfcacheId} today={today} initialSettings={initialSettings} />
  );
}

function Form({
  today,
  initialSettings,
}: {
  today: string;
  initialSettings: StoredSettings;
}) {
  // Solo se monta en el navegador (con `today`), así que puede leer `localStorage`.
  const [saved, setSaved] = useState<SettingsValues>(() => ({
    appearance: readAppearance(),
    ...initialSettings,
  }));
  const [values, setValues] = useState(saved);
  const [tried, setTried] = useState(false);
  const [notice, setNotice] = useState(false);
  // El último guardado fallido; se borra al cambiar cualquier campo.
  const [failure, setFailure] = useState<FailedResult | null>(null);
  const [pending, startTransition] = useTransition();

  // Al salir sin guardar (o al ocultarla Activity), vuelve lo guardado. Al
  // volver con atrás, `AppearanceSection` aplica otra vez la vista previa.
  useLayoutEffect(() => () => applyAppearance(readAppearance()), []);

  const changes = getSettingsChanges(saved, values);
  const changeNames = getChangeNames(changes);
  const dirty = changeNames.length > 0;
  const { minPasswordLength: lengthErrorCode } = getSettingsFieldErrors(
    settingsSchema.safeParse({
      regional: values.regional,
      security: values.security,
    }),
  );
  const serverLengthCode = failure?.fieldErrors?.minPasswordLength;
  const lengthError =
    tried && lengthErrorCode
      ? MIN_PASSWORD_LENGTH_ERRORS[lengthErrorCode]
      : serverLengthCode
        ? MIN_PASSWORD_LENGTH_ERRORS[serverLengthCode]
        : undefined;
  const formError = failure?.formError;

  function change(patch: Partial<SettingsValues>) {
    setValues((current) => ({ ...current, ...patch }));
    setNotice(false);
    setFailure(null);
  }

  /** La apariencia se escribe en `localStorage` solo si la base guardó. */
  function save() {
    if (pending) return;
    if (lengthErrorCode) {
      setTried(true);
      return;
    }
    const submitted = values;
    const storedChanged =
      changes.timeZone ||
      changes.dateFormat ||
      changes.requireTwoFactor ||
      changes.minPasswordLength ||
      changes.idleTimeoutMinutes;

    if (!storedChanged) {
      writeAppearance(submitted.appearance);
      setSaved(submitted);
      setTried(false);
      setNotice(true);
      return;
    }

    startTransition(async () => {
      let result: SettingsActionResult;
      try {
        result = await updateSettings({
          regional: submitted.regional,
          security: submitted.security,
        });
      } catch {
        // Sin respuesta del servidor (red caída o servidor detenido).
        result = { ok: false, formError: "server" };
      }
      if (!result.ok) {
        setFailure(result);
        return;
      }
      writeAppearance(submitted.appearance);
      const next = { appearance: submitted.appearance, ...result.settings };
      setSaved(next);
      setValues(next);
      setTried(false);
      setFailure(null);
      setNotice(true);
    });
  }

  function discard() {
    setValues(saved);
    setTried(false);
    setFailure(null);
  }

  return (
    <form
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {dirty && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-control border border-line-strong bg-surface px-4 py-3 text-sm"
        >
          <span className="size-2 rounded-full bg-accent" />
          <span className="min-w-0 flex-[1_1_220px]">
            Cambios sin guardar: {changeNames.join(" · ")}
          </span>
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            disabled={pending}
            onClick={discard}
          >
            Descartar
          </button>
        </div>
      )}

      {notice && (
        <Alert variant="success" onClose={() => setNotice(false)}>
          Ajustes guardados.
        </Alert>
      )}

      {lengthError && !pending && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      {formError && !pending && (
        <Alert variant="danger">{FORM_ERRORS[formError]}</Alert>
      )}

      <AppearanceSection
        value={values.appearance}
        changes={changes}
        onChange={(appearance) => change({ appearance })}
      />
      <RegionalSection
        value={values.regional}
        today={today}
        changes={changes}
        onChange={(regional) => change({ regional })}
      />
      <SecuritySection
        value={values.security}
        changes={changes}
        minPasswordLengthError={lengthError}
        onChange={(security) => change({ security })}
      />

      <div className="flex justify-end">
        <button
          type="submit"
          className="crm-btn crm-btn-primary"
          disabled={!dirty || pending}
        >
          <CheckIcon />
          {pending ? "Guardando…" : "Guardar cambios"}
        </button>
      </div>
    </form>
  );
}
