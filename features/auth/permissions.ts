import "server-only";

import { cache } from "react";
import { getSession } from "@/features/auth/session";
import type { PermissionKey } from "@/features/roles/types/role";
import { db } from "@/lib/db";

// Permisos por rol. De features/roles solo se importa el tipo
// PermissionKey: los módulos y las acciones conocidos se repiten aquí, y el
// compilador comprueba que coincidan con el tipo.

type ModuleOf<K> = K extends `${infer M}.${string}` ? M : never;
type ActionOf<K> = K extends `${string}.${infer A}` ? A : never;

const KNOWN_MODULES: Record<ModuleOf<PermissionKey>, true> = {
  clientes: true,
  servicios: true,
  tickets: true,
  proyectos: true,
  reportes: true,
  usuarios: true,
};

const KNOWN_ACTIONS: Record<ActionOf<PermissionKey>, true> = {
  ver: true,
  crear: true,
  editar: true,
  eliminar: true,
  exportar: true,
};

/** `true` si `value` es una clave `"módulo.acción"` de la matriz. */
function isPermissionKey(value: string): value is PermissionKey {
  const [module, action, ...rest] = value.split(".");
  return (
    rest.length === 0 &&
    Object.hasOwn(KNOWN_MODULES, module) &&
    Object.hasOwn(KNOWN_ACTIONS, action)
  );
}

/** Las claves conocidas de unas filas de `rol_permission`, sin repetidos. */
function toPermissionKeys(rows: { permission: string }[]): PermissionKey[] {
  const keys = new Set<PermissionKey>();
  for (const { permission } of rows) {
    if (isPermissionKey(permission)) keys.add(permission);
  }
  return [...keys];
}

/**
 * Permisos del rol del usuario de la sesión. `[]` sin sesión, sin rol o con
 * un rol sin permisos. Una consulta por petición (`cache` de React; en las
 * Server Actions no deduplica); ignora las claves desconocidas de la base.
 */
export const getSessionPermissions = cache(
  async (): Promise<PermissionKey[]> => {
    const session = await getSession();
    if (!session) return [];
    const row = await db.users.findUnique({
      where: { id_user: session.userId },
      select: {
        rol: { select: { rol_permission: { select: { permission: true } } } },
      },
    });
    return row?.rol ? toPermissionKeys(row.rol.rol_permission) : [];
  },
);

/** `true` si el usuario de la sesión tiene el permiso. */
export async function hasPermission(key: PermissionKey): Promise<boolean> {
  return (await getSessionPermissions()).includes(key);
}

/**
 * Permisos de un rol guardado (`[]` si no existe o es `null`), para la regla
 * contra la escalada. Quien llama ya comprobó la sesión.
 */
export async function getRolePermissions(
  roleId: string | null,
): Promise<PermissionKey[]> {
  if (!roleId) return [];
  const rows = await db.rol_permission.findMany({
    where: { id_rol: roleId },
    select: { permission: true },
  });
  return toPermissionKeys(rows);
}
