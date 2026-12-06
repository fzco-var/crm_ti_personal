import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { RoleCreateForm } from "@/features/roles/components/role-create-form";
import { listRoles } from "@/features/roles/queries";

export const metadata: Metadata = { title: "Crear rol" };

export default function NewRolePage() {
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
      <NewRoleData />
    </Suspense>
  );
}

/** La lista sirve para validar nombre y clave repetidos en el cliente. */
async function NewRoleData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "usuarios.crear")) return <ForbiddenNotice />;
  return <RoleCreateForm roles={await listRoles()} permissions={permissions} />;
}
