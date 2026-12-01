import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ClientEditForm } from "@/features/clients/components/client-edit-form";
import {
  getClientById,
  listClientActivity,
  listClients,
} from "@/features/clients/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getClientById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/clients/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  return {
    title: (await getClientById(id))
      ? "Editar cliente"
      : "Cliente no encontrado",
  };
}

export default function EditClientPage({ params }: PageProps<"/clients/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando cliente…
          </p>
        </div>
      }
    >
      <ClientData params={params} />
    </Suspense>
  );
}

async function ClientData({
  params,
}: Pick<PageProps<"/clients/[id]">, "params">) {
  const { id } = await params;
  await connection();
  const [client, clients, activity] = await Promise.all([
    getClientById(id),
    listClients(),
    listClientActivity(id),
  ]);
  if (!client) notFound();

  return (
    <ClientEditForm client={client} clients={clients} activity={activity} />
  );
}
