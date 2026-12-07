import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { LoginCard } from "@/features/auth/components/login-frame";
import { PasswordStep } from "@/features/auth/components/password-step";
import { readPendingLogin } from "@/features/auth/session";

export const metadata: Metadata = { title: "Contraseña" };

export default function LoginPasswordPage() {
  return (
    <Suspense fallback={<LoginCard step={1} loading />}>
      <PasswordData />
    </Suspense>
  );
}

/**
 * Lee solo `crm_login` en cada petición, sin consultar la base: el paso 2 no
 * revela si el correo tiene cuenta. Sin progreso válido, vuelve a `/login`;
 * con la contraseña temporal pendiente de cambiar, va a
 * `/login/change-password`.
 */
async function PasswordData() {
  await connection();
  const pending = await readPendingLogin();
  if (!pending) redirect("/login");
  if (pending.step === "change") redirect("/login/change-password");
  return <PasswordStep email={pending.email} />;
}
