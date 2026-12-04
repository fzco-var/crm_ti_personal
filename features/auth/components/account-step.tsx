"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useId,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { Alert } from "@/components/alert";
import { ChevronRightIcon } from "@/components/icons";
import { startLogin } from "@/features/auth/actions";
import { LoginCard } from "@/features/auth/components/login-frame";
import {
  StepError,
  StepHeading,
  SubmitButton,
} from "@/features/auth/components/login-parts";
import {
  clearRememberedEmail,
  readRememberedEmail,
  writePendingLogin,
  writeRememberedEmail,
} from "@/features/auth/storage";
import { useAuthDelay } from "@/features/auth/use-auth-delay";
import { useLoginGate } from "@/features/auth/use-login-gate";
import { usePasskeyLogin } from "@/features/auth/use-passkey-login";
import { isValidEmailFormat } from "@/features/auth/utils";

/** `bfcacheId` reinicia el formulario al entrar por un enlace, no con atrás. */
export function AccountStep() {
  const { bfcacheId } = useRouter();
  return <AccountGate key={bfcacheId} />;
}

function AccountGate() {
  const gate = useLoginGate(0);
  if (!gate.ready) return <LoginCard step={0} loading />;

  // Solo en el navegador: la guarda no está lista en el servidor.
  const remembered = readRememberedEmail();
  return (
    <AccountForm
      initialEmail={gate.pending?.email ?? remembered ?? ""}
      initialRemember={remembered !== null}
    />
  );
}

/**
 * Los avisos de `/login?reason=idle` (lo deja `IdleLogout` o el proxy) y
 * `/login?reason=expired` (lo dejan el proxy y las acciones sin sesión). Solo
 * se pintan en el navegador, con el formulario, así que el prerender de
 * `/login` no cambia.
 */
function ReasonNotice() {
  const searchParams = useSearchParams();
  const reason = searchParams.get("reason");
  if (reason === "idle") {
    return <Alert variant="warning">Cerramos tu sesión por inactividad.</Alert>;
  }
  if (reason === "expired") {
    return (
      <Alert variant="warning">
        Tu sesión expiró. Vuelve a iniciar sesión.
      </Alert>
    );
  }
  return null;
}

function AccountForm({
  initialEmail,
  initialRemember,
}: {
  initialEmail: string;
  initialRemember: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = useId();
  const errorId = `${id}-error`;
  const [email, setEmail] = useState(initialEmail);
  const [remember, setRemember] = useState(initialRemember);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const { loadingText: passkeyLoadingText, run } = useAuthDelay();
  // No depende del correo escrito.
  const startPasskeyLogin = usePasskeyLogin(run);
  const loadingText =
    passkeyLoadingText ?? (isPending ? "Buscando cuenta…" : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loadingText) return;

    const trimmed = email.trim();
    if (!trimmed) {
      setError("Escribe tu correo.");
      return;
    }
    if (!isValidEmailFormat(trimmed)) {
      setError("Escribe un correo válido, como nombre@empresa.cl.");
      return;
    }

    setError(null);
    startTransition(async () => {
      const result = await startLogin({
        email: trimmed,
        next: searchParams.get("next"),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // Hasta el paso 4 del SPEC 21, /login/password sigue leyendo el progreso
      // de sessionStorage.
      writePendingLogin({ email: trimmed, passwordOk: false });
      if (remember) writeRememberedEmail(trimmed);
      else clearRememberedEmail();
      router.push("/login/password");
    });
  }

  return (
    <LoginCard step={0} onSubmit={handleSubmit}>
      <Suspense fallback={null}>
        <ReasonNotice />
      </Suspense>

      <StepHeading title="Inicia sesión">
        Este panel es privado. Usa el correo de tu cuenta de administrador.
      </StepHeading>

      {error && <StepError id={errorId}>{error}</StepError>}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-email`} className="crm-label">
          Correo electrónico
        </label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="username"
          placeholder="tu@correo.com"
          className="crm-field font-mono"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
      </div>

      <label className="-mt-2 text-ink">
        <input
          type="checkbox"
          name="remember"
          className="crm-checkbox"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
        />
        Recordar mi correo en este dispositivo
      </label>

      <SubmitButton loadingText={loadingText} icon={<ChevronRightIcon />}>
        Continuar
      </SubmitButton>

      <div className="flex flex-wrap items-center justify-center gap-1.5 text-sm text-ink-muted">
        <span>¿Tienes una passkey?</span>
        <button
          type="button"
          className="crm-link crm-hit text-ink-soft hover:text-ink"
          disabled={loadingText !== null}
          onClick={startPasskeyLogin}
        >
          Entrar sin contraseña
        </button>
      </div>
    </LoginCard>
  );
}
