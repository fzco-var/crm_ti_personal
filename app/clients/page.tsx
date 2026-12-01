import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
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
  return <ClientsList clients={await listClients()} />;
}
