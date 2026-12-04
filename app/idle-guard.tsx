import { connection } from "next/server";
import { Suspense } from "react";
import { IdleLogout } from "@/features/auth/components/idle-logout";
import { getSession } from "@/features/auth/session";
import { getSecurityPolicy } from "@/features/settings/queries";

/**
 * El cierre por inactividad de las pantallas con `AppShell`. Lee el plazo y la
 * sesión del servidor en cada petición; si la base falla, el plazo es el de
 * por defecto y no hay sesión. No pinta nada.
 */
export function IdleGuard() {
  return (
    <Suspense fallback={null}>
      <IdleGuardData />
    </Suspense>
  );
}

async function IdleGuardData() {
  await connection();
  const [{ idleTimeoutMinutes }, hasSession] = await Promise.all([
    getSecurityPolicy(),
    getSession().then(
      (session) => session !== null,
      () => false,
    ),
  ]);
  return (
    <IdleLogout
      idleTimeoutMinutes={idleTimeoutMinutes}
      hasSession={hasSession}
    />
  );
}
