import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { LoginCard } from "@/features/auth/components/login-frame";
import { PasswordStep } from "@/features/auth/components/password-step";
import {
  getPendingLoginUser,
  readTrustedDevices,
} from "@/features/auth/session";
import { getGreetingName, getNextLoginStep } from "@/features/auth/utils";

export const metadata: Metadata = { title: "Contraseña" };

export default function LoginPasswordPage() {
  return (
    <Suspense fallback={<LoginCard step={1} loading />}>
      <PasswordData />
    </Suspense>
  );
}

/**
 * Lee `crm_login` y su usuario en cada petición; sin progreso válido, vuelve a
 * `/login`. `nextStep` solo cambia el texto: `submitPassword` lo recalcula.
 */
async function PasswordData() {
  await connection();
  const data = await getPendingLoginUser();
  if (!data) redirect("/login");

  const { user } = data;
  const nextStep = getNextLoginStep(
    user,
    await readTrustedDevices(),
    new Date(),
  );
  return (
    <PasswordStep
      email={user.email}
      name={getGreetingName(user)}
      nextStep={nextStep}
    />
  );
}
