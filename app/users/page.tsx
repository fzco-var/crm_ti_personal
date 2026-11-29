import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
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
  const [users, roles] = await Promise.all([listUsers(), listRoles()]);
  return <UsersList users={users} roles={roles} />;
}
