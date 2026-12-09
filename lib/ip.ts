import { isIP } from "node:net";

// Prefijo de una IP. Solo importa de node:net, como lib/password.ts y
// lib/totp.ts solo importan de node:crypto.

const IPV6_GROUPS = 8;
const PREFIX_GROUPS = 4; // 64 bits: el bloque que recibe un cliente final.

/** Los grupos de un lado de "::", con una IPv4 final ("a.b.c.d") como dos. */
function parseGroups(text: string): number[] {
  if (!text) return [];
  return text.split(":").flatMap((group) => {
    if (!group.includes(".")) return [parseInt(group, 16)];
    const [a, b, c, d] = group.split(".").map(Number);
    return [a * 256 + b, c * 256 + d];
  });
}

/** Los 8 grupos de una IPv6 válida, con "::" expandido y sin la zona ("%eth0"). */
function expandIpv6(ip: string): number[] {
  const [head, tail] = ip.split("%")[0].split("::");
  const start = parseGroups(head);
  if (tail === undefined) return start;
  const end = parseGroups(tail);
  const missing = IPV6_GROUPS - start.length - end.length;
  return [...start, ...Array<number>(missing).fill(0), ...end];
}

/**
 * La parte de la IP que identifica una conexión, para el límite por IP y el
 * par: IPv4 tal cual; IPv6 con sus 4 primeros grupos, en minúsculas y sin
 * ceros a la izquierda, más "::/64"; "::ffff:a.b.c.d" como "a.b.c.d"; una
 * cadena que no es IP, tal cual. null con null.
 */
export function getIpPrefix(ip: string | null): string | null {
  if (ip === null || isIP(ip) !== 6) return ip;
  const groups = expandIpv6(ip);

  // Una IPv4 escrita como IPv6, también en hexadecimal ("::ffff:cb00:7107").
  const isMappedIpv4 =
    groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (isMappedIpv4) {
    return groups
      .slice(6)
      .flatMap((group) => [group >> 8, group & 0xff])
      .join(".");
  }

  const prefix = groups
    .slice(0, PREFIX_GROUPS)
    .map((group) => group.toString(16))
    .join(":");
  return `${prefix}::/64`;
}
