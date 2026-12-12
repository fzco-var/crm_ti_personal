"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  ESCALATION_ROLE_ASSIGN_ERROR,
  ESCALATION_USER_ERROR,
  FORBIDDEN_ERROR,
} from "@/features/auth/constants";
import {
  getRolePermissions,
  getSessionPermissions,
  hasPermission,
} from "@/features/auth/permissions";
import {
  deleteUserSessions,
  deleteUserTrustedDevices,
  requireActionSession,
} from "@/features/auth/session";
import { includesAll } from "@/features/auth/utils";
import type { PermissionKey } from "@/features/roles/types/role";
import { getSecurityPolicy } from "@/features/settings/queries";
import {
  USER_SELECT,
  listTrustedDevices,
  listUserSessions,
  toUser,
} from "@/features/users/queries";
import {
  getCreateUserSchema,
  getIssueCodes,
  getResetTwoFactorSchema,
  getUpdateUserSchema,
  userIdSchema,
} from "@/features/users/schemas";
import type {
  TrustedDevicesResult,
  UserActionField,
  UserActionResult,
  UserCreateValues,
  UserSessionsResult,
  UserUpdateValues,
} from "@/features/users/types/user";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";

// Cada acción empieza con requireActionSession() y hasPermission(...), fuera
// de cualquier try: las peticiones con Next-Action atraviesan el proxy.

const SAVE_ERROR = "No pudimos guardar los cambios. Inténtalo de nuevo.";
const USER_GONE = "Este usuario ya no existe.";
const OWN_PASSWORD_ERROR = "No puedes cambiar tu propia contraseña aquí.";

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

/** Los permisos del rol del usuario: `[]` sin rol o si ya no existe. */
async function getUserRolePermissions(userId: string) {
  const row = await db.users.findUnique({
    where: { id_user: userId },
    select: { id_rol: true },
  });
  return getRolePermissions(row?.id_rol ?? null);
}

/**
 * Regla contra la escalada: solo se actúa sobre un usuario cuyos permisos
 * están en los de la sesión. Devuelve el error, o `null` si se puede.
 */
async function checkTargetUser(
  action: string,
  mine: PermissionKey[],
  userId: string,
): Promise<{ ok: false; formError: string } | null> {
  try {
    if (includesAll(mine, await getUserRolePermissions(userId))) return null;
    return { ok: false, formError: ESCALATION_USER_ERROR };
  } catch (error) {
    logError(action, error);
    return { ok: false, formError: SAVE_ERROR };
  }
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

/**
 * `P2002` pasa al campo repetido y `P2025` (la fila desapareció entre la
 * lectura y la escritura) a "Este usuario ya no existe.". El resto se registra.
 */
async function handleWriteError(
  action: string,
  error: unknown,
  values?: { username: string; email: string },
  excludeId?: string,
): Promise<UserActionResult> {
  if (values && isUniqueError(error)) {
    try {
      return invalid(await getUniqueErrors(error, values, excludeId));
    } catch (lookupError) {
      logError(action, lookupError);
      return { ok: false, formError: SAVE_ERROR };
    }
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2025"
  ) {
    return { ok: false, formError: USER_GONE };
  }
  logError(action, error);
  return { ok: false, formError: SAVE_ERROR };
}

function revalidateUsers() {
  revalidatePath("/users", "layout");
  revalidatePath("/roles", "layout");
}

/**
 * El largo mínimo vigente. Se relee en cada llamada: el formulario pudo
 * abrirse con una política anterior. Nunca falla.
 */
async function getMinPasswordLength() {
  return (await getSecurityPolicy()).minPasswordLength;
}

/** La entrada llega del navegador: se valida entera aunque el tipo la describa. */
export async function createUser(
  input: UserCreateValues,
): Promise<UserActionResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.crear"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const schema = getCreateUserSchema(await getMinPasswordLength());
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalid(getIssueCodes(parsed.error));
  const values = parsed.data;

  let id: string;
  try {
    if (!(await roleExists(values.roleId))) {
      return invalid({ roleId: "invalid" });
    }
    if (!includesAll(mine, await getRolePermissions(values.roleId))) {
      return { ok: false, formError: ESCALATION_ROLE_ASSIGN_ERROR };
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
        password_temporary: true,
      },
      select: { id_user: true },
    });
    id = created.id_user;
  } catch (error) {
    return handleWriteError("createUser", error, values);
  }

  revalidateUsers();
  // Fuera del try: `redirect` lanza para navegar.
  redirect(`/users/${id}?created=1`);
}

