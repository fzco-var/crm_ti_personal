import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import { ClientCreateForm } from "@/features/clients/components/client-create-form";
import { listClients } from "@/features/clients/queries";

export const metadata: Metadata = { title: "Nuevo cliente" };

export default function NewClientPage() {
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
      <NewClientData />
    </Suspense>
  );
}

/** La lista alimenta las sugerencias de empresa y el correo repetido. */
async function NewClientData() {
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "clientes.crear")) return <ForbiddenNotice />;
  return (
    <ClientCreateForm clients={await listClients()} permissions={permissions} />
  );
}
