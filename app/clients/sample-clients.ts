import { clients } from "@/data/clients";
import type {
  Client,
  ClientActivity,
  SampleClient,
} from "@/features/clients/types/client";

// Temporal (SPEC 16, pasos 2 a 4): las páginas leen la muestra como si fuera
// la base. El paso 5 lo sustituye por features/clients/queries.ts.

export const sampleClients: Client[] = clients.map((sample) => {
  const client: Client & Partial<Pick<SampleClient, "activity">> = {
    ...sample,
    archivedAt: null,
  };
  delete client.activity;
  return client;
});

export function getSampleActivity(id: string): ClientActivity[] {
  const client = clients.find((sample) => sample.id === id);
  return (client?.activity ?? []).map((entry, index) => ({
    id: `${id}-${index}`,
    ...entry,
  }));
}