/**
 * Escribe un cambio inmediato y devuelve el usuario, o `P2025` si ya no existe.
 * `afterUpdate` escribe lo que acompaña al cambio (borrar sesiones o códigos)
 * en la misma transacción.
 */
async function updateFlags(
  action: string,
  id: string,
  data: Prisma.usersUpdateInput,
  afterUpdate?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<UserActionResult> {
  try {
    const row = await db.$transaction(async (tx) => {
      const updated = await tx.users.update({
        where: { id_user: id },
        data,
        select: USER_SELECT,
      });
      await afterUpdate?.(tx);
      return updated;
    });
    revalidateUsers();
    return { ok: true, user: toUser(row) };
  } catch (error) {
    return handleWriteError(action, error);
  }
}

/**
 * Desactiva o reactiva la cuenta. La propia no se puede desactivar. Al
 * desactivar, borra sus sesiones (su siguiente navegación lleva a /login) y
 * sus dispositivos de confianza.
 */
export async function setUserActive(
  id: string,
  active: boolean,
): Promise<UserActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedId = userIdSchema.safeParse(id);
  const parsedActive = z.boolean().safeParse(active);
  if (!parsedId.success) return { ok: false, formError: USER_GONE };
  if (!parsedActive.success) return { ok: false, formError: SAVE_ERROR };
  if (parsedId.data === session.userId && !parsedActive.data) {
    return { ok: false, formError: "No puedes desactivar tu propia cuenta." };
  }
  const userId = parsedId.data;
  const rejected = await checkTargetUser("setUserActive", mine, userId);
  if (rejected) return rejected;
  return updateFlags(
    "setUserActive",
    userId,
    { active: parsedActive.data },
    parsedActive.data
      ? undefined
      : async (tx) => {
          await deleteUserSessions(tx, userId);
          await deleteUserTrustedDevices(tx, userId);
        },
  );
}

/**
 * La 2FA pasa a "Pendiente": tendrá que configurarla al entrar. En una
 * transacción guarda la contraseña temporal (la anterior deja de servir y la
 * nueva caduca a las 72 horas), borra el secreto, el secreto de un cambio de
 * teléfono en curso, el último intervalo, los códigos de respaldo y los
 * dispositivos de confianza, escribe `two_factor_reset_at` (solo como
 * registro) y borra sus sesiones. La propia no se puede restablecer: el
 * usuario cambia su teléfono desde `/account`.
 */
export async function resetTwoFactor(input: {
  id: string;
  temporaryPassword: string;
}): Promise<UserActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const schema = getResetTwoFactorSchema(await getMinPasswordLength());
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const codes = getIssueCodes(parsed.error);
    if (codes.id || !codes.temporaryPassword) {
      return { ok: false, formError: codes.id ? USER_GONE : SAVE_ERROR };
    }
    // Sin el campo, Zod da su propio mensaje: cuenta como vacío.
    const code = ["tooShort", "tooLong"].includes(codes.temporaryPassword)
      ? codes.temporaryPassword
      : "empty";
    return invalid({ temporaryPassword: code });
  }
  const { id: userId, temporaryPassword } = parsed.data;
  if (userId === session.userId) {
    return { ok: false, formError: "No puedes restablecer tu propia 2FA." };
  }
  const rejected = await checkTargetUser("resetTwoFactor", mine, userId);
  if (rejected) return rejected;
  // Antes de la transacción: scrypt tarda ~250 ms.
  const password = await hashPassword(temporaryPassword);
  const now = new Date();
  return updateFlags(
    "resetTwoFactor",
    userId,
    {
      password,
      password_temporary: true,
      password_changed_at: now,
      two_factor_active: false,
      totp_secret: null,
      totp_pending_secret: null,
      totp_last_step: null,
      two_factor_reset_at: now,
    },
    async (tx) => {
      await tx.user_backup_code.deleteMany({ where: { id_user: userId } });
      await deleteUserTrustedDevices(tx, userId);
      await deleteUserSessions(tx, userId);
    },
  );
}

/**
 * Borra al usuario. En una transacción, primero borra sus sesiones, sus
 * dispositivos de confianza y sus códigos de respaldo, y deja sin usuario sus tickets asignados, los que
 * reportó y sus entradas de actividad (todas las relaciones son `NoAction`),
 * y así los conserva. En los que reportó y en sus entradas guarda antes su
 * nombre, que se muestra como "<Nombre> (eliminado)". La cuenta propia no se
 * puede eliminar.
 */
