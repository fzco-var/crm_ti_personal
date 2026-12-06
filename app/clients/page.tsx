import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { ClientsList } from "@/features/clients/components/clients-list";
import { listClients } from "@/features/clients/queries";

export const metadata: Metadata = { title: "Clientes" };

export default function ClientsPage() {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando clientes…
          </p>
        </div>
      }
    >
      <ClientsData />
    </Suspense>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function ClientsData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "clientes.ver")) return <ForbiddenNotice />;
  return (
    <ClientsList clients={await listClients()} permissions={permissions} />
  );
}
