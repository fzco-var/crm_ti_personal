import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Breadcrumb } from "@/components/breadcrumb";
import { SettingsForm } from "@/features/settings/components/settings-form";
import { getSettings } from "@/features/settings/queries";

export const metadata: Metadata = { title: "Ajustes" };

export default function SettingsPage() {
  return (
    <div className="crm-content">
      <div className="flex flex-col gap-2">
        <Breadcrumb
          items={[{ label: "Configuración" }, { label: "Ajustes" }]}
        />
        <h1 className="crm-title">Ajustes</h1>
        <p className="text-sm text-ink-muted">
          Preferencias del CRM. La apariencia se guarda en este navegador.
        </p>
      </div>
      <Suspense
        fallback={
          <p role="status" className="text-sm text-ink-muted">
            Cargando ajustes…
          </p>
        }
      >
        <SettingsData />
      </Suspense>
    </div>
  );
}

/** Lee la base en cada petición, nunca al prerenderizar. */
async function SettingsData() {
  await connection();
  const settings = await getSettings();
  return <SettingsForm initialSettings={settings} />;
}
