import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { getSampleRoles } from "@/features/roles/sample-roles";
import { UserCreateForm } from "@/features/users/components/user-create-form";

export const metadata: Metadata = { title: "Nuevo usuario" };

export default function NewUserPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando usuario…
          </p>
        </div>
      }
    >
      <NewUserData />
    </Suspense>
  );
}

async function NewUserData() {
  await connection();
  return <UserCreateForm roles={getSampleRoles()} />;
}
