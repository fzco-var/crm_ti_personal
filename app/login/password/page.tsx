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
import { getGreetingName, shouldSkipCodeStep } from "@/features/auth/utils";
import { getSecurityPolicy } from "@/features/settings/queries";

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
 * `/login`. `skipCode` solo cambia el texto: `submitPassword` lo recalcula.
 */
async function PasswordData() {
  await connection();
  const data = await getPendingLoginUser();
  if (!data) redirect("/login");

  const { user } = data;
  const { requireTwoFactor } = await getSecurityPolicy();
  const skipCode = shouldSkipCodeStep(
    user,
    await readTrustedDevices(),
    new Date(),
    requireTwoFactor,
  );
  return (
    <PasswordStep
      email={user.email}
      userId={user.id}
      name={getGreetingName(user)}
      skipCode={skipCode}
    />
  );
}
