import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import {
  getSessionPermissions,
  hasPermission,
} from "@/features/auth/permissions";
import { getSessionUserId } from "@/features/auth/session";
import { can } from "@/features/auth/utils";
import { RoleEditForm } from "@/features/roles/components/role-edit-form";
import { getRoleById, listRoles } from "@/features/roles/queries";
import { listRoleUsers } from "@/features/users/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getRoleById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/roles/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  // Sin permiso no consulta el rol: el título no revela si existe.
  if (!(await hasPermission("usuarios.ver"))) {
    return { title: "Roles y permisos" };
  }
  return {
    title: (await getRoleById(id)) ? "Editar rol" : "Rol no encontrado",
  };
}

export default function EditRolePage({
  params,
  searchParams,
}: PageProps<"/roles/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando rol…
          </p>
        </div>
      }
    >
      <RoleData params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * El rol, todos los roles (para validar el nombre) y sus usuarios.
 * `?created=1` llega desde el alta y muestra su aviso.
 */
async function RoleData({ params, searchParams }: PageProps<"/roles/[id]">) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "usuarios.ver")) return <ForbiddenNotice />;
  const role = await getRoleById(id);
  if (!role) notFound();
  const [roles, roleUsers, sessionUserId] = await Promise.all([
    listRoles(),
    listRoleUsers(),
    getSessionUserId(),
  ]);
  return (
    <RoleEditForm
      role={role}
      roles={roles}
      roleUsers={roleUsers}
      sessionUserId={sessionUserId}
      permissions={permissions}
      created={created === "1"}
    />
  );
}
