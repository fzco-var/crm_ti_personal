import { users } from "@/data/users";
import type { SampleUser, User } from "@/features/users/types/user";

// Temporal hasta el paso 7 del SPEC 12, que lee los usuarios de la base.
// Con cacheComponents, el prerender no puede leer la fecha actual, así que los
// desfases se cuentan desde una fecha fija.
const REFERENCE_MS = Date.parse("2026-11-28T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgoToIso(days: number) {
  return new Date(REFERENCE_MS - days * DAY_MS).toISOString();
}

function toUser(sample: SampleUser): User {
  return {
    id: sample.id,
    firstName: sample.firstName,
    lastName: sample.lastName,
    username: sample.username.toLowerCase(),
    email: sample.email.toLowerCase(),
    roleId: sample.roleId,
    active: sample.active,
    passwordTemporary: sample.passwordTemporary,
    passwordChangedAt: daysAgoToIso(sample.passwordChangedDaysAgo),
    twoFactorActive: sample.twoFactorActive,
    createdAt: daysAgoToIso(sample.createdDaysAgo),
    lastAccessAt:
      sample.lastAccessDaysAgo === null
        ? null
        : daysAgoToIso(sample.lastAccessDaysAgo),
  };
}

export const sampleUsers: User[] = users.map(toUser);
