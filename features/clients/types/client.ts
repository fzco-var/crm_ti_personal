export type ClientRole =
  "Decisor" | "Contacto técnico" | "Facturación" | "Usuario final";

// Valores editables; el formulario de alta admite `role` vacío.
export interface ClientFormValues {
  firstName: string;
  lastName: string;
  company: string;
  phonePrefix: string; // "+56"
  phone: string; // solo dígitos en los datos: "955550101"
  email: string;
  street: string;
  unit: string; // depto., oficina o piso; puede ser ""
  city: string; // comuna o ciudad
  region: string;
  role: ClientRole | "";
  notes: string;
}

// Cliente de la base, tal como lo recibe el frontend.
export interface Client extends ClientFormValues {
  id: string; // UUID
  role: ClientRole; // client.contact_role
  createdAt: string; // ISO 8601; "cliente desde"
  archivedAt: string | null; // ISO 8601; null es activo
}

export type ClientActivityAction =
  "created" | "updated" | "archived" | "restored" | "ticket_closed";

export interface ClientActivity {
  id: string; // UUID
  action: ClientActivityAction;
  text: string; // sin la fecha
  createdAt: string; // ISO 8601
}

// Entrada de `createClient`: los campos y si se queda en el alta.
export interface ClientCreateValues extends ClientFormValues {
  createAnother: boolean;
}

// Entrada de `updateClient`: el cliente y sus campos.
export interface ClientUpdateValues extends ClientFormValues {
  id: string;
}

// Resultado de las acciones de features/clients/actions.ts. `fieldErrors`
// lleva códigos ("empty", "invalid", "tooLong") que traduce cada formulario;
// `formError`, un texto listo para mostrar.
export type ClientActionResult =
  | { ok: true; client?: Client; entry?: ClientActivity }
  | {
      ok: false;
      fieldErrors?: Partial<Record<keyof ClientFormValues, string>>;
      formError?: string;
    };

// Cliente de data/clients.ts: el seed y los demás módulos.
export interface SampleClient extends Omit<Client, "archivedAt"> {
  activity: Omit<ClientActivity, "id">[]; // de la más reciente a la más antigua
}
