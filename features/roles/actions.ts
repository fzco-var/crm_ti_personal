"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ADMIN_ROLE_KEY, PERMISSION_TOTAL } from "@/features/roles/constants";
import { ROLE_SELECT, toRole } from "@/features/roles/queries";
import {
  createRoleSchema,
  getRoleFieldErrors,
  updateRoleSchema,
} from "@/features/roles/schemas";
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
const ROLE_GONE = "Este rol ya no existe.";

/** Lo lanza la transacción para salir con un resultado sin escribir nada. */
class Rejected extends Error {
  constructor(readonly result: RoleActionResult) {
    super("rejected");
  }
}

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

/**
 * Guarda nombre, descripción y permisos, y devuelve el rol. Los permisos se
 * reemplazan enteros. Un rol del sistema no cambia de nombre, y Administrador
 * conserva siempre los 30 permisos.
 */
export async function updateRole(
  input: RoleFormValues & { id: string },
): Promise<RoleActionResult> {
  const parsed = updateRoleSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = getRoleFieldErrors(parsed);
    if (Object.values(fieldErrors).some(Boolean)) return invalid(fieldErrors);
    // Un `id` que no es UUID no puede existir; otra clave sobrante, no.
    const badId = parsed.error.issues.some((issue) => issue.path[0] === "id");
    return { ok: false, formError: badId ? ROLE_GONE : SAVE_ERROR };
  }
  const { id, ...values } = parsed.data;

  try {
    const row = await db.$transaction(async (tx) => {
      const stored = await tx.rol.findUnique({
        where: { id_rol: id },
        select: { rol: true, intern_key: true, system: true },
      });
      if (!stored) throw new Rejected({ ok: false, formError: ROLE_GONE });
      if (stored.system && values.name !== stored.rol) {
        throw new Rejected({
          ok: false,
          formError: "Los roles del sistema no se pueden renombrar.",
        });
      }
      if (
        stored.intern_key === ADMIN_ROLE_KEY &&
        values.permissions.length !== PERMISSION_TOTAL
      ) {
        throw new Rejected({
          ok: false,
          formError: "El rol Administrador siempre tiene todos los permisos.",
        });
      }
      const others = await tx.rol.findMany({
        where: { NOT: { id_rol: id } },
        select: { id_rol: true, rol: true },
      });
      const names = others.map((other) => ({
        id: other.id_rol,
        name: other.rol,
      }));
      if (isRoleNameTaken(names, values.name)) {
        throw new Rejected(invalid({ name: "taken" }));
      }

      await tx.rol_permission.deleteMany({ where: { id_rol: id } });
      await tx.rol_permission.createMany({
        data: values.permissions.map((permission) => ({
          id_rol: id,
          permission,
        })),
      });
      return tx.rol.update({
        where: { id_rol: id },
        data: {
          rol: values.name,
          description: values.description || null,
          updated_at: new Date(),
        },
        select: ROLE_SELECT,
      });
    });
    revalidateRoles();
    return { ok: true, role: toRole(row) };
  } catch (error) {
    if (error instanceof Rejected) return error.result;
    // El rol desapareció entre la lectura y la escritura.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return { ok: false, formError: ROLE_GONE };
    }
    logError("updateRole", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}
