import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

// Solo importa de node:crypto para que prisma/seed.ts pueda usarlo.

const PREFIX = "scrypt";
const COST = 131072; // N = 2^17, como recomienda OWASP (antes 16384)
const BLOCK_SIZE = 8; // r
const PARALLELIZATION = 1; // p
// maxmem para hashear y verificar: N = 2^17 con r = 8 necesita ~128 MB, por
// encima de los 32 MB por defecto de Node.
const MAX_MEMORY = 256 * 1024 * 1024;
const SALT_BYTES = 16;
const KEY_BYTES = 64;

function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      keyLength,
      { ...options, maxmem: MAX_MEMORY },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}

// Devuelve `scrypt$<N>$<r>$<p>$<sal en base64>$<hash en base64>`.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, KEY_BYTES, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLELIZATION,
  });
  return [
    PREFIX,
    COST,
    BLOCK_SIZE,
    PARALLELIZATION,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}

// true si el hash no es `scrypt$…` o sus N, r o p no son los actuales.
export function needsRehash(stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== PREFIX) return true;
  const [, n, r, p] = parts;
  return (
    Number(n) !== COST ||
    Number(r) !== BLOCK_SIZE ||
    Number(p) !== PARALLELIZATION
  );
}

// Compara en tiempo constante. Un valor guardado con otro formato da false.
// Lee N, r y p del hash guardado: los hashes con N = 16384 siguen valiendo.
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== PREFIX) return false;

  const [, n, r, p, saltText, keyText] = parts;
  const N = Number(n);
  const blockSize = Number(r);
  const parallelization = Number(p);
  if (
    ![N, blockSize, parallelization].every(
      (value) => Number.isInteger(value) && value > 0,
    )
  ) {
    return false;
  }

  const salt = Buffer.from(saltText, "base64");
  const expected = Buffer.from(keyText, "base64");
  if (salt.length === 0 || expected.length === 0) return false;

  try {
    const actual = await deriveKey(password, salt, expected.length, {
      N,
      r: blockSize,
      p: parallelization,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
