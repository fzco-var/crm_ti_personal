import type { Role } from "@/features/roles/types/role";
import { findRoleById } from "@/features/roles/utils";
import { TEMPORARY_PASSWORD_MAX_AGE_HOURS } from "@/features/users/constants";
import {
  getIssueCodes,
  getPasswordSchema,
  userFieldsSchema,
} from "@/features/users/schemas";
import type { User, UserFormValues } from "@/features/users/types/user";
import { addDays, formatDate, getDaysUntil } from "@/features/tickets/utils";
import { normalizeText } from "@/lib/text";

export function getFullName({
  firstName,
  lastName,
}: Pick<User, "firstName" | "lastName">) {
  return `${firstName} ${lastName}`;
}

// Roles

export function getUserRole(roles: Role[], { roleId }: Pick<User, "roleId">) {
  return findRoleById(roles, roleId);
}

export function countUsersByRole(list: User[], roleId: string) {
  return list.filter((user) => user.roleId === roleId).length;
}

// Listado

function pluralize(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** "6 usuarios · 1 con contraseña temporal · 1 desactivado"; omite los 0. */
export function getUsersSummaryText(list: User[]) {
  if (list.length === 0) return "Todavía no hay usuarios.";
  const temporary = list.filter((user) => user.passwordTemporary).length;
  const inactive = list.filter((user) => !user.active).length;
  return [
    pluralize(list.length, "usuario", "usuarios"),
    temporary > 0 && `${temporary} con contraseña temporal`,
    inactive > 0 && pluralize(inactive, "desactivado", "desactivados"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Nombre completo, usuario y email, sin mayúsculas ni tildes. */
export function matchesUserSearch(user: User, query: string) {
  const text = normalizeText(query);
  if (!text) return true;
  return normalizeText(
    [getFullName(user), user.username, user.email].join(" "),
  ).includes(text);
}

// Fechas

/** La fecha local del navegador de un ISO 8601, como "2026-11-26". */
export function toLocalDateKey(iso: string) {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Días entre la fecha local de `iso` y `today` (de `useToday`). */
export function daysSince(today: string, iso: string) {
  return getDaysUntil(today, toLocalDateKey(iso));
}

const BACKUP_CODE_TOTAL = 10; // BACKUP_CODE_COUNT de features/auth/constants.ts

/** "Quedan N de 10…", "Queda 1 de 10…" o "No quedan códigos de respaldo.". */
export function getBackupCodesText(remaining: number) {
  if (remaining === 0) return "No quedan códigos de respaldo.";
  if (remaining === 1) {
    return `Queda 1 de ${BACKUP_CODE_TOTAL} códigos de respaldo.`;
  }
  return `Quedan ${remaining} de ${BACKUP_CODE_TOTAL} códigos de respaldo.`;
}

/** "hoy", "hace 12 días", "hace 3 semanas", "hace 2 meses" o "hace 1 año". */
export function formatPasswordAge(days: number) {
  if (days <= 0) return "hoy";
  if (days <= 13) return `hace ${pluralize(days, "día", "días")}`;
  if (days <= 29) {
    return `hace ${pluralize(Math.floor(days / 7), "semana", "semanas")}`;
  }
  if (days <= 364) {
    return `hace ${pluralize(Math.floor(days / 30), "mes", "meses")}`;
  }
  return `hace ${pluralize(Math.floor(days / 365), "año", "años")}`;
}

/** "hoy" con 0 días; si no, "27 nov 2026". */
export function formatDaysAgo(today: string, daysAgo: number) {
  return daysAgo === 0 ? "hoy" : formatDate(addDays(today, -daysAgo));
}

/** "hoy", "27 nov 2026" o "nunca". */
export function formatLastAccess(today: string, daysAgo: number | null) {
  return daysAgo === null ? "nunca" : formatDaysAgo(today, daysAgo);
}

// Sesiones

// En este orden: Edge y Opera también dicen "Chrome", y Chrome dice "Safari".
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOpera\b/, "Opera"],
  [/\bChrome\/|\bCriOS\//, "Chrome"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bSafari\//, "Safari"],
];

// iOS dice "like Mac OS X" y Android dice "Linux": macOS solo con
// "Macintosh", y Android antes que Linux.
const SYSTEMS: [RegExp, string][] = [
  [/\bWindows\b/, "Windows"],
  [/\bMacintosh\b/, "macOS"],
  [/\biPhone\b|\biPad\b|\biPod\b/, "iOS"],
  [/\bAndroid\b/, "Android"],
  [/\bLinux\b/, "Linux"],
];

/**
 * Etiqueta orientativa del user agent: "Chrome en Windows", solo el navegador
 * o solo el sistema si falta el otro, o "Dispositivo desconocido".
 */
export function getDeviceLabel(userAgent: string | null) {
  if (!userAgent) return "Dispositivo desconocido";
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  if (browser && system) return `${browser} en ${system}`;
  return browser ?? system ?? "Dispositivo desconocido";
}

/** "Activa ahora" con menos de un minuto; si no, "Activa hace N min". */
export function formatSessionActivity(lastSeenAt: string, now: number) {
  const minutes = Math.floor((now - Date.parse(lastSeenAt)) / 60_000);
  return minutes < 1 ? "Activa ahora" : `Activa hace ${minutes} min`;
}

// Dispositivos de confianza

/**
 * "Sin usar todavía", "Usado hace un momento" (menos de un minuto), "Usado
 * hace N min", "Usado hace N h" o "Usado hace N días" ("1 día").
 */
export function formatTrustedDeviceUse(lastUsedAt: string | null, now: number) {
  if (!lastUsedAt) return "Sin usar todavía";
  const minutes = Math.floor((now - Date.parse(lastUsedAt)) / 60_000);
  if (minutes < 1) return "Usado hace un momento";
  if (minutes < 60) return `Usado hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Usado hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return `Usado hace ${days} ${days === 1 ? "día" : "días"}`;
}

/** "Desde el 03 dic 2026 · vence el 02 ene 2027". */
export function formatTrustedDevicePeriod(
  createdAt: string,
  expiresAt: string,
) {
  return `Desde el ${formatDate(createdAt)} · vence el ${formatDate(expiresAt)}`;
}

/** "Revocamos 1 dispositivo." o "Revocamos N dispositivos." */
export function getRevokedDevicesText(count: number) {
  return count === 1
    ? "Revocamos 1 dispositivo."
    : `Revocamos ${count} dispositivos.`;
}

// Validación

export type UserField = "firstName" | "lastName" | "username" | "email";
// "taken" solo lo da el servidor.
export type UserFieldError = "empty" | "invalid" | "tooLong" | "taken";
export type PasswordError = "empty" | "tooShort" | "tooLong";

const USER_FIELDS: UserField[] = ["firstName", "lastName", "username", "email"];

/** Errores de los datos y la cuenta según el esquema; el rol y la contraseña van aparte. */
export function getUserFieldErrors(
  values: UserFormValues,
): Partial<Record<UserField, UserFieldError>> {
  const result = userFieldsSchema.safeParse(values);
  if (result.success) return {};
  const codes = getIssueCodes(result.error);
  const errors: Partial<Record<UserField, UserFieldError>> = {};
  for (const field of USER_FIELDS) {
    if (codes[field]) errors[field] = codes[field] as UserFieldError;
  }
  return errors;
}

/** El error de una contraseña nueva según el esquema, o `undefined` si es válida. */
export function getPasswordError(
  password: string,
  minLength: number,
): PasswordError | undefined {
  const result = getPasswordSchema(minLength).safeParse(password);
  return result.success
    ? undefined
    : (result.error.issues[0].message as PasswordError);
}

// Usuario sugerido

function slugify(text: string) {
  return normalizeText(text).replace(/[^a-z0-9]/g, "");
}

/** Inicial del nombre más la primera palabra del apellido: "Pedro Núñez Soto" → "pnunez". */
export function suggestUsername(firstName: string, lastName: string) {
  const initial = slugify(firstName).charAt(0);
  const surname = slugify(lastName.trim().split(/\s+/)[0] ?? "");
  return initial + surname;
}

// Contraseñas

const HOUR_MS = 3_600_000;

/**
 * true si la contraseña es temporal y se puso hace
 * TEMPORARY_PASSWORD_MAX_AGE_HOURS o más.
 */
export function isTemporaryPasswordExpired(
  passwordTemporary: boolean,
  passwordChangedAt: string | Date,
  now: Date,
): boolean {
  if (!passwordTemporary) return false;
  const age = now.getTime() - new Date(passwordChangedAt).getTime();
  return age >= TEMPORARY_PASSWORD_MAX_AGE_HOURS * HOUR_MS;
}

const PASSWORD_CLASSES = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/];

/** De 0 (vacía) a 4 (fuerte), con las reglas de la plantilla. */
export function getPasswordStrength(password: string) {
  if (!password) return 0;
  const classes = PASSWORD_CLASSES.filter((pattern) =>
    pattern.test(password),
  ).length;
  let strength = 0;
  if (password.length >= 8) strength++;
  if (password.length >= 12) strength++;
  if (classes >= 3) strength++;
  if (password.length >= 14 && classes === 4) strength++;
  return strength;
}

// Alfabeto de la plantilla, sin caracteres confundibles (I, l, O, 0, 1).
const LOWERCASE = "abcdefghijkmnopqrstuvwxyz";
const UPPERCASE = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%&*?";
const ALPHABET = UPPERCASE + LOWERCASE + DIGITS + SYMBOLS;
const GENERATED_LENGTH = 16;

function randomIndexes(count: number, max: number) {
  const values = crypto.getRandomValues(new Uint32Array(count));
  return Array.from(values, (value) => value % max);
}

/**
 * 16 caracteres con al menos una minúscula, una mayúscula, un dígito y un
 * símbolo; siempre "Fuerte". Solo se llama desde un manejador, nunca al renderizar.
 */
export function generatePassword() {
  const required = [LOWERCASE, UPPERCASE, DIGITS, SYMBOLS].map(
    (set) => set[randomIndexes(1, set.length)[0]],
  );
  const rest = randomIndexes(
    GENERATED_LENGTH - required.length,
    ALPHABET.length,
  ).map((index) => ALPHABET[index]);
  const chars = [...required, ...rest];
  // Fisher-Yates, para que las clases obligatorias no queden al principio.
  const swaps = crypto.getRandomValues(new Uint32Array(chars.length));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = swaps[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
