"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { Alert } from "@/components/alert";
import {
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  UsersIcon,
} from "@/components/icons";
import { LoginCard } from "@/features/auth/components/login-frame";
import {
  StepError,
  StepHeading,
  SubmitButton,
} from "@/features/auth/components/login-parts";
import { submitPassword } from "@/features/auth/actions";
import { writeLastActivity } from "@/features/auth/storage";

/**
 * `bfcacheId` reinicia el formulario al entrar por un enlace, no con atrás.
 * La página solo leyó `crm_login`: el paso no muestra datos de la cuenta
 * (nombre ni 2FA), solo el correo escrito en el paso 1.
 */
export function PasswordStep(props: { email: string }) {
  const { bfcacheId } = useRouter();
  return <PasswordForm key={bfcacheId} {...props} />;
}

function PasswordForm({ email }: { email: string }) {
  const router = useRouter();
  const id = useId();
  const errorId = `${id}-error`;
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<{
    text: string;
    expired: boolean;
  } | null>(null);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const loadingText = isPending ? "Comprobando…" : null;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loadingText) return;

    if (!password) {
      setError({ text: "Escribe tu contraseña.", expired: false });
      return;
    }

    setError(null);
    startTransition(async () => {
      // Si entra sin código, la acción crea la sesión y redirige a `next`.
      // Enviar cuenta como actividad: una hora vieja no cierra la sesión nueva.
      writeLastActivity(new Date());
      const result = await submitPassword({ password });
      if (!result.ok) {
        setError({ text: result.error, expired: result.expired === true });
        return;
      }
      router.push(
        result.step === "setup"
          ? "/login/setup"
          : result.step === "change"
            ? "/login/change-password"
            : "/login/verify",
      );
    });
  }

  return (
    <LoginCard step={1} onSubmit={handleSubmit}>
      <StepHeading title="Ingresa tu contraseña">
        Si tu cuenta usa verificación en dos pasos, después te pediremos un
        código.
      </StepHeading>

      <div className="flex items-center gap-3 rounded-control border border-line bg-surface-muted py-2.5 pr-3 pl-3.5">
        <UsersIcon className="flex-none text-ink-muted" />
        <span className="min-w-0 flex-1 truncate font-mono text-sm text-ink">
          {email}
        </span>
        <Link
          href="/login"
          className="crm-link crm-hit flex min-h-9 flex-none items-center px-1.5 text-compact text-ink-soft hover:text-ink"
        >
          Cambiar
        </Link>
      </div>

      {forgotOpen && (
        <Alert variant="warning" onClose={() => setForgotOpen(false)}>
          La recuperación por correo aún no está disponible. Pide a un
          administrador una contraseña temporal.
        </Alert>
      )}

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
        <label htmlFor={`${id}-password`} className="crm-label">
          Contraseña
        </label>
        <div className="relative flex">
          <input
            id={`${id}-password`}
            name="password"
            type={shown ? "text" : "password"}
            autoComplete="current-password"
            spellCheck={false}
            className="crm-field pr-[52px]"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
          />
          <button
            type="button"
            className="crm-icon-btn absolute top-0.5 right-0.5 size-[42px] text-ink-muted"
            aria-label={shown ? "Ocultar contraseña" : "Mostrar contraseña"}
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
          >
            {shown ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        </div>
      </div>

      <SubmitButton loadingText={loadingText} icon={<ChevronRightIcon />}>
        Continuar
      </SubmitButton>

      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button
          type="button"
          className="crm-link crm-hit text-ink-soft hover:text-ink"
          onClick={() => setForgotOpen(true)}
        >
          Olvidé mi contraseña
        </button>
      </div>
    </LoginCard>
  );
}
