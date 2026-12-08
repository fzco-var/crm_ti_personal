import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Breadcrumb } from "@/components/breadcrumb";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can, includesAll } from "@/features/auth/utils";
import { ALL_PERMISSIONS } from "@/features/roles/utils";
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

/**
 * Lee la base en cada petición, nunca al prerenderizar. Regional y Seguridad
 * solo se leen con `usuarios.ver`; sin él, solo hay Apariencia. Seguridad
 * solo se edita con los 30 permisos (`canEditSecurity`): se calcula aquí
 * porque los componentes de ajustes no importan de `features/roles`.
 */
async function SettingsData() {
  await connection();
  const permissions = await getSessionPermissions();
  const settings = can(permissions, "usuarios.ver")
    ? await getSettings()
    : null;
  return (
    <SettingsForm
      initialSettings={settings}
      permissions={permissions}
      canEditSecurity={includesAll(permissions, ALL_PERMISSIONS)}
    />
  );
}
