import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AccountView } from "@/features/account/components/account-view";
import { getAccount } from "@/features/account/queries";
import { getSessionUserId } from "@/features/auth/session";
import { getSecurityPolicy } from "@/features/settings/queries";
import { listTrustedDevices, listUserSessions } from "@/features/users/queries";

export const metadata: Metadata = { title: "Mi cuenta" };

export default function AccountPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando tu cuenta…
          </p>
        </div>
      }
    >
      <AccountData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function AccountData() {
  await connection();
  const userId = await getSessionUserId();
  const [account, sessions, trustedDevices, policy] = await Promise.all([
    getAccount(),
    listUserSessions(userId),
    listTrustedDevices(userId),
    getSecurityPolicy(),
  ]);
  return (
    <AccountView
      account={account}
      sessions={sessions}
      trustedDevices={trustedDevices}
      minPasswordLength={policy.minPasswordLength}
    />
  );
}
