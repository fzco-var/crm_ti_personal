export type PermissionModule =
  "clientes" | "servicios" | "tickets" | "proyectos" | "reportes" | "usuarios";
export type PermissionAction =
  "ver" | "crear" | "editar" | "eliminar" | "exportar";
export type PermissionKey = `${PermissionModule}.${PermissionAction}`; // "tickets.editar"

// Rol de la base, tal como lo recibe el frontend.
export interface Role {
  id: string; // UUID
  key: string; // "solo_lectura", rol.intern_key; no cambia al renombrar
  name: string; // "Solo lectura", rol.rol, hasta 20 caracteres
  description: string; // "" si rol.description es NULL
  system: boolean; // no se puede eliminar ni renombrar
  permissions: PermissionKey[]; // sin repetidos, en el orden de la matriz
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601; última modificación, siempre por Martín Vidal
}

// Rol de data/roles.ts, solo para el seed.
export interface SampleRole extends Omit<Role, "createdAt" | "updatedAt"> {
  createdDaysAgo: number;
  updatedDaysAgo: number;
}

// Usuario de un rol, leído de la base por `listRoleUsers` (features/users/queries).
export interface RoleUser {
  id: string; // UUID
  firstName: string;
  lastName: string;
  username: string;
  roleId: string; // "" si id_rol es null
  active: boolean;
}

// Valores editables del alta y la edición.
export interface RoleFormValues {
  name: string;
  description: string;
  permissions: PermissionKey[];
}
