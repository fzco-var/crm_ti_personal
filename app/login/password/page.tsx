import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { LoginCard } from "@/features/auth/components/login-frame";
import { PasswordStep } from "@/features/auth/components/password-step";
import { getSecurityPolicy } from "@/features/settings/queries";

export const metadata: Metadata = { title: "Contraseña" };

export default function LoginPasswordPage() {
  return (
    <Suspense fallback={<LoginCard step={1} loading />}>
      <PasswordData />
    </Suspense>
  );
}

/** La política se lee en cada petición; si la base falla, es la de por defecto. */
async function PasswordData() {
  await connection();
  const { requireTwoFactor } = await getSecurityPolicy();
  return <PasswordStep requireTwoFactor={requireTwoFactor} />;
}
