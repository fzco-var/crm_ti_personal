import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { LoginCard } from "@/features/auth/components/login-frame";
import { SetupStep } from "@/features/auth/components/setup-step";
import {
  getLoginUser,
  getPendingLoginUser,
  getPendingTotpSecret,
  getSession,
  isPendingSetupSecret,
} from "@/features/auth/session";
import {
  decryptTotpSecret,
  formatManualKey,
  getTotpQrDataUrl,
  isTotpKeyConfigured,
} from "@/features/auth/two-factor";
import { getGreetingName } from "@/features/auth/utils";
import { getSecurityPolicy } from "@/features/settings/queries";
import { buildOtpauthUri } from "@/lib/totp";

export const metadata: Metadata = { title: "Configurar la verificación" };

export default function LoginSetupPage() {
  return (
    <Suspense fallback={<LoginCard step={2} loading />}>
      <SetupData />
    </Suspense>
  );
}

/**
 * Exige `crm_login` con `step: "setup"`: con `"password"` vuelve a
 * `/login/password`, con `"code"` va a `/login/verify`, con `"change"` pinta
 * los códigos recién confirmados y sin progreso, a `/login`. Descifra el
 * secreto guardado por `submitPassword` y arma el QR, solo si es el de este
 * `crm_login` (`setupSecretHash`); si no, a `/login`.
 */
async function SetupData() {
  await connection();
  const data = await getPendingLoginUser();

  if (!data) {
    // confirmTwoFactorSetup crea la sesión y borra crm_login, y Next vuelve a
    // pintar esta página con la respuesta de la acción. SetupStep sigue
    // montado y muestra los códigos que recibió; sin redirigir, no se pierden.
    // Una visita normal con sesión no llega aquí: el proxy la lleva a
    // /dashboard.
    const session = await getSession();
    const user = session ? await getLoginUser(session.userId) : null;
    if (!user) redirect("/login");
    return (
      <SetupStep name={getGreetingName(user)} email={user.email} setup={null} />
    );
  }

  const { pending, user } = data;
  // Con la contraseña temporal, confirmTwoFactorSetup no crea la sesión:
  // escribe crm_login con step "change" y Next vuelve a pintar esta página.
  // Como arriba, sin redirigir, para que se vean los códigos; "Entrar al CRM"
  // lleva a /login/change-password. Una visita normal con ese paso no llega
  // aquí: el proxy la lleva a /login/change-password.
  if (pending.step === "change") {
    return (
      <SetupStep name={getGreetingName(user)} email={user.email} setup={null} />
    );
  }
  if (pending.step === "password") redirect("/login/password");
  if (pending.step === "code") redirect("/login/verify");

  // La restablecieron entre pasos o ya está activa: empezar de nuevo.
  const storedSecret = await getPendingTotpSecret(user.id);
  if (!storedSecret) redirect("/login");
  // Un login posterior generó otro secreto: este crm_login ya no vale.
  if (!isPendingSetupSecret(pending, storedSecret)) redirect("/login");

  // Sin la clave (o con otra), el paso 2 muestra el error genérico al enviar.
  if (!isTotpKeyConfigured()) {
    console.error("[auth] TOTP_ENCRYPTION_KEY no está definida");
    redirect("/login/password");
  }
  let secret: string;
  try {
    secret = decryptTotpSecret(storedSecret);
  } catch (error) {
    console.error(
      `[auth] /login/setup falló: ${error instanceof Error ? error.name : typeof error}`,
    );
    redirect("/login/password");
  }

  const [qrDataUrl, { requireTwoFactor }] = await Promise.all([
    getTotpQrDataUrl(buildOtpauthUri(secret, user.email)),
    getSecurityPolicy(),
  ]);
  return (
    <SetupStep
      name={getGreetingName(user)}
      email={user.email}
      setup={{
        qrDataUrl,
        manualKey: formatManualKey(secret),
        canSkip: !requireTwoFactor,
      }}
    />
  );
}