export async function deleteUser(id: string): Promise<UserActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.eliminar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedId = userIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, formError: USER_GONE };
  const userId = parsedId.data;
  if (userId === session.userId) {
    return { ok: false, formError: "No puedes eliminar tu propia cuenta." };
  }
  const rejected = await checkTargetUser("deleteUser", mine, userId);
  if (rejected) return rejected;

  try {
    await db.$transaction(async (tx) => {
      const user = await tx.users.findUnique({
        where: { id_user: userId },
        select: { first_name: true, last_name: true },
      });
      // Sin fila, `delete` responde `P2025` ("Este usuario ya no existe.").
      const name = user ? `${user.first_name} ${user.last_name}` : "";
      await deleteUserSessions(tx, userId);
      await deleteUserTrustedDevices(tx, userId);
      await tx.user_backup_code.deleteMany({ where: { id_user: userId } });
      await tx.tickets.updateMany({
        where: { assignee_id: userId },
        data: { assignee_id: null },
      });
      await tx.tickets.updateMany({
        where: { id_user_requester: userId },
        data: { requester_name: name, id_user_requester: null },
      });
      await tx.ticket_activity.updateMany({
        where: { id_user: userId },
        data: { author_name: name, id_user: null },
      });
      await tx.users.delete({ where: { id_user: userId } });
    });
  } catch (error) {
    return handleWriteError("deleteUser", error);
  }
  // Sin revalidatePath: haría que Next volviera a pedir la página actual, que
  // ya no encuentra al usuario y sustituye el aviso por "Usuario no encontrado".
  // /users y /roles leen la base en cada petición, así que al volver ya no aparece.
  return { ok: true };
}

/**
 * Cierra una sesión del usuario: la borra si es suya. La sesión que se está
 * usando no se puede cerrar. Una sesión que ya no existe no es un error:
 * devuelve la lista actual.
 */
