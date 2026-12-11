// Siembra `rol`, `rol_permission`, `users`, `client`, `client_activity`,
// `project`, `project_milestone`, `project_activity`, `tickets`,
// `ticket_activity`, `services`, `service_charge` y `service_activity` con los
// datos de ejemplo, y restablece la fila única de `settings`. Se ejecuta con
// `npx prisma db seed` y se puede repetir: hace upsert por UUID.
//
// Solo se ejecuta con `ALLOW_DEMO_SEED=1`, que solo se define en `.env.ensayo`:
// reescribe la contraseña de ejemplo de las cuentas de ejemplo, así que nunca
// debe llegar a la base principal.
import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

import { clients } from "@/data/clients";
import { projects } from "@/data/projects";
import { roles } from "@/data/roles";
import { services } from "@/data/services";
import { tickets } from "@/data/tickets";
import { SEED_OWNER_USER_ID, users } from "@/data/users";
import { DEMO_PASSWORD } from "@/features/auth/constants";
import type { ProjectActivityAction } from "@/features/projects/types/project";
import { DEFAULT_SETTINGS, SETTINGS_ID } from "@/features/settings/constants";
import type { TicketActivityKind } from "@/features/tickets/types/ticket";
import { formatDate } from "@/features/tickets/utils";
import { hashPassword } from "@/lib/password";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Cada transacción hace decenas de operaciones contra Neon: con su latencia,
// los 5 s que Prisma permite por defecto a veces no alcanzan.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

function hoursAgo(now: Date, hours: number): Date {
  return new Date(now.getTime() - hours * HOUR_MS);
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

/** Primer día del mes UTC de `now`, `monthsAgo` meses antes (columna DATE). */
function monthStart(now: Date, monthsAgo: number): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1),
  );
}

/** "PRJ-021" → 21. */
function getProjectNumber(code: string): number {
  const number = Number(code.replace(/^PRJ-/, ""));
  if (!Number.isInteger(number)) throw new Error(`Código inválido: ${code}`);
  return number;
}

