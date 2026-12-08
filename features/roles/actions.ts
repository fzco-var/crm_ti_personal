"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  ESCALATION_ROLE_ERROR,
  FORBIDDEN_ERROR,
  OWN_ROLE_ERROR,
} from "@/features/auth/constants";
import {
  getRolePermissions,
  getSessionPermissions,
  hasPermission,
} from "@/features/auth/permissions";
import { requireActionSession } from "@/features/auth/session";
import { includesAll } from "@/features/auth/utils";
import { ADMIN_ROLE_KEY, PERMISSION_TOTAL } from "@/features/roles/constants";
import { ROLE_SELECT, toRole } from "@/features/roles/queries";
import {
  createRoleSchema,
  getRoleFieldErrors,
  restoreRoleSchema,
  roleIdSchema,
  updateRoleSchema,
} from "@/features/roles/schemas";
import type {
  RoleActionField,
  RoleActionResult,
  RoleFormValues,
} from "@/features/roles/types/role";
import {
  generateRoleKey,
  getCopyNameAndKey,
  getRoleKeyError,
  isRoleKeyTaken,
  isRoleNameTaken,
} from "@/features/roles/utils";
import { db } from "@/lib/db";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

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
function listRoleNamesAndKeys(tx: Prisma.TransactionClient = db) {
  return tx.rol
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
  await requireActionSession();
  if (!(await hasPermission("usuarios.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsed = createRoleSchema.safeParse(input);
  if (!parsed.success) return invalid(getRoleFieldErrors(parsed));
  const values = parsed.data;
  if (!includesAll(mine, values.permissions)) {
    return { ok: false, formError: ESCALATION_ROLE_ERROR };
  }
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
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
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
    // El rol propio no se edita, aunque solo cambien el nombre o la descripción.
    const own = await db.users.findUnique({
      where: { id_user: session.userId },
      select: { id_rol: true },
    });
    if (own?.id_rol === id) return { ok: false, formError: OWN_ROLE_ERROR };
    if (
      !includesAll(mine, values.permissions) ||
      !includesAll(mine, await getRolePermissions(id))
    ) {
      return { ok: false, formError: ESCALATION_ROLE_ERROR };
    }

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

/**
 * Crea una copia personalizada con la descripción y los permisos del original,
 * con el primer nombre y clave libres de `getCopyNameAndKey`. Devuelve la copia.
 */
export async function duplicateRole(id: string): Promise<RoleActionResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedId = roleIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: ROLE_GONE };
  const roleId = parsedId.data;

  let copyKey = "";
  try {
    // Un rol que ya no existe no tiene permisos: la transacción da ROLE_GONE.
    if (!includesAll(mine, await getRolePermissions(roleId))) {
      return { ok: false, formError: ESCALATION_ROLE_ERROR };
    }
    const row = await db.$transaction(async (tx) => {
      const original = await tx.rol.findUnique({
        where: { id_rol: roleId },
        select: {
          rol: true,
          intern_key: true,
          description: true,
          rol_permission: { select: { permission: true } },
        },
      });
      if (!original) throw new Rejected({ ok: false, formError: ROLE_GONE });

      const copy = getCopyNameAndKey(await listRoleNamesAndKeys(tx), {
        name: original.rol,
        key: original.intern_key,
      });
      copyKey = copy.key;
      return tx.rol.create({
        data: {
          rol: copy.name,
          intern_key: copy.key,
          description: original.description,
          system: false,
          rol_permission: {
            createMany: { data: original.rol_permission },
          },
        },
        select: ROLE_SELECT,
      });
    });
    revalidateRoles();
    return { ok: true, role: toRole(row) };
  } catch (error) {
    if (error instanceof Rejected) return error.result;
    // Otra copia tomó la misma clave entre la lectura y la escritura.
    if (isUniqueError(error)) {
      return {
        ok: false,
        formError: `Ya existe un rol con la clave ${copyKey}.`,
      };
    }
    logError("duplicateRole", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

function getReassignText(userCount: number) {
  return userCount === 1
    ? "Reasigna a su usuario antes de eliminarlo."
    : `Reasigna a sus ${userCount} usuarios antes de eliminarlo.`;
}

/**
 * Borra un rol personalizado sin usuarios. En una transacción, borra sus
 * permisos (las relaciones son `NoAction`) y después el rol.
 */
export async function deleteRole(id: string): Promise<RoleActionResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedId = roleIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: ROLE_GONE };
  const roleId = parsedId.data;

  try {
    if (!includesAll(mine, await getRolePermissions(roleId))) {
      return { ok: false, formError: ESCALATION_ROLE_ERROR };
    }
    await db.$transaction(async (tx) => {
      const stored = await tx.rol.findUnique({
        where: { id_rol: roleId },
        select: { system: true },
      });
      if (!stored) throw new Rejected({ ok: false, formError: ROLE_GONE });
      if (stored.system) {
        throw new Rejected({
          ok: false,
          formError: "Los roles del sistema no se pueden eliminar.",
        });
      }
      const userCount = await tx.users.count({ where: { id_rol: roleId } });
      if (userCount > 0) {
        throw new Rejected({
          ok: false,
          formError: getReassignText(userCount),
        });
      }
      await tx.rol_permission.deleteMany({ where: { id_rol: roleId } });
      await tx.rol.delete({ where: { id_rol: roleId } });
    });
  } catch (error) {
    if (error instanceof Rejected) return error.result;
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return { ok: false, formError: ROLE_GONE };
    }
    logError("deleteRole", error);
    return { ok: false, formError: SAVE_ERROR };
  }
  // Sin revalidatePath, como `deleteUser`: haría que Next volviera a pedir la
  // edición del rol borrado, que mostraría "Rol no encontrado" en vez del aviso.
  // /roles y /users leen la base en cada petición, así que al volver ya no aparece.
  return { ok: true };
}

const ROLE_EXISTS = "Este rol ya existe.";
const RESTORE_TAKEN =
  "No pudimos deshacer: ya existe un rol con ese nombre o esa clave.";

/**
 * "Deshacer" tras eliminar: recrea el rol con el mismo UUID, clave, permisos
 * y `created_at`, personalizado y con `updated_at = now()`.
 */
export async function restoreRole(input: {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: RoleFormValues["permissions"];
  createdAt: string;
}): Promise<RoleActionResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsed = restoreRoleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, formError: SAVE_ERROR };
  const values = parsed.data;
  if (!includesAll(mine, values.permissions)) {
    return { ok: false, formError: ESCALATION_ROLE_ERROR };
  }

  try {
    const row = await db.$transaction(async (tx) => {
      const existing = await tx.rol.findUnique({
        where: { id_rol: values.id },
        select: { id_rol: true },
      });
      if (existing) throw new Rejected({ ok: false, formError: ROLE_EXISTS });
      const others = await listRoleNamesAndKeys(tx);
      if (
        isRoleNameTaken(others, values.name) ||
        isRoleKeyTaken(others, values.key)
      ) {
        throw new Rejected({ ok: false, formError: RESTORE_TAKEN });
      }
      return tx.rol.create({
        data: {
          id_rol: values.id,
          rol: values.name,
          intern_key: values.key,
          description: values.description || null,
          system: false,
          created_at: new Date(values.createdAt),
          updated_at: new Date(),
          rol_permission: {
            createMany: {
              data: values.permissions.map((permission) => ({ permission })),
            },
          },
        },
        select: ROLE_SELECT,
      });
    });
    revalidateRoles();
    return { ok: true, role: toRole(row) };
  } catch (error) {
    if (error instanceof Rejected) return error.result;
    // Otra petición recreó el rol o tomó su clave entre la lectura y la escritura.
    if (isUniqueError(error)) {
      try {
        const existing = await db.rol.findUnique({
          where: { id_rol: values.id },
          select: { id_rol: true },
        });
        return { ok: false, formError: existing ? ROLE_EXISTS : RESTORE_TAKEN };
      } catch (lookupError) {
        logError("restoreRole", lookupError);
        return { ok: false, formError: SAVE_ERROR };
      }
    }
    logError("restoreRole", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}
