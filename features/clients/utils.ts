import { PHONE_PREFIXES } from "@/features/clients/constants";
import type { Client, ClientFormValues } from "@/features/clients/types/client";
import { normalizeText } from "@/lib/text";

export type Company = Pick<Client, "street" | "unit" | "city" | "region"> & {
  name: string;
  contactCount: number;
};

/** Iniciales de las dos primeras palabras de más de dos letras. */
export function getCompanyInitials(name: string) {
  return name
    .split(/\s+/)
    .filter((word) => word.length > 2)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join("")
    .toUpperCase();
}

export function getPhoneDigits(phone: string) {
  return phone.replace(/\D/g, "");
}

export function getPhonePrefix(value: string) {
  return (
    PHONE_PREFIXES.find((prefix) => prefix.value === value) ?? PHONE_PREFIXES[0]
  );
}

export function isValidPhone(prefix: string, phone: string) {
  return getPhoneDigits(phone).length === getPhonePrefix(prefix).digits;
}

export function formatPhone(prefix: string, phone: string) {
  const digits = getPhoneDigits(phone);
  if (prefix !== "+56" || digits.length !== 9) return `${prefix} ${digits}`;

  // Móviles (9) y Santiago (2): 1 + 4 + 4; otros fijos: 2 + 3 + 4.
  return /^[92]/.test(digits)
    ? `${prefix} ${digits.slice(0, 1)} ${digits.slice(1, 5)} ${digits.slice(5)}`
    : `${prefix} ${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5)}`;
}

export function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** Campos obligatorios vacíos o con un formato no válido. */
export function getInvalidFields(values: ClientFormValues) {
  const isValid = {
    firstName: Boolean(values.firstName.trim()),
    lastName: Boolean(values.lastName.trim()),
    company: Boolean(values.company.trim()),
    phone: isValidPhone(values.phonePrefix, values.phone),
    email: isValidEmail(values.email),
    street: Boolean(values.street.trim()),
    city: Boolean(values.city.trim()),
    region: Boolean(values.region),
    role: Boolean(values.role),
  };
  return (Object.keys(isValid) as (keyof typeof isValid)[]).filter(
    (field) => !isValid[field],
  );
}

export function getPhoneLengthError(prefix: string, phone: string) {
  const { label, digits } = getPhonePrefix(prefix);
  return `Para ${label} el número debe tener ${digits} dígitos (tiene ${getPhoneDigits(phone).length}).`;
}

/**
 * `excludeId` evita que el correo del propio cliente cuente como duplicado.
 * Incluye los archivados: un correo repetido con uno de ellos también avisa.
 */
export function findClientByEmail(
  list: Client[],
  email: string,
  excludeId?: string,
) {
  const query = normalizeText(email);
  return list.find(
    (client) =>
      client.id !== excludeId && normalizeText(client.email) === query,
  );
}

export function findClientById(list: Client[], id: string) {
  return list.find((client) => client.id === id);
}

function getActiveClients(list: Client[]) {
  return list.filter(({ archivedAt }) => archivedAt === null);
}

/**
 * Empresas según los contactos activos; la dirección es la del primer
 * contacto.
 */
export function getCompanies(list: Client[]) {
  const companies = new Map<string, Company>();
  for (const { company: name, street, unit, city, region } of getActiveClients(
    list,
  )) {
    const company = companies.get(name);
    if (company) company.contactCount += 1;
    else {
      companies.set(name, {
        name,
        contactCount: 1,
        street,
        unit,
        city,
        region,
      });
    }
  }
  return [...companies.values()];
}

export function findCompany(list: Client[], name: string) {
  const query = normalizeText(name);
  return getCompanies(list).find(
    (company) => normalizeText(company.name) === query,
  );
}

/** Hasta 5 empresas que contienen el texto; ninguna si ya coincide con una. */
export function suggestCompanies(list: Client[], name: string) {
  const query = normalizeText(name);
  if (!query || findCompany(list, name)) return [];
  return getCompanies(list)
    .filter((company) => normalizeText(company.name).includes(query))
    .slice(0, 5);
}

export function formatContactCount(count: number) {
  return count === 1 ? "1 contacto" : `${count} contactos`;
}

/** Los contactos activos de la misma empresa, sin el propio. */
export function getOtherContacts(
  list: Client[],
  { id, company }: Pick<Client, "id" | "company">,
) {
  const query = normalizeText(company);
  return getActiveClients(list).filter(
    (other) => other.id !== id && normalizeText(other.company) === query,
  );
}

export type ClientChangeGroup =
  | "nombre"
  | "apellido"
  | "empresa"
  | "teléfono"
  | "correo"
  | "dirección"
  | "rol"
  | "notas";

/** Campos de cada grupo, en el orden del aviso de cambios sin guardar. */
const CHANGE_GROUPS: [ClientChangeGroup, (keyof ClientFormValues)[]][] = [
  ["nombre", ["firstName"]],
  ["apellido", ["lastName"]],
  ["empresa", ["company"]],
  ["teléfono", ["phonePrefix", "phone"]],
  ["correo", ["email"]],
  ["dirección", ["street", "unit", "city", "region"]],
  ["rol", ["role"]],
  ["notas", ["notes"]],
];

/** Grupos con cambios; el teléfono y la dirección cuentan como uno. */
export function getChangedGroups(
  values: ClientFormValues,
  original: ClientFormValues,
) {
  return CHANGE_GROUPS.filter(([, fields]) =>
    fields.some((field) => values[field] !== original[field]),
  ).map(([group]) => group);
}

const SHORT_MONTHS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

/**
 * "mar 2025", en UTC. Con lista propia: `es-CL` abrevia septiembre como
 * "sept" según la versión de ICU.
 */
export function formatSince(iso: string) {
  const date = new Date(iso);
  return `${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