/** "#T-1048" → 1048. */
function getTicketNumber(code: string): number {
  const number = Number(code.replace(/^#T-/, ""));
  if (!Number.isInteger(number)) throw new Error(`Código inválido: ${code}`);
  return number;
}

/** El tipo de una entrada de actividad de ejemplo, según su frase. */
function getSampleTicketKind(action: string): TicketActivityKind {
  if (action.startsWith("abrió el ticket")) return "opened";
  if (action === "agregó una nota") return "note";
  if (action.startsWith("cambió la prioridad")) return "priority_changed";
  throw new Error(`Entrada de actividad sin tipo: ${action}`);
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

    // Crea los usuarios con la 2FA "Pendiente". Al actualizarlos no toca la
    // 2FA (two_factor_active, totp_secret, totp_last_step, two_factor_reset_at
    // ni user_backup_code) ni trusted_device: volver a sembrar conserva la 2FA
    // configurada y los dispositivos de confianza.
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
        last_access_at:
          user.lastAccessDaysAgo === null
            ? null
            : daysAgo(now, user.lastAccessDaysAgo),
        failed_login_count: 0,
        locked_until: null,
      };
      await db.users.upsert({
        where: { id_user: user.id },
        create: { id_user: user.id, ...data, two_factor_active: false },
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

    // Restablece los 11 tickets de ejemplo con su actividad, aunque se hayan
    // editado o eliminado desde la app; los creados desde la app no se tocan.
    // Las horas se convierten en fechas respecto a `now`, y la fecha límite
    // respecto al día UTC de hoy. El ticket se creó con su entrada más antigua.
    await db.$transaction(
      tickets.flatMap((ticket) => {
        const oldest = ticket.activity.at(-1);
        const data = {
          number_ticket: getTicketNumber(ticket.code),
          name_ticket: ticket.title,
          type_ticket: ticket.type,
          description: ticket.description || null,
          id_project: ticket.projectId,
          id_client: ticket.requesterId,
          id_user_requester: null,
          requester_name: null,
          assignee_id: null,
          priority: ticket.priority,
          state_ticket: ticket.status,
          due_date:
            ticket.dueInDays === null
              ? null
              : dateInDays(now, ticket.dueInDays),
          waiting_for: ticket.waitingFor || null,
          resolution: null,
          created_at: hoursAgo(now, oldest?.hoursAgo ?? 0),
        };
        return [
          db.ticket_activity.deleteMany({ where: { id_ticket: ticket.id } }),
          db.tickets.upsert({
            where: { id_ticket: ticket.id },
            create: { id_ticket: ticket.id, ...data },
            update: data,
          }),
          db.ticket_activity.createMany({
            data: ticket.activity.map((entry) => ({
              id_ticket: ticket.id,
              id_user: entry.isOwn ? SEED_OWNER_USER_ID : null,
              id_client: entry.isOwn ? null : ticket.requesterId,
              kind: getSampleTicketKind(entry.action),
              action: entry.action,
              text: entry.text || null,
              author_name: null,
              created_at: hoursAgo(now, entry.hoursAgo),
            })),
          }),
        ];
      }),
      TRANSACTION_OPTIONS,
    );

    // El siguiente alta sigue al mayor número guardado (#T-1052 tras el seed).
    await db.$executeRaw`SELECT setval(pg_get_serial_sequence('tickets', 'number_ticket'), (SELECT MAX(number_ticket) FROM tickets))`;

    // Restablece los 11 servicios de ejemplo con sus cobros y su historial,
    // aunque se hayan editado, renovado, pagado o eliminado desde la app; los
    // creados desde la app no se tocan. Los desfases se convierten en fechas
    // respecto al día UTC de hoy, y created_at suma la posición en
    // milisegundos. El historial es "Servicio creado" para cada uno y, si está
    // cancelado, su cancelación el día anterior al último a las 12:00 UTC.
    await db.$transaction(
      services.flatMap((service, index) => {
        const createdAt = new Date(
          daysAgo(now, service.createdDaysAgo).getTime() + index,
        );
        const endDate =
          service.endInDays === null
            ? null
            : dateInDays(now, service.endInDays);
        const data = {
          name_services: service.name,
          type_service: service.type,
          provider: service.provider,
          id_client: service.clientId,
          id_project: service.projectId,
          period: service.period,
          charge_client: service.charge,
          cost: service.cost,
          date_renovation: dateInDays(now, service.renewInDays),
          expiration_days: service.noticeDays,
          auto_renew: service.autoRenew,
          state: service.status,
          notes: service.notes || null,
          end_date: endDate,
          cancel_reason: service.cancelReason || null,
          created_at: createdAt,
        };
        const activity = [
          {
            id_services: service.id,
            action: "created",
            text: "Servicio creado",
            created_at: createdAt,
          },
        ];
        if (service.status === "Cancelado" && endDate) {
          const reason = service.cancelReason
            ? ` · motivo: ${service.cancelReason}`
            : "";
          activity.unshift({
            id_services: service.id,
            action: "cancelled",
            text: `Servicio cancelado · último día: ${formatDate(endDate.toISOString())}${reason}`,
            created_at: new Date(endDate.getTime() - DAY_MS + 12 * HOUR_MS),
          });
        }
        return [
          db.service_activity.deleteMany({
            where: { id_services: service.id },
          }),
          db.service_charge.deleteMany({ where: { id_services: service.id } }),
          db.services.upsert({
            where: { id_services: service.id },
            create: { id_services: service.id, ...data },
            update: data,
          }),
          db.service_charge.createMany({
            data: service.charges.map((charge) => {
              const period = monthStart(now, charge.monthsAgo);
              return {
                id_services: service.id,
                period,
                amount: charge.amount,
                cost: charge.cost,
                paid_at:
                  charge.paidDay === null
                    ? null
                    : new Date(
                        period.getTime() + (charge.paidDay - 1) * DAY_MS,
                      ),
              };
            }),
          }),
          db.service_activity.createMany({ data: activity }),
        ];
      }),
      TRANSACTION_OPTIONS,
    );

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
    const ticketActivityCount = tickets.reduce(
      (total, ticket) => total + ticket.activity.length,
      0,
    );
    const chargeCount = services.reduce(
      (total, service) => total + service.charges.length,
      0,
    );
    const serviceActivityCount =
      services.length +
      services.filter(({ status }) => status === "Cancelado").length;
    console.log(
      `Seed: ${roles.length} roles, ${permissionCount} permisos, ${users.length} usuarios, ${clients.length} clientes con ${activityCount} entradas de historial, ${projects.length} proyectos con ${milestoneCount} hitos y ${projectActivityCount} entradas de historial, ${tickets.length} tickets con ${ticketActivityCount} entradas de actividad, ${services.length} servicios con ${chargeCount} cobros y ${serviceActivityCount} entradas de historial, y ajustes por defecto.`,
    );
  } finally {
    await db.$disconnect();
  }
}

if (process.env["ALLOW_DEMO_SEED"] !== "1") {
  console.error(
    "[seed] Falta ALLOW_DEMO_SEED=1. El seed solo se ejecuta en bases de prueba (.env.ensayo).",
  );
  process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
