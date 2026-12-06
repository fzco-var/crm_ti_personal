import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { getSessionUserId } from "@/features/auth/session";
import { can } from "@/features/auth/utils";
import { RolesList } from "@/features/roles/components/roles-list";
import { listRoles } from "@/features/roles/queries";
import { listRoleUsers } from "@/features/users/queries";

export const metadata: Metadata = { title: "Roles y permisos" };

export default function RolesPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando roles…
          </p>
        </div>
      }
    >
      <RolesData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function RolesData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "usuarios.ver")) return <ForbiddenNotice />;
  const [roles, roleUsers, sessionUserId] = await Promise.all([
    listRoles(),
    listRoleUsers(),
    getSessionUserId(),
  ]);
  return (
    <RolesList
      roles={roles}
      roleUsers={roleUsers}
      sessionUserId={sessionUserId}
      permissions={permissions}
    />
  );
}
