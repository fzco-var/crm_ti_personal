"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { Alert } from "@/components/alert";
import { FieldError, FieldLabel } from "@/components/form-field";
import { EyeIcon, EyeOffIcon } from "@/components/icons";
import { useToday } from "@/components/use-today";
import { changePassword } from "@/features/account/actions";
import type {
  Account,
  ChangePasswordField,
} from "@/features/account/types/account";
import {
  getChangePasswordErrors,
  getClosedSessionsText,
} from "@/features/account/utils";
import { PasswordField } from "@/features/users/components/password-field";
import type { TrustedDevice, UserSession } from "@/features/users/types/user";
import { daysSince, formatPasswordAge } from "@/features/users/utils";

type Values = Record<ChangePasswordField, string>;
type Errors = Partial<Record<ChangePasswordField, string>>;

const EMPTY: Values = { currentPassword: "", newPassword: "" };

// Lo que respondió el servidor, junto con los valores que se le enviaron: su
// error se muestra mientras el campo conserve el valor enviado.
interface ServerResult {
  submitted: Values;
  fieldErrors: Errors;
}

/**
 * Tarjeta "Contraseña": cambiar la propia con la actual. El largo mínimo lo
 * comprueba también el servidor. Al cambiarla cierra las otras sesiones y
 * borra los dispositivos de confianza, así que repinta "Sesiones" con las
 * listas devueltas.
 */
export function PasswordCard({
  account,
  minPasswordLength,
  onSessionsChange,
  onTrustedDevicesChange,
}: {
  account: Pick<Account, "passwordTemporary" | "passwordChangedAt">;
  minPasswordLength: number;
  onSessionsChange: (sessions: UserSession[]) => void;
  onTrustedDevicesChange: (devices: TrustedDevice[]) => void;
}) {
  const id = useId();
  const today = useToday();
  const [saved, setSaved] = useState(account);
  const [values, setValues] = useState(EMPTY);
  const [tried, setTried] = useState(false);
  const [shown, setShown] = useState(false);
  const [serverResult, setServerResult] = useState<ServerResult | null>(null);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [pending, startTransition] = useTransition();

  const clientErrors = getChangePasswordErrors(values, minPasswordLength);
  const serverErrors: Errors = {};
  if (serverResult) {
    for (const field of ["currentPassword", "newPassword"] as const) {
      const message = serverResult.fieldErrors[field];
      if (message && serverResult.submitted[field] === values[field]) {
        serverErrors[field] = message;
      }
    }
  }
  const errors: Errors = { ...serverErrors, ...(tried ? clientErrors : {}) };

  function change(patch: Partial<Values>) {
    setValues((current) => ({ ...current, ...patch }));
    setNotice("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (Object.keys(clientErrors).length > 0) {
      setTried(true);
      return;
    }
    const submitted = values;
    setFormError("");
    setNotice("");
    startTransition(async () => {
      const result = await changePassword(submitted);
      if (!result.ok) {
        setServerResult({ submitted, fieldErrors: result.fieldErrors ?? {} });
        setFormError(result.formError ?? "");
        return;
      }
      setSaved({
        passwordTemporary: false,
        passwordChangedAt: new Date().toISOString(),
      });
      setValues(EMPTY);
      setTried(false);
      setShown(false);
      setServerResult(null);
      onSessionsChange(result.sessions);
      onTrustedDevicesChange(result.trustedDevices);
      setNotice(
        result.closedSessions > 0
          ? `Contraseña cambiada. ${getClosedSessionsText(result.closedSessions)}`
          : "Contraseña cambiada.",
      );
    });
  }

  const currentId = `${id}-current`;
  const currentErrorId = `${currentId}-error`;

  return (
    <section aria-labelledby={`${id}-heading`} className="crm-card gap-5">
      <div className="flex flex-col gap-1.5">
        <h2 id={`${id}-heading`} className="crm-heading">
          Contraseña
        </h2>
        {today && (
          <p className="text-sm text-ink-muted">
            Cambiada{" "}
            {formatPasswordAge(daysSince(today, saved.passwordChangedAt))}.
          </p>
        )}
        {saved.passwordTemporary && (
          <p className="text-sm text-tone-amber-fg">
            Temporal: cámbiala por una propia.
          </p>
        )}
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice("")}>
          {notice}
        </Alert>
      )}
      {formError && !pending && <Alert variant="danger">{formError}</Alert>}

      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor={currentId}>Contraseña actual</FieldLabel>
          <div className="relative flex">
            <input
              id={currentId}
              type={shown ? "text" : "password"}
              autoComplete="current-password"
              spellCheck={false}
              className="crm-field pr-[52px] font-mono"
              value={values.currentPassword}
              disabled={pending}
              onChange={(event) =>
                change({ currentPassword: event.target.value })
              }
              aria-invalid={errors.currentPassword ? true : undefined}
              aria-describedby={
                errors.currentPassword ? currentErrorId : undefined
              }
            />
            <button
              type="button"
              className="crm-icon-btn absolute top-0.5 right-0.5 size-[42px] text-ink-muted"
              aria-label={shown ? "Ocultar contraseña" : "Mostrar contraseña"}
              disabled={pending}
              onClick={() => setShown(!shown)}
            >
              {shown ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
          <FieldError id={currentErrorId}>{errors.currentPassword}</FieldError>
        </div>

        <PasswordField
          label="Contraseña nueva"
          hint={`Mínimo ${minPasswordLength} caracteres`}
          revealable
          value={values.newPassword}
          error={errors.newPassword}
          disabled={pending}
          onChange={(newPassword) => change({ newPassword })}
        />

        <button
          type="submit"
          className="crm-btn crm-btn-primary self-start"
          disabled={pending}
        >
          {pending ? "Guardando…" : "Cambiar contraseña"}
        </button>
      </form>
    </section>
  );
}
