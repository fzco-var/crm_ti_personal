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
import { listRoles } from "@/features/roles/queries";
import { getSecurityPolicy } from "@/features/settings/queries";
import { UserEditForm } from "@/features/users/components/user-edit-form";
import {
  getUserById,
  listTrustedDevices,
  listUserSessions,
} from "@/features/users/queries";

// Lee `params` y la base, así que se resuelve en cada petición, junto con la
// página. `getUserById` usa `cache`: la página no repite la consulta.
export async function generateMetadata({
  params,
}: PageProps<"/users/[id]">): Promise<Metadata> {
  const { id } = await params;
  await connection();
  // Sin permiso no consulta el usuario: el título no revela si existe.
  if (!(await hasPermission("usuarios.ver"))) return { title: "Usuarios" };
  return {
    title: (await getUserById(id)) ? "Editar usuario" : "Usuario no encontrado",
  };
}

export default function EditUserPage({
  params,
  searchParams,
}: PageProps<"/users/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="crm-content">
          <p role="status" className="text-sm text-ink-muted">
            Cargando usuario…
          </p>
        </div>
      }
    >
      <UserData params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** `?created=1` llega desde el alta y muestra su aviso. */
async function UserData({ params, searchParams }: PageProps<"/users/[id]">) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  await connection();
  const permissions = await getSessionPermissions();
  if (!can(permissions, "usuarios.ver")) return <ForbiddenNotice />;
  const [user, roles, policy, sessionUserId, sessions, trustedDevices] =
    await Promise.all([
      getUserById(id),
      listRoles(),
      getSecurityPolicy(),
      getSessionUserId(),
      listUserSessions(id),
      listTrustedDevices(id),
    ]);
  if (!user) notFound();

  return (
    <UserEditForm
      user={user}
      roles={roles}
      sessionUserId={sessionUserId}
      sessions={sessions}
      trustedDevices={trustedDevices}
      minPasswordLength={policy.minPasswordLength}
      permissions={permissions}
      created={created === "1"}
    />
  );
}
