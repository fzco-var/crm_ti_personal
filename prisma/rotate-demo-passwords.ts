// Script de un solo uso: en la base de `DIRECT_URL`, da una
// contraseña temporal aleatoria a cada usuario que aún use la contraseña de
// ejemplo, cierra sus sesiones y borra sus dispositivos de confianza.
//
//   npx tsx prisma/rotate-demo-passwords.ts           # solo lista
//   npx tsx prisma/rotate-demo-passwords.ts --apply   # cambia las contraseñas
//
// Las contraseñas temporales solo se escriben en el terminal: ni archivos ni
// registros. No toca la 2FA, el rol, `active` ni `failed_login_count`.
import "dotenv/config";

import { randomBytes } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";

import { DEMO_PASSWORD } from "@/features/auth/constants";
import { hashPassword, verifyPassword } from "@/lib/password";

// 16 caracteres en base64url: por encima del máximo de 15 que admite la
// política de largo mínimo.
const TEMPORARY_PASSWORD_BYTES = 12;

/** Código de Prisma o nombre del error: sin valores ni URL. */
function getErrorDetail(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return `Prisma ${error.code}`;
  }
  return error instanceof Error ? error.name : typeof error;
}

/** Solo el host: sin usuario, contraseña ni nombre de la base. */
function getHost(connectionString: string): string {
  return new URL(connectionString).hostname;
}

async function main() {
  const connectionString = process.env["DIRECT_URL"];
  if (!connectionString) {
    console.error("[rotate] Falta DIRECT_URL.");
    process.exitCode = 1;
    return;
  }

  const apply = process.argv.includes("--apply");
  console.log(`Base: ${getHost(connectionString)}`);

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    const users = await db.users.findMany({
      select: { id_user: true, email: true, password: true },
      orderBy: { email: "asc" },
    });

    // De uno en uno: cada comparación con scrypt usa ~128 MB.
    const demoUsers: typeof users = [];
    for (const user of users) {
      if (await verifyPassword(DEMO_PASSWORD, user.password)) {
        demoUsers.push(user);
      }
    }

    if (demoUsers.length === 0) {
      console.log("Ningún usuario usa la contraseña de ejemplo.");
      return;
    }

    console.log(
      demoUsers.length === 1
        ? "1 usuario usa la contraseña de ejemplo:"
        : `${demoUsers.length} usuarios usan la contraseña de ejemplo:`,
    );
    for (const user of demoUsers) console.log(`  ${user.email}`);

    if (!apply) {
      console.log("Ejecuta con --apply para cambiarlas.");
      return;
    }

    console.log("");
    for (const user of demoUsers) {
      const temporaryPassword = randomBytes(TEMPORARY_PASSWORD_BYTES).toString(
        "base64url",
      );
      const hash = await hashPassword(temporaryPassword);
      const now = new Date();

      const changed = await db.$transaction(async (tx) => {
        // Condicionado al hash leído: si la contraseña cambió entretanto, no
        // se toca.
        const { count } = await tx.users.updateMany({
          where: { id_user: user.id_user, password: user.password },
          data: {
            password: hash,
            password_temporary: true,
            password_changed_at: now,
          },
        });
        if (count === 0) return false;
        await tx.session.deleteMany({ where: { id_user: user.id_user } });
        await tx.trusted_device.deleteMany({
          where: { id_user: user.id_user },
        });
        return true;
      });

      console.log(
        changed
          ? `${user.email}  ${temporaryPassword}`
          : `${user.email}  sin cambios: su contraseña cambió mientras tanto.`,
      );
    }

    console.log(
      "\nGuarda estas contraseñas en un lugar seguro: no se vuelven a mostrar.",
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`[rotate] falló: ${getErrorDetail(error)}`);
  process.exitCode = 1;
});
