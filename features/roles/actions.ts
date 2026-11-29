"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createRoleSchema, getRoleFieldErrors } from "@/features/roles/schemas";
import type {
  RoleActionField,
  RoleActionResult,
  RoleFormValues,
} from "@/features/roles/types/role";
import {
  generateRoleKey,
  getRoleKeyError,
  isRoleNameTaken,
} from "@/features/roles/utils";
import { db } from "@/lib/db";

// Endpoints POST públicos: hasta el spec de autenticación no comprueban la
// sesión, así que solo se usan en local y en preview.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

type FieldErrors = Partial<Record<RoleActionField, string>>;

function invalid(fieldErrors: FieldErrors): RoleActionResult {
  return { ok: false, fieldErrors };
}

/** Registra el error sin los valores del formulario ni la consulta. */
function logError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[roles] ${action} falló: ${detail}`);
}

function isUniqueError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/** Los nombres y claves de todos los roles, para comprobar repetidos. */
function listRoleNamesAndKeys() {
  return db.rol
    .findMany({ select: { id_rol: true, rol: true, intern_key: true } })
    .then((rows) =>
      rows.map((row) => ({
        id: row.id_rol,
        name: row.rol,
        key: row.intern_key,
      })),
    );
}

function revalidateRoles() {
  revalidatePath("/roles", "layout");
  revalidatePath("/users", "layout");
}

/**
 * Crea un rol personalizado con sus permisos y redirige a su edición con
 * `?created=1`. La clave la genera el servidor a partir del nombre.
 */
export async function createRole(
  input: RoleFormValues,
): Promise<RoleActionResult> {
  const parsed = createRoleSchema.safeParse(input);
  if (!parsed.success) return invalid(getRoleFieldErrors(parsed));
  const values = parsed.data;
  const key = generateRoleKey(values.name);

  let id: string;
  try {
    const others = await listRoleNamesAndKeys();
    if (isRoleNameTaken(others, values.name)) return invalid({ name: "taken" });
    const keyError = getRoleKeyError(others, key);
    if (keyError) return invalid({ key: keyError });

    // La escritura anidada crea el rol y sus permisos en una sola transacción.
    const created = await db.rol.create({
      data: {
        rol: values.name,
        intern_key: key,
        description: values.description || null,
        system: false,
        rol_permission: {
          createMany: {
            data: values.permissions.map((permission) => ({ permission })),
          },
        },
      },
      select: { id_rol: true },
    });
    id = created.id_rol;
  } catch (error) {
    // `intern_key` es la única restricción única de `rol`; los permisos no
    // pueden repetirse porque el esquema ya rechaza los duplicados.
    if (isUniqueError(error)) return invalid({ key: "taken" });
    logError("createRole", error);
    return { ok: false, formError: SAVE_ERROR };
  }

  revalidateRoles();
  // Fuera del try: `redirect` lanza para navegar.
  redirect(`/roles/${id}?created=1`);
}
