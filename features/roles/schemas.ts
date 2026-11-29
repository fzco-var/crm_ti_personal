import { z } from "zod";
import {
  PERMISSION_TOTAL,
  ROLE_DESCRIPTION_MAX_LENGTH,
  ROLE_KEY_MAX_LENGTH,
} from "@/features/roles/constants";
import type {
  PermissionKey,
  PermissionModule,
} from "@/features/roles/types/role";
import {
  ALL_PERMISSIONS,
  ROLE_NAME_MAX_LENGTH,
  type RoleNameError,
  toPermissionKey,
} from "@/features/roles/utils";

// Esquemas compartidos por el cliente y el servidor. El mensaje de cada
// comprobación es un código de error, que los formularios traducen a texto.
// El nombre y la clave repetidos se comprueban aparte, contra la lista.

// Como las que genera `generateRoleKey`: "soporte_externo".
const ROLE_KEY_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

const nameSchema = z
  .string()
  .trim()
  .min(1, "empty")
  .max(ROLE_NAME_MAX_LENGTH, "tooLong");

const descriptionSchema = z
  .string()
  .trim()
  .max(ROLE_DESCRIPTION_MAX_LENGTH, "tooLong");

/** Claves de la matriz, sin repetidos y con el "Ver" de cada módulo usado. */
const permissionsSchema = z
  .array(z.enum(ALL_PERMISSIONS, "invalid"))
  .max(PERMISSION_TOTAL, "invalid")
  .superRefine((permissions, ctx) => {
    const set = new Set<PermissionKey>(permissions);
    if (set.size !== permissions.length) {
      ctx.addIssue({ code: "custom", message: "invalid", input: permissions });
      return;
    }
    const missingView = permissions.some((key) => {
      const moduleId = key.split(".")[0] as PermissionModule;
      return !set.has(toPermissionKey(moduleId, "ver"));
    });
    if (missingView) {
      ctx.addIssue({ code: "custom", message: "invalid", input: permissions });
    }
  });

const keySchema = z
  .string()
  .min(1, "empty")
  .max(ROLE_KEY_MAX_LENGTH, "invalid")
  .regex(ROLE_KEY_PATTERN, "invalid");

/** ISO 8601 en UTC, como los que da `toISOString`, que no está en el futuro. */
const createdAtSchema = z.iso
  .datetime("invalid")
  .refine((iso) => Date.parse(iso) <= Date.now(), "invalid");

export const roleIdSchema = z.uuid("invalid");

export const roleFieldsSchema = z.strictObject({
  name: nameSchema,
  description: descriptionSchema,
  permissions: permissionsSchema,
});

export const createRoleSchema = roleFieldsSchema;

export const updateRoleSchema = z.strictObject({
  id: roleIdSchema,
  ...roleFieldsSchema.shape,
});

export const restoreRoleSchema = z.strictObject({
  id: roleIdSchema,
  key: keySchema,
  ...roleFieldsSchema.shape,
  createdAt: createdAtSchema,
});

export type RoleDescriptionError = "tooLong";
export type RolePermissionsError = "invalid";

export interface RoleFieldErrors {
  name?: Exclude<RoleNameError, "taken">;
  description?: RoleDescriptionError;
  permissions?: RolePermissionsError;
}

/** Los códigos del primer error del nombre, la descripción y los permisos. */
export function getRoleFieldErrors(
  result: z.ZodSafeParseResult<unknown>,
): RoleFieldErrors {
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !(field in errors)) {
      errors[field] = issue.message;
    }
  }
  return {
    name: errors.name as RoleFieldErrors["name"],
    description: errors.description as RoleDescriptionError | undefined,
    permissions: errors.permissions as RolePermissionsError | undefined,
  };
}
