import { connection } from "next/server";
import { Suspense } from "react";
import { IdleLogout } from "@/features/auth/components/idle-logout";
import { getSecurityPolicy } from "@/features/settings/queries";

/**
 * El cierre por inactividad de las pantallas con `AppShell`. Lee el plazo en
 * cada petición; si la base falla, es el de por defecto. No pinta nada.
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
  const { idleTimeoutMinutes } = await getSecurityPolicy();
  return <IdleLogout idleTimeoutMinutes={idleTimeoutMinutes} />;
}
