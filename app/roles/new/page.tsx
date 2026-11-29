import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { RoleCreateForm } from "@/features/roles/components/role-create-form";
import { getSampleRoles } from "@/features/roles/sample-roles";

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
  return <RoleCreateForm roles={getSampleRoles()} />;
}
