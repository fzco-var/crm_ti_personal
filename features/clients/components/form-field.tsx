import type { Client, ClientFormValues } from "@/features/clients/types/client";

export type ClientFormErrors = Partial<Record<keyof ClientFormValues, string>>;

export interface ClientFieldsProps {
  values: ClientFormValues;
  errors: ClientFormErrors;
  onChange: (changes: Partial<ClientFormValues>) => void;
  /** Todos los clientes: sugerencias de empresa y correo repetido. */
  clients: Client[];
  /** Valores guardados. Solo en la edición: marca los cambios. */
  original?: ClientFormValues & { id: string };
}
