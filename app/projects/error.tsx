"use client";

import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";

/**
 * Si una lectura de la base falla. No muestra `error.message`: en desarrollo
 * llevaría los detalles de la base. `retry` vuelve a pedir el segmento.
 */
export default function ProjectsError({ retry }: { retry: () => void }) {
  return (
    <div className="crm-content">
      <div className="flex flex-col gap-2">
        <Breadcrumb items={[{ label: "Operación" }, { label: "Proyectos" }]} />
        <h1 className="crm-title">Proyectos</h1>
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
        No pudimos cargar los proyectos.
      </Alert>
    </div>
  );
}
