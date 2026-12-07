import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { LoginCard } from "@/features/auth/components/login-frame";
import { VerifyStep } from "@/features/auth/components/verify-step";
import { getPendingLoginUser } from "@/features/auth/session";
import { getGreetingName } from "@/features/auth/utils";

export const metadata: Metadata = { title: "Código de verificación" };

export default function LoginVerifyPage() {
  return (
    <Suspense fallback={<LoginCard step={2} loading />}>
      <VerifyData />
    </Suspense>
  );
}

/**
 * Exige `crm_login` con `step: "code"`: con `step: "setup"` va a
 * `/login/setup`, con `step: "change"` a `/login/change-password`, con
 * `step: "password"` vuelve a `/login/password`, y sin progreso válido, a
 * `/login`.
 */
async function VerifyData() {
  await connection();
  const data = await getPendingLoginUser();
  if (!data) redirect("/login");
  if (data.pending.step === "setup") redirect("/login/setup");
  if (data.pending.step === "change") redirect("/login/change-password");
  if (data.pending.step !== "code") redirect("/login/password");
  return <VerifyStep name={getGreetingName(data.user)} />;
}
