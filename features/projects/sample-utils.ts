import { clients } from "@/data/clients";
import { projects } from "@/data/projects";
import type { SampleProject } from "@/features/projects/types/project";

/*
 * Proyectos de ejemplo de `data/projects.ts`, para servicios, que todavía no
 * lee los proyectos de la base.
 */

export function findProjectById(id: string) {
  return projects.find((project) => project.id === id);
}

export function findProjectClient(clientId: string) {
  return clients.find((client) => client.id === clientId);
}

export function getClientName(clientId: string) {
  const client = findProjectClient(clientId);
  return client ? `${client.firstName} ${client.lastName}` : "";
}

/** La empresa del proyecto es la de su contacto principal. */
export function getProjectCompany({
  clientId,
}: Pick<SampleProject, "clientId">) {
  return findProjectClient(clientId)?.company ?? "";
}
