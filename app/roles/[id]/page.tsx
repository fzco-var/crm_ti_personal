import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { roles } from "@/data/roles";
import { RoleEditForm } from "@/features/roles/components/role-edit-form";
import { getSampleRoles } from "@/features/roles/sample-roles";
import { findRoleById } from "@/features/roles/utils";
import { listRoleUsers } from "@/features/users/queries";

export function generateStaticParams() {
  return roles.map(({ id }) => ({ id }));
}

export async function generateMetadata({
  params,
}: PageProps<"/roles/[id]">): Promise<Metadata> {
  const { id } = await params;
  return {
    title: findRoleById(roles, id) ? "Editar rol" : "Rol no encontrado",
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

/** El rol sale de data/roles.ts; sus usuarios, de la base en cada petición. */
async function RoleData({ params }: Pick<PageProps<"/roles/[id]">, "params">) {
  const { id } = await params;
  await connection();
  const list = getSampleRoles();
  const role = findRoleById(list, id);
  if (!role) notFound();
  const roleUsers = await listRoleUsers();
  return <RoleEditForm role={role} roles={list} roleUsers={roleUsers} />;
}
