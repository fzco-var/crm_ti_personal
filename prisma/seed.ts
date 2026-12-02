// Siembra `rol`, `rol_permission`, `users`, `client`, `client_activity`,
// `project`, `project_milestone` y `project_activity` con los datos de
// ejemplo, y restablece la fila única de `settings`. Se ejecuta con
// `npx prisma db seed` y se puede repetir: hace upsert por UUID.
import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

import { clients } from "@/data/clients";
import { projects } from "@/data/projects";
import { roles } from "@/data/roles";
import { users } from "@/data/users";
import { DEMO_PASSWORD } from "@/features/auth/constants";
import type { ProjectActivityAction } from "@/features/projects/types/project";
import { DEFAULT_SETTINGS, SETTINGS_ID } from "@/features/settings/constants";
import { hashPassword } from "@/lib/password";

const DAY_MS = 24 * 60 * 60 * 1000;

// Cada transacción hace decenas de operaciones contra Neon: con su latencia,
// los 5 s que Prisma permite por defecto a veces no alcanzan.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** La fecha UTC de `now` más `days` días, a medianoche UTC (columna DATE). */
function dateInDays(now: Date, days: number): Date {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return new Date(today + days * DAY_MS);
}

/** "PRJ-021" → 21. */
function getProjectNumber(code: string): number {
  const number = Number(code.replace(/^PRJ-/, ""));
  if (!Number.isInteger(number)) throw new Error(`Código inválido: ${code}`);
  return number;
}

/** La acción de una entrada de historial de ejemplo, según su texto. */
function getSampleProjectAction(text: string): ProjectActivityAction {
  if (text.startsWith("Proyecto creado")) return "created";
  if (text.startsWith("Hito «")) return "milestone_done";
  if (text.startsWith("Fecha de término movida")) return "end_moved";
  throw new Error(`Entrada de historial sin acción: ${text}`);
}

