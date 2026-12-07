"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { CheckIcon } from "@/components/icons";
import { LoginCard } from "@/features/auth/components/login-frame";
import {
  StepError,
  StepHeading,
  SubmitButton,
} from "@/features/auth/components/login-parts";
import { changeTemporaryPassword } from "@/features/auth/actions";
import { writeLastActivity } from "@/features/auth/storage";
import { getNewPasswordErrorText } from "@/features/auth/utils";
import { PasswordField } from "@/features/users/components/password-field";

interface ChangePasswordStepProps {
  name: string;
  minPasswordLength: number;
}

/**
 * Paso obligatorio con una contraseña temporal, tras la 2FA y antes
 * de crear la sesión. `bfcacheId` reinicia el formulario al entrar por un
 * enlace, no con atrás.
 */
export function ChangePasswordStep(props: ChangePasswordStepProps) {
  const { bfcacheId } = useRouter();
  return <ChangePasswordForm key={bfcacheId} {...props} />;
}

function ChangePasswordForm({
  name,
  minPasswordLength,
}: ChangePasswordStepProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const [password, setPassword] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [error, setError] = useState<{
    text: string;
    expired: boolean;
  } | null>(null);
  const [isPending, startTransition] = useTransition();
  const loadingText = isPending ? "Guardando…" : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loadingText) return;

    const lengthError = getNewPasswordErrorText(password, minPasswordLength);
    if (lengthError) {
      setFieldError(lengthError);
      return;
    }

    setFieldError("");
    setError(null);
    startTransition(async () => {
      // Si acierta, la acción crea la sesión y redirige a `next`. Enviar
      // cuenta como actividad: una hora vieja no cierra la sesión nueva.
      writeLastActivity(new Date());
      const result = await changeTemporaryPassword({ newPassword: password });
      if (!result.ok) {
        setError({ text: result.error, expired: result.expired === true });
      }
    });
  }

  return (
    <LoginCard step={1} name={name} onSubmit={handleSubmit}>
      <StepHeading title="Elige una contraseña nueva">
        Tu contraseña es temporal. Elige una nueva para entrar al CRM.
      </StepHeading>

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

      <PasswordField
        label="Contraseña nueva"
        hint={`Mínimo ${minPasswordLength} caracteres`}
        revealable
        value={password}
        error={fieldError || undefined}
        disabled={isPending}
        onChange={(value) => {
          setPassword(value);
          setFieldError("");
          setError(null);
        }}
      />

      <SubmitButton loadingText={loadingText} icon={<CheckIcon size={18} />}>
        Guardar y entrar
      </SubmitButton>
    </LoginCard>
  );
}
