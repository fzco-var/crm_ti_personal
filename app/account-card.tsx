import { connection } from "next/server";
import { Suspense } from "react";
import { getSessionUser } from "@/features/auth/session";
import { getFullName } from "@/features/users/utils";
import { getInitials } from "@/lib/text";

/**
 * El nombre y el rol del usuario de la sesión en la tarjeta del menú. Se leen
 * en cada petición; mientras carga, o si la base falla, la tarjeta queda vacía.
 */
export function AccountCard() {
  return (
    <Suspense fallback={<AccountCardView />}>
      <AccountCardData />
    </Suspense>
  );
}

async function AccountCardData() {
  await connection();
  const user = await getSessionUser().catch(() => null);
  if (!user) return <AccountCardView />;
  return (
    <AccountCardView
      initials={getInitials(user.firstName, user.lastName)}
      name={getFullName(user)}
      role={user.roleName || "Sin rol"}
    />
  );
}

function AccountCardView({
  initials = "··",
  name = "",
  role = "",
}: {
  initials?: string;
  name?: string;
  role?: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex size-[34px] flex-none items-center justify-center rounded-full bg-ink font-mono text-xs text-ink-inverse"
      >
        {initials}
      </span>
      <span className="flex min-h-[34px] min-w-0 flex-col justify-center">
        <span className="truncate text-compact font-bold">{name}</span>
        <span className="truncate text-xs text-ink-muted">{role}</span>
      </span>
    </div>
  );
}