async function main() {
  const connectionString = process.env["DIRECT_URL"];
  if (!connectionString) throw new Error("Falta DIRECT_URL.");

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  const now = new Date();

  try {
    // Restablece los 4 roles de ejemplo con sus permisos; los roles creados
    // desde la app no se tocan. Las fechas suman tantos milisegundos como la
    // posición del rol, para que el orden por created_at sea el de
    // data/roles.ts aunque compartan createdDaysAgo.
    await db.$transaction(
      roles.flatMap((role, index) => {
        const data = {
          rol: role.name,
          intern_key: role.key,
          description: role.description || null,
          system: role.system,
          created_at: new Date(
            daysAgo(now, role.createdDaysAgo).getTime() + index,
          ),
          updated_at: new Date(
            daysAgo(now, role.updatedDaysAgo).getTime() + index,
          ),
        };
        return [
          db.rol.upsert({
            where: { id_rol: role.id },
            create: { id_rol: role.id, ...data },
            update: data,
          }),
          db.rol_permission.deleteMany({ where: { id_rol: role.id } }),
          db.rol_permission.createMany({
            data: role.permissions.map((permission) => ({
              id_rol: role.id,
              permission,
            })),
          }),
        ];
      }),
      TRANSACTION_OPTIONS,
    );

    for (const user of users) {
      const data = {
        first_name: user.firstName,
        last_name: user.lastName,
        user_name: user.username.toLowerCase(),
        email: user.email.toLowerCase(),
        password: await hashPassword(DEMO_PASSWORD),
        id_rol: user.roleId,
        created_at: daysAgo(now, user.createdDaysAgo),
        active: user.active,
        password_temporary: user.passwordTemporary,
        password_changed_at: daysAgo(now, user.passwordChangedDaysAgo),
        two_factor_active: user.twoFactorActive,
        last_access_at:
          user.lastAccessDaysAgo === null
            ? null
            : daysAgo(now, user.lastAccessDaysAgo),
      };
      await db.users.upsert({
        where: { id_user: user.id },
        create: { id_user: user.id, ...data },
        update: data,
      });
    }

    // Restablece los 8 clientes de ejemplo y su historial, aunque se hayan
    // editado, archivado o eliminado desde la app; los creados desde la app
    // no se tocan. created_at suma la posición en milisegundos, como en los
    // roles, para que el orden por created_at sea el de data/clients.ts.
    await db.$transaction(
      clients.flatMap((client, index) => {
        const data = {
          first_name: client.firstName,
          last_name: client.lastName,
          company: client.company,
          number: client.phone.replace(/\D/g, ""),
          prefix_number: client.phonePrefix,
          email: client.email,
          address: client.street,
          office: client.unit || null,
          city: client.city,
          region: client.region,
          contact_role: client.role,
          notes: client.notes || null,
          created_at: new Date(new Date(client.createdAt).getTime() + index),
          archived_at: null,
        };
        return [
          db.client.upsert({
            where: { id_client: client.id },
            create: { id_client: client.id, ...data },
            update: data,
          }),
          db.client_activity.deleteMany({ where: { id_client: client.id } }),
          db.client_activity.createMany({
            data: client.activity.map((entry) => ({
              id_client: client.id,
              action: entry.action,
              text: entry.text,
              created_at: new Date(entry.createdAt),
            })),
          }),
        ];
      }),
      TRANSACTION_OPTIONS,
    );

    // Restablece los 8 proyectos de ejemplo con sus hitos y su historial,
    // aunque se hayan editado, archivado o eliminado desde la app; los creados
    // desde la app no se tocan. Los desfases se convierten en fechas respecto
    // al día UTC de hoy, y created_at suma la posición en milisegundos.
    await db.$transaction(
      projects.flatMap((project, index) => {
        const data = {
          number_project: getProjectNumber(project.code),
          name_project: project.name,
          id_client: project.clientId,
          description: project.description || null,
          state: project.status,
          priority: project.priority,
          initial_date: dateInDays(now, project.startInDays),
          deadline: dateInDays(now, project.endInDays),
          created_at: new Date(
            daysAgo(now, project.createdDaysAgo).getTime() + index,
          ),
          archived_at: null,
        };
        return [
          db.project.upsert({
            where: { id_project: project.id },
            create: { id_project: project.id, ...data },
            update: data,
          }),
          db.project_milestone.deleteMany({
            where: { id_project: project.id },
          }),
          db.project_milestone.createMany({
            data: project.milestones.map((milestone, position) => ({
              id_project: project.id,
              name: milestone.name,
              due_date: dateInDays(now, milestone.dueInDays),
              done: milestone.done,
              position,
            })),
          }),
          db.project_activity.deleteMany({
            where: { id_project: project.id },
          }),
          db.project_activity.createMany({
            data: project.history.map((entry) => ({
              id_project: project.id,
              action: getSampleProjectAction(entry.text),
              text: entry.text,
              created_at: daysAgo(now, entry.daysAgo),
            })),
          }),
        ];
      }),
      TRANSACTION_OPTIONS,
    );

    // El siguiente alta sigue al mayor número guardado (PRJ-026 tras el seed).
    await db.$executeRaw`SELECT setval(pg_get_serial_sequence('project', 'number_project'), (SELECT MAX(number_project) FROM project))`;

    // Restablece los ajustes por defecto: borra lo guardado desde la app.
    const settings = {
      time_zone: DEFAULT_SETTINGS.regional.timeZone,
      date_format: DEFAULT_SETTINGS.regional.dateFormat,
      require_two_factor: DEFAULT_SETTINGS.security.requireTwoFactor,
      min_password_length: Number(DEFAULT_SETTINGS.security.minPasswordLength),
      idle_timeout_minutes: DEFAULT_SETTINGS.security.idleTimeoutMinutes,
      updated_at: now,
    };
    await db.settings.upsert({
      where: { id_settings: SETTINGS_ID },
      create: { id_settings: SETTINGS_ID, ...settings },
      update: settings,
    });

    const permissionCount = roles.reduce(
      (total, role) => total + role.permissions.length,
      0,
    );
    const activityCount = clients.reduce(
      (total, client) => total + client.activity.length,
      0,
    );
    const milestoneCount = projects.reduce(
      (total, project) => total + project.milestones.length,
      0,
    );
    const projectActivityCount = projects.reduce(
      (total, project) => total + project.history.length,
      0,
    );
    console.log(
      `Seed: ${roles.length} roles, ${permissionCount} permisos, ${users.length} usuarios, ${clients.length} clientes con ${activityCount} entradas de historial, ${projects.length} proyectos con ${milestoneCount} hitos y ${projectActivityCount} entradas de historial, y ajustes por defecto.`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
