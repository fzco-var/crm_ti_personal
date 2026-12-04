import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import QRCode from "qrcode";
import { BACKUP_CODE_COUNT } from "@/features/auth/constants";

// Secreto TOTP cifrado y códigos de respaldo (SPEC 22). No importa lib/db:
// las acciones de features/auth/actions.ts leen y escriben la base.

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT_VERSION = "v1";
const BACKUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin I, O, 0 ni 1
const BACKUP_CODE_HALF = 4;

function getTotpKey(): Buffer | null {
  const value = process.env.TOTP_ENCRYPTION_KEY;
  if (!value) return null;
  const key = Buffer.from(value, "base64url");
  return key.length === KEY_BYTES ? key : null;
}

function requireTotpKey(): Buffer {
  const key = getTotpKey();
  if (!key) throw new Error("[auth] TOTP_ENCRYPTION_KEY no está definida");
  return key;
}

/** `false` si falta `TOTP_ENCRYPTION_KEY` o no decodifica a 32 bytes. */
export function isTotpKeyConfigured(): boolean {
  return getTotpKey() !== null;
}

/** AES-256-GCM: `v1.<iv>.<tag>.<cifrado>`, cada parte en base64url. */
export function encryptTotpSecret(secret: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", requireTotpKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);
  return [
    FORMAT_VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

/** Lanza si el formato no es `v1`, la clave no es la correcta o el valor se alteró. */
export function decryptTotpSecret(value: string): string {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    throw new Error("[auth] totp_secret con formato desconocido");
  }
  const [, ivText, tagText, encryptedText] = parts;
  const iv = Buffer.from(ivText, "base64url");
  const tag = Buffer.from(tagText, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error("[auth] totp_secret con formato desconocido");
  }
  const decipher = createDecipheriv("aes-256-gcm", requireTotpKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedText, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function randomBackupCodeHalf(): string {
  // 32 símbolos: los 5 bits bajos de cada byte reparten sin sesgo.
  return Array.from(
    randomBytes(BACKUP_CODE_HALF),
    (byte) => BACKUP_CODE_ALPHABET[byte & 31],
  ).join("");
}

/** 10 códigos `XXXX-XXXX` distintos. */
export function generateBackupCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < BACKUP_CODE_COUNT) {
    codes.add(`${randomBackupCodeHalf()}-${randomBackupCodeHalf()}`);
  }
  return [...codes];
}

/** Mayúsculas, sin guiones ni espacios: "abcd 2345" y "ABCD-2345" son iguales. */
export function normalizeBackupCode(code: string): string {
  return code.toUpperCase().replace(/[-\s]/g, "");
}

/** HMAC-SHA256 con `TOTP_ENCRYPTION_KEY` del código normalizado, en hexadecimal. */
export function hashBackupCode(code: string): string {
  return createHmac("sha256", requireTotpKey())
    .update(normalizeBackupCode(code))
    .digest("hex");
}

/** PNG en data URL, con los colores por defecto (módulos negros sobre blanco). */
export function getTotpQrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri);
}

/** La clave en grupos de 4 separados por espacios. */
export function formatManualKey(secret: string): string {
  return secret.match(/.{1,4}/g)?.join(" ") ?? secret;
}