export async function revokeUserSession(
  userId: string,
  sessionId: string,
): Promise<UserSessionsResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedUser = userIdSchema.safeParse(userId);
  const parsedSession = userIdSchema.safeParse(sessionId);
  if (!parsedUser.success) return { ok: false, formError: USER_GONE };
  if (!parsedSession.success) return { ok: false, formError: SAVE_ERROR };
  if (parsedSession.data === session.sessionId) {
    return {
      ok: false,
      formError: "No puedes cerrar la sesión que estás usando.",
    };
  }
  const rejected = await checkTargetUser(
    "revokeUserSession",
    mine,
    parsedUser.data,
  );
  if (rejected) return rejected;

  try {
    await db.session.deleteMany({
      where: { id_session: parsedSession.data, id_user: parsedUser.data },
    });
    const sessions = await listUserSessions(parsedUser.data);
    revalidatePath("/users", "layout");
    return { ok: true, sessions };
  } catch (error) {
    logError("revokeUserSession", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/**
 * Cierra todas las sesiones del usuario; en la cuenta propia, todas menos la
 * que se está usando. Devuelve la lista nueva.
 */
export async function revokeUserSessions(
  userId: string,
): Promise<UserSessionsResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedUser = userIdSchema.safeParse(userId);
  if (!parsedUser.success) return { ok: false, formError: USER_GONE };
  const rejected = await checkTargetUser(
    "revokeUserSessions",
    mine,
    parsedUser.data,
  );
  if (rejected) return rejected;

  try {
    await db.session.deleteMany({
      where: {
        id_user: parsedUser.data,
        ...(parsedUser.data === session.userId && {
          NOT: { id_session: session.sessionId },
        }),
      },
    });
    const sessions = await listUserSessions(parsedUser.data);
    revalidatePath("/users", "layout");
    return { ok: true, sessions };
  } catch (error) {
    logError("revokeUserSessions", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/**
 * Revoca un dispositivo de confianza del usuario: lo borra si es suyo. En la
 * cuenta propia también el de este navegador, sin cerrar la sesión. Un
 * dispositivo que ya no existe no es un error: devuelve la lista actual.
 */
export async function revokeUserTrustedDevice(
  userId: string,
  deviceId: string,
): Promise<TrustedDevicesResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedUser = userIdSchema.safeParse(userId);
  const parsedDevice = userIdSchema.safeParse(deviceId);
  if (!parsedUser.success) return { ok: false, formError: USER_GONE };
  if (!parsedDevice.success) return { ok: false, formError: SAVE_ERROR };
  const rejected = await checkTargetUser(
    "revokeUserTrustedDevice",
    mine,
    parsedUser.data,
  );
  if (rejected) return rejected;

  try {
    await db.trusted_device.deleteMany({
      where: {
        id_trusted_device: parsedDevice.data,
        id_user: parsedUser.data,
      },
    });
    const trustedDevices = await listTrustedDevices(parsedUser.data);
    revalidatePath("/users", "layout");
    return { ok: true, trustedDevices };
  } catch (error) {
    logError("revokeUserTrustedDevice", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/**
 * Revoca todos los dispositivos de confianza del usuario (en la cuenta
 * propia, también el de este navegador, sin cerrar la sesión). Devuelve la
 * lista nueva.
 */
export async function revokeUserTrustedDevices(
  userId: string,
): Promise<TrustedDevicesResult> {
  await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const parsedUser = userIdSchema.safeParse(userId);
  if (!parsedUser.success) return { ok: false, formError: USER_GONE };
  const rejected = await checkTargetUser(
    "revokeUserTrustedDevices",
    mine,
    parsedUser.data,
  );
  if (rejected) return rejected;

  try {
    await db.trusted_device.deleteMany({
      where: { id_user: parsedUser.data },
    });
    const trustedDevices = await listTrustedDevices(parsedUser.data);
    revalidatePath("/users", "layout");
    return { ok: true, trustedDevices };
  } catch (error) {
    logError("revokeUserTrustedDevices", error);
    return { ok: false, formError: SAVE_ERROR };
  }
}

/**
 * Con una contraseña temporal para otro usuario, en una
 * transacción: guarda los campos y el hash, la marca como temporal desde
 * ahora y borra todos sus dispositivos de confianza y todas sus sesiones.
 */
async function updateWithTemporaryPassword(
  id: string,
  data: Prisma.usersUncheckedUpdateInput,
  hash: string,
) {
  return db.$transaction(async (tx) => {
    const now = new Date();
    const row = await tx.users.update({
      where: { id_user: id },
      data: {
        ...data,
        password: hash,
        password_temporary: true,
        password_changed_at: now,
      },
      select: USER_SELECT,
    });
    await deleteUserTrustedDevices(tx, id);
    await deleteUserSessions(tx, id);
    return row;
  });
}

/**
 * Actualiza los campos. Con `temporaryPassword` (solo de otro usuario: la
 * propia se cambia en /account), cambia la contraseña, la marca como
 * temporal, anula su confianza y cierra sus sesiones. La cuenta propia no
 * puede cambiar su rol.
 */
export async function updateUser(
  input: UserUpdateValues,
): Promise<UserActionResult> {
  const session = await requireActionSession();
  if (!(await hasPermission("usuarios.editar"))) {
    return { ok: false, formError: FORBIDDEN_ERROR };
  }
  const mine = await getSessionPermissions();
  const schema = getUpdateUserSchema(await getMinPasswordLength());
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalid(getIssueCodes(parsed.error));
  const { id, temporaryPassword, ...values } = parsed.data;

  try {
    const stored = await db.users.findUnique({
      where: { id_user: id },
      select: { id_rol: true },
    });
    if (!stored) return { ok: false, formError: USER_GONE };
    // También si solo cambia la contraseña temporal.
    if (!includesAll(mine, await getRolePermissions(stored.id_rol))) {
      return { ok: false, formError: ESCALATION_USER_ERROR };
    }
    if (id === session.userId && values.roleId !== (stored.id_rol ?? "")) {
      return {
        ok: false,
        formError: "No puedes cambiar el rol de tu propia cuenta.",
      };
    }
    if (!(await roleExists(values.roleId))) {
      return invalid({ roleId: "invalid" });
    }
    if (!includesAll(mine, await getRolePermissions(values.roleId))) {
      return { ok: false, formError: ESCALATION_ROLE_ASSIGN_ERROR };
    }
    // La contraseña propia solo se cambia en /account, con la actual.
    if (id === session.userId && temporaryPassword !== undefined) {
      return { ok: false, formError: OWN_PASSWORD_ERROR };
    }

    const data = {
      first_name: values.firstName,
      last_name: values.lastName,
      user_name: values.username,
      email: values.email,
      id_rol: values.roleId,
    };
    const select = USER_SELECT;
    const row =
      temporaryPassword === undefined
        ? await db.users.update({ where: { id_user: id }, data, select })
        : await updateWithTemporaryPassword(
            id,
            data,
            await hashPassword(temporaryPassword),
          );
    revalidateUsers();
    return { ok: true, user: toUser(row) };
  } catch (error) {
    return handleWriteError("updateUser", error, values, id);
  }
}
