"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { CheckIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import {
  FORBIDDEN_ERROR,
  READ_ONLY_TEXT,
  SECURITY_ADMIN_TEXT,
} from "@/features/auth/constants";
import { can } from "@/features/auth/utils";
import type { PermissionKey } from "@/features/roles/types/role";
import { updateSettings } from "@/features/settings/actions";
import {
  applyAppearance,
  readAppearance,
  writeAppearance,
} from "@/features/settings/appearance";
import { AppearanceSection } from "@/features/settings/components/appearance-section";
import { RegionalSection } from "@/features/settings/components/regional-section";
import { SecuritySection } from "@/features/settings/components/security-section";
import { DEFAULT_SETTINGS } from "@/features/settings/constants";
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
 * `initialSettings` es lo guardado en la base: Regional y Seguridad, o `null`
 * sin `usuarios.ver` (solo hay Apariencia). Sin `usuarios.editar`, Regional
 * y Seguridad son de solo lectura; sin `canEditSecurity`, también Seguridad.
 */
export function SettingsForm({
  initialSettings,
  permissions,
  canEditSecurity,
}: {
  initialSettings: StoredSettings | null;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
  /** `true` si el rol tiene los 30 permisos: solo entonces cambia Seguridad. */
  canEditSecurity: boolean;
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
    <Form
      key={bfcacheId}
      today={today}
      initialSettings={initialSettings}
      canEdit={can(permissions, "usuarios.editar")}
      canEditSecurity={canEditSecurity}
    />
  );
}

function Form({
  today,
  initialSettings,
  canEdit,
  canEditSecurity,
}: {
  today: string;
  initialSettings: StoredSettings | null;
  canEdit: boolean;
  canEditSecurity: boolean;
}) {
  // Sin Regional ni Seguridad, sus valores no se muestran ni cambian: con
  // solo Apariencia, "Guardar cambios" no llama al servidor.
  const showStored = initialSettings !== null;
  // Solo se monta en el navegador (con `today`), así que puede leer `localStorage`.
  const [saved, setSaved] = useState<SettingsValues>(() => ({
    appearance: readAppearance(),
    ...(initialSettings ?? DEFAULT_SETTINGS),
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
      {showStored && (
        <fieldset
          role="presentation"
          disabled={!canEdit}
          className="flex min-w-0 flex-col gap-6"
        >
          {!canEdit && <Alert variant="neutral">{READ_ONLY_TEXT}</Alert>}
          <RegionalSection
            value={values.regional}
            today={today}
            changes={changes}
            onChange={(regional) => change({ regional })}
          />
          {/* Seguridad: solo con los 30 permisos. Sin `usuarios.editar` basta
              el aviso de solo lectura de arriba. */}
          <fieldset
            role="presentation"
            disabled={!canEditSecurity}
            className="flex min-w-0 flex-col gap-6"
          >
            {canEdit && !canEditSecurity && (
              <Alert variant="neutral">{SECURITY_ADMIN_TEXT}</Alert>
            )}
            <SecuritySection
              value={values.security}
              changes={changes}
              minPasswordLengthError={lengthError}
              onChange={(security) => change({ security })}
            />
          </fieldset>
        </fieldset>
      )}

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
