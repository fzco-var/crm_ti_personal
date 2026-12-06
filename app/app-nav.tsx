import { connection } from "next/server";
import { Suspense } from "react";
import {
  type ActiveNavItem,
  type NavItemId,
  NavMenu,
} from "@/components/app-shell";
import { getSessionPermissions } from "@/features/auth/permissions";
import { can } from "@/features/auth/utils";
import type { PermissionKey } from "@/features/roles/types/role";

/** El permiso que muestra cada elemento del menú; `null`, siempre visible. */
const NAV_PERMISSIONS: Record<NavItemId, PermissionKey | null> = {
  dashboard: null,
  clients: "clientes.ver",
  services: "servicios.ver",
  tickets: "tickets.ver",
  projects: "proyectos.ver",
  users: "usuarios.ver",
  roles: "usuarios.ver",
  settings: null,
};

/**
 * El menú lateral filtrado por los permisos del rol del usuario de la sesión.
 * Se leen en cada petición; mientras cargan, el menú muestra solo Dashboard.
 */
export function AppNav({ active }: { active: ActiveNavItem }) {
  return (
    <Suspense fallback={<NavMenu active={active} allowed={["dashboard"]} />}>
      <AppNavData active={active} />
    </Suspense>
  );
}

async function AppNavData({ active }: { active: ActiveNavItem }) {
  await connection();
  // Si la base falla, solo lo que no pide permisos: la página mostrará su error.
  const permissions = await getSessionPermissions().catch(() => []);
  const allowed = (Object.keys(NAV_PERMISSIONS) as NavItemId[]).filter((id) => {
    const key = NAV_PERMISSIONS[id];
    return key === null || can(permissions, key);
  });
  return <NavMenu active={active} allowed={allowed} />;
}
