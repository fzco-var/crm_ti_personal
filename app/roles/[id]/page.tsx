import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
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
  return {
    title: (await getRoleById(id)) ? "Editar rol" : "Rol no encontrado",
  };
}

export default function EditRolePage({ params }: PageProps<"/roles/[id]">) {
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
      <RoleData params={params} />
    </Suspense>
  );
}

/** El rol, todos los roles (para validar el nombre) y sus usuarios. */
async function RoleData({ params }: Pick<PageProps<"/roles/[id]">, "params">) {
  const { id } = await params;
  await connection();
  const role = await getRoleById(id);
  if (!role) notFound();
  const [roles, roleUsers] = await Promise.all([listRoles(), listRoleUsers()]);
  return <RoleEditForm role={role} roles={roles} roleUsers={roleUsers} />;
}
