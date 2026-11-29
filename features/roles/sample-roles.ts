import "server-only";

import { roles } from "@/data/roles";
import type { Role } from "@/features/roles/types/role";

const DAY_MS = 24 * 60 * 60 * 1000;

// TEMPORAL (SPEC 13, pasos 3 a 5): convierte data/roles.ts a `Role` hasta que
// las páginas lean `listRoles()`. Se borra en el paso 6. Usa la hora actual,
// así que solo se llama después de `await connection()`.
export function getSampleRoles(): Role[] {
  const now = Date.now();
  return roles.map(({ createdDaysAgo, updatedDaysAgo, ...role }) => ({
    ...role,
    createdAt: new Date(now - createdDaysAgo * DAY_MS).toISOString(),
    updatedAt: new Date(now - updatedDaysAgo * DAY_MS).toISOString(),
  }));
}
