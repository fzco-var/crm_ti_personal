"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createUserSchema, getIssueCodes } from "@/features/users/schemas";
import type {
  UserActionField,
  UserActionResult,
  UserCreateValues,
} from "@/features/users/types/user";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";

// Endpoints POST públicos: hasta el spec de autenticación no comprueban la
// sesión, así que solo se usan en local y en preview.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";

type FieldErrors = Partial<Record<UserActionField, string>>;

function invalid(fieldErrors: FieldErrors): UserActionResult {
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
  console.error(`[users] ${action} falló: ${detail}`);
}

async function roleExists(roleId: string) {
  const role = await db.rol.findUnique({
    where: { id_rol: roleId },
    select: { id_rol: true },
  });
  return role !== null;
}

/**
 * Traduce `P2002` al campo repetido. Si la restricción no se identifica,
 * consulta cuál de los dos valores ya existe en otro usuario.
 */
async function getUniqueErrors(
  error: Prisma.PrismaClientKnownRequestError,
  values: { username: string; email: string },
  excludeId?: string,
): Promise<FieldErrors> {
  const meta = JSON.stringify(error.meta ?? {});
  const errors: FieldErrors = {};
  if (meta.includes("user_name")) errors.username = "taken";
  if (meta.includes("email")) errors.email = "taken";
  if (errors.username || errors.email) return errors;

  const others = await db.users.findMany({
    where: {
      OR: [{ user_name: values.username }, { email: values.email }],
      ...(excludeId && { NOT: { id_user: excludeId } }),
    },
    select: { user_name: true, email: true },
  });
  if (others.some((other) => other.user_name === values.username)) {
    errors.username = "taken";
  }
  if (others.some((other) => other.email === values.email)) {
    errors.email = "taken";
  }
  return errors;
}

function isUniqueError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function revalidateUsers() {
  revalidatePath("/users", "layout");
  revalidatePath("/roles", "layout");
}

/** La entrada llega del navegador: se valida entera aunque el tipo la describa. */
export async function createUser(
  input: UserCreateValues,
): Promise<UserActionResult> {
  const parsed = createUserSchema.safeParse(input);
  if (!parsed.success) return invalid(getIssueCodes(parsed.error));
  const values = parsed.data;

  let id: string;
  try {
    if (!(await roleExists(values.roleId))) {
      return invalid({ roleId: "invalid" });
    }
    const created = await db.users.create({
      data: {
        first_name: values.firstName,
        last_name: values.lastName,
        user_name: values.username,
        email: values.email,
        password: await hashPassword(values.password),
        id_rol: values.roleId,
        active: true,
        two_factor_active: false,
        password_temporary: values.forcePasswordChange,
      },
      select: { id_user: true },
    });
    id = created.id_user;
  } catch (error) {
    if (isUniqueError(error)) {
      try {
        return invalid(await getUniqueErrors(error, values));
      } catch (lookupError) {
        logError("createUser", lookupError);
        return { ok: false, formError: SAVE_ERROR };
      }
    }
    logError("createUser", error);
    return { ok: false, formError: SAVE_ERROR };
  }

  revalidateUsers();
  // Fuera del try: `redirect` lanza para navegar.
  redirect(`/users/${id}?created=1`);
}
