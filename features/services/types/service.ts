import type { ServiceFieldErrors } from "@/features/services/schemas";

export type ServiceType =
  | "Mantención"
  | "Hosting e infraestructura"
  | "Dominios y SSL"
  | "Licencias y APIs";
export type ServiceStatus = "Activo" | "En pausa" | "Cancelado";
export type ServicePeriod = "mes" | "año";
export type ServiceNoticeDays = 3 | 7 | 15 | 30;

// Un cobro al cliente por periodo, de `service_charge`.
export interface ServiceCharge {
  id: string; // UUID
  period: string; // "2026-11-01", primer día del mes
  amount: number; // CLP cobrado al cliente ese periodo
  cost: number; // CLP pagado al proveedor ese periodo
  paidAt: string | null; // "2026-11-03"; null es pendiente
}

// Servicio de la base, tal como lo recibe el frontend.
export interface Service {
  id: string; // UUID
  name: string;
  type: ServiceType;
  provider: string; // "Tú" en Mantención
  clientId: string | null; // null tras eliminar el contacto
  projectId: string | null;
  period: ServicePeriod;
  charge: number; // CLP por periodo
  cost: number; // CLP por periodo
  renewDate: string; // "2026-12-10"
  noticeDays: ServiceNoticeDays;
  autoRenew: boolean;
  status: ServiceStatus;
  notes: string; // puede ser ""
  createdAt: string; // ISO 8601
  endDate: string; // "" si no está "Cancelado"
  cancelReason: string; // puede ser ""
  charges: ServiceCharge[]; // del periodo más reciente al más antiguo
}

export type ServiceActivityAction =
  | "created"
  | "updated"
  | "paused"
  | "cancelled"
  | "reactivated"
  | "renewed"
  | "renewal_undone"
  | "charge_paid"
  | "charge_unpaid"
  | "charge_edited";

// Una entrada de la tarjeta "Historial", de `service_activity`.
export interface ServiceActivity {
  id: string; // UUID
  action: ServiceActivityAction;
  text: string; // "Servicio cancelado · motivo: …"
  createdAt: string; // ISO 8601
}

// Resultado de las acciones de features/services/actions/index.ts. `fieldErrors`
// lleva códigos que traduce cada formulario; `formError`, un texto listo para
// mostrar.
export type ServiceActionResult =
  | {
      ok: true;
      service?: Service;
      charge?: ServiceCharge;
      entries?: ServiceActivity[];
      previousRenewDate?: string;
    }
  | { ok: false; fieldErrors?: ServiceFieldErrors; formError?: string };

// Cobro de data/services.ts: solo el seed.
export interface SampleServiceCharge {
  monthsAgo: number; // 0 es el mes en curso
  amount: number; // CLP cobrado al cliente ese periodo
  cost: number; // CLP pagado al proveedor ese periodo
  paidDay: number | null; // día del mes en que pagó; null es pendiente
}

// Servicio de data/services.ts, con desfases: solo el seed.
export interface SampleService {
  id: string; // UUID
  name: string;
  type: ServiceType;
  provider: string; // "Tú" en Mantención
  clientId: string; // contacto, en data/clients.ts
  projectId: string | null; // proyecto de la misma empresa
  period: ServicePeriod;
  charge: number; // CLP por periodo
  cost: number; // CLP por periodo
  renewInDays: number; // desfase respecto a hoy
  noticeDays: ServiceNoticeDays;
  autoRenew: boolean;
  status: ServiceStatus;
  notes: string; // puede ser ""
  createdDaysAgo: number;
  endInDays: number | null; // último día; solo si está "Cancelado"
  cancelReason: string; // puede ser ""
  charges: SampleServiceCharge[]; // del más reciente al más antiguo
}

// Campos con error: los del formulario y los de la fila editable de un cobro.
export type ServiceErrorField =
  keyof ServiceFormValues | "amount" | "chargeCost";

// Textos de error ya traducidos, por campo.
export type ServiceFormErrors = Partial<Record<ServiceErrorField, string>>;

// Valores editables; el alta admite `clientId` vacío.
export interface ServiceFormValues {
  name: string;
  type: ServiceType;
  provider: string;
  clientId: string;
  projectId: string; // "" es "Sin proyecto"
  period: ServicePeriod;
  charge: number; // 0 si está vacío
  cost: number;
  renewDate: string; // "2026-11-26" o ""
  noticeDays: ServiceNoticeDays;
  autoRenew: boolean;
  status: ServiceStatus;
  notes: string;
  endDate: string; // último día al cancelar
  cancelReason: string;
}
