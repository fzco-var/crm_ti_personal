// Siembra `rol` y `users` con los datos de ejemplo. Se ejecuta con
// `npx prisma db seed` y se puede repetir: hace upsert por UUID.
import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

import { roles } from "@/data/roles";
import { users } from "@/data/users";
import { DEMO_PASSWORD } from "@/features/auth/constants";
import { hashPassword } from "@/lib/password";

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

async function main() {
  const connectionString = process.env["DIRECT_URL"];
  if (!connectionString) throw new Error("Falta DIRECT_URL.");

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  const now = new Date();

  try {
    for (const role of roles) {
      const data = {
        rol: role.name,
        intern_key: role.key,
        description: role.description,
      };
      await db.rol.upsert({
        where: { id_rol: role.id },
        create: { id_rol: role.id, ...data },
        update: data,
      });
    }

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

    console.log(`Seed: ${roles.length} roles y ${users.length} usuarios.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
