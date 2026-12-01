import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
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
  return <ClientCreateForm clients={await listClients()} />;
}
