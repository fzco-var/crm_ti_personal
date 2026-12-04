import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// TOTP de RFC 6238 (HMAC-SHA1, 6 dígitos, 30 s), con el truncado dinámico de
// RFC 4226 y Base32 de RFC 4648. Solo importa de node:crypto, como
// lib/password.ts.

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SECRET_BYTES = 20;
const STEP_MS = 30_000;
const DIGITS = 6;
const ISSUER = "CRM TI"; // TOTP_ISSUER de features/auth/constants.ts

function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

// Acepta minúsculas, espacios y relleno "=". Un carácter fuera del alfabeto lanza.
function decodeBase32(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Base32 inválido");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// 20 bytes aleatorios en Base32: 32 caracteres, sin relleno.
export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(SECRET_BYTES));
}

export function getTotpStep(now: number): number {
  return Math.floor(now / STEP_MS);
}

function generateTotpFromKey(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

// Código de 6 dígitos del intervalo `step`.
export function generateTotp(secret: string, step: number): string {
  return generateTotpFromKey(decodeBase32(secret), step);
}

// El intervalo de step - 1, step o step + 1 cuyo código coincide; si no, null.
export function findTotpStep(
  secret: string,
  code: string,
  now: number,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = decodeBase32(secret);
  const received = Buffer.from(code);
  const current = getTotpStep(now);
  for (const step of [current - 1, current, current + 1]) {
    if (step < 0) continue;
    const expected = Buffer.from(generateTotpFromKey(key, step));
    if (timingSafeEqual(expected, received)) return step;
  }
  return null;
}

export function buildOtpauthUri(secret: string, email: string): string {
  const issuer = encodeURIComponent(ISSUER);
  const label = `${issuer}:${encodeURIComponent(email)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_MS / 1000}`;
}
