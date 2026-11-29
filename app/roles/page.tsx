import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { RolesList } from "@/features/roles/components/roles-list";
import { getSampleRoles } from "@/features/roles/sample-roles";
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

/** Los roles siguen en data/roles.ts; sus usuarios se leen de la base. */
async function RolesData() {
  await connection();
  const roleUsers = await listRoleUsers();
  return <RolesList roles={getSampleRoles()} roleUsers={roleUsers} />;
}
