"use client";

import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";

/**
 * Si la lectura de la base falla. No muestra `error.message`: en desarrollo
 * llevaría los detalles de la base. `retry` vuelve a pedir el segmento.
 */
export default function SettingsError({ retry }: { retry: () => void }) {
  return (
    <div className="crm-content">
      <div className="flex flex-col gap-2">
        <Breadcrumb
          items={[{ label: "Configuración" }, { label: "Ajustes" }]}
        />
        <h1 className="crm-title">Ajustes</h1>
      </div>
      <Alert
        variant="danger"
        action={
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            onClick={() => retry()}
          >
            Reintentar
          </button>
        }
      >
        No pudimos cargar los ajustes.
      </Alert>
    </div>
  );
}
