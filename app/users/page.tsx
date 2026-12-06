import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { getSessionUserId } from "@/features/auth/session";
import { can } from "@/features/auth/utils";
import { listRoles } from "@/features/roles/queries";
import { UsersList } from "@/features/users/components/users-list";
import { listUsers } from "@/features/users/queries";

export const metadata: Metadata = { title: "Usuarios" };

export default function UsersPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando usuarios…
          </p>
        </div>
      }
    >
      <UsersData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function UsersData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "usuarios.ver")) return <ForbiddenNotice />;
  const [users, roles, sessionUserId] = await Promise.all([
    listUsers(),
    listRoles(),
    getSessionUserId(),
  ]);
  return (
    <UsersList
      users={users}
      roles={roles}
      sessionUserId={sessionUserId}
      permissions={permissions}
    />
  );
}
