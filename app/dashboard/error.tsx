"use client";

import { Alert } from "@/components/alert";

/**
 * Si una lectura de la base falla. No muestra `error.message`: en desarrollo
 * llevaría los detalles de la base. `retry` vuelve a pedir el segmento. Sin
 * miga de pan, como la portada.
 */
export default function DashboardError({ retry }: { retry: () => void }) {
  return (
    <div className="crm-content">
      <h1 className="crm-title">Dashboard</h1>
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
        No pudimos cargar el dashboard.
      </Alert>
    </div>
  );
}
