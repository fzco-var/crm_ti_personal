import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ChangePasswordStep } from "@/features/auth/components/change-password-step";
import { LoginCard } from "@/features/auth/components/login-frame";
import { getPendingLoginUser } from "@/features/auth/session";
import { getGreetingName } from "@/features/auth/utils";
import { getSecurityPolicy } from "@/features/settings/queries";

export const metadata: Metadata = { title: "Elige una contraseña nueva" };

export default function LoginChangePasswordPage() {
  return (
    <Suspense fallback={<LoginCard step={1} loading />}>
      <ChangePasswordData />
    </Suspense>
  );
}

/**
 * Exige `crm_login` con `step: "change"`: con otro paso va al de su
 * progreso y sin progreso válido, a `/login`. El mínimo de la contraseña sale
 * de la política, y `changeTemporaryPassword` lo relee al guardar.
 */
async function ChangePasswordData() {
  await connection();
  const [data, { minPasswordLength }] = await Promise.all([
    getPendingLoginUser(),
    getSecurityPolicy(),
  ]);
  if (!data) redirect("/login");
  if (data.pending.step === "password") redirect("/login/password");
  if (data.pending.step === "code") redirect("/login/verify");
  if (data.pending.step === "setup") redirect("/login/setup");
  return (
    <ChangePasswordStep
      name={getGreetingName(data.user)}
      minPasswordLength={minPasswordLength}
    />
  );
}
