import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Prisma } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import {
  LOGIN_COOKIE,
  LOGIN_MAX_AGE_MINUTES,
  SESSION_COOKIE,
  SESSION_MAX_AGE_DAYS,
  TRUST_DEVICE_DAYS,
  TRUSTED_COOKIE,
} from "@/features/auth/constants";
import type {
  PendingLogin,
  ServerSession,
  TrustedTokens,
} from "@/features/auth/types/auth";
import { getSecurityPolicy } from "@/features/settings/queries";
import { db } from "@/lib/db";

// Sesión en el servidor. No importa "server-only" porque lo importa
// proxy.ts; importa lib/db, que no puede llegar al navegador.

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MIN_SECRET_LENGTH = 32;
const MAX_IP_LENGTH = 45;
const MAX_USER_AGENT_LENGTH = 255;
const DEFAULT_NEXT = "/dashboard";
// crm_login.setupSecretHash: SHA-256 en hexadecimal (64 caracteres).
const SETUP_SECRET_HASH_PATTERN = /^[0-9a-f]{64}$/;
// Token de crm_trusted: 32 bytes en base64url (43 caracteres).
const TRUSTED_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  secure: process.env.NODE_ENV === "production",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Una fecha ISO válida y posterior a `now`. */
function isFutureIso(value: unknown, now: Date): value is string {
  if (typeof value !== "string") return false;
  const time = new Date(value).getTime();
  return !Number.isNaN(time) && time > now.getTime();
}

// ── Tokens y firma ────────────────────────────────────────────────────────

/** SHA-256 en hexadecimal: lo que guarda `session.token_hash`. */
export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function getAuthSecret(): string | null {
  const secret = process.env.AUTH_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

/** `false` si falta `AUTH_SECRET` o tiene menos de 32 caracteres. */
export function isAuthSecretConfigured() {
  return getAuthSecret() !== null;
}

/**
 * Para qué vale cada HMAC con `AUTH_SECRET`: `login` (`crm_login`),
 * `trusted` (`crm_trusted`), `email` (`hashLoginEmail`), `pair`
 * (`hashAttemptPair`) y `code` (`hashCodeCounterKey`). Una firma de un
 * propósito no vale para otro.
 */
type HmacPurpose = "login" | "trusted" | "email" | "pair" | "code";

/**
 * HMAC-SHA256 con `AUTH_SECRET` de `${purpose}.${data}`. Es la única llamada a
 * `createHmac` con `AUTH_SECRET` del proyecto. Sin `AUTH_SECRET`, falla.
 */
function authHmac(
  purpose: HmacPurpose,
  data: string,
  encoding: "hex" | "base64url",
): string {
  const secret = getAuthSecret();
  if (!secret) throw new Error("[auth] AUTH_SECRET no está definida");
  return createHmac("sha256", secret)
    .update(`${purpose}.${data}`)
    .digest(encoding);
}

/**
 * HMAC del correo normalizado (sin espacios al inicio ni al final y en
 * minúsculas), en hexadecimal: la clave `email:<hmac>` de `login_rate_limit`.
 * El correo nunca se guarda en claro. Sin `AUTH_SECRET`, falla.
 */
export function hashLoginEmail(email: string): string {
  return authHmac("email", email.trim().toLowerCase(), "hex");
}

/**
 * HMAC de un par cuenta (o correo sin cuenta) + IP, en hexadecimal: la clave
 * `pair:<hmac>` de `login_rate_limit`. `subjectKey` es `user:<id_user>` o
 * `email:<hashLoginEmail(correo)>`; `ip` es el prefijo de `getIpPrefix`; sin
 * IP, `unknown`. Ni la cuenta ni la IP se guardan en claro. Sin
 * `AUTH_SECRET`, falla.
 */
export function hashAttemptPair(subjectKey: string, ip: string | null): string {
  return authHmac("pair", `${subjectKey}|${ip ?? "unknown"}`, "hex");
}

/**
 * HMAC del id de usuario, en hexadecimal: la clave `code:<hmac>` de
 * `login_rate_limit`, con los fallos de código 2FA de una cuenta desde
 * cualquier IP. La cuenta no se guarda en claro. Sin `AUTH_SECRET`, falla.
 */
export function hashCodeCounterKey(userId: string): string {
  return authHmac("code", userId, "hex");
}

/** `base64url(JSON) + "." + HMAC-SHA256`. Sin `AUTH_SECRET`, falla. */
function sign(purpose: "login" | "trusted", value: unknown): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${payload}.${authHmac(purpose, payload, "base64url")}`;
}

/**
 * El JSON firmado con ese propósito; una firma inválida (o de otro propósito),
 * un JSON roto o sin secreto, `null`.
 */
function unsign(
  purpose: "login" | "trusted",
  raw: string | undefined,
): unknown {
  if (!raw || !getAuthSecret()) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const actual = Buffer.from(raw.slice(dot + 1));
  const expected = Buffer.from(authHmac(purpose, payload, "base64url"));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

// ── Rutas ─────────────────────────────────────────────────────────────────

/**
 * `value` si es una ruta interna: empieza por `/`, no por `//` ni `/\`, sin
 * caracteres de control, y no es `/login` (ni sus pasos) ni `/logout`. Si no,
 * `"/dashboard"`.
 */
export function getSafeNext(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_NEXT;
  if (!value.startsWith("/") || value.startsWith("//")) return DEFAULT_NEXT;
  if (value.startsWith("/\\")) return DEFAULT_NEXT;
  // Los navegadores quitan tabuladores y saltos: "/\t/x.com" sería "//x.com".
  if (/[\u0000-\u001f\u007f]/.test(value)) return DEFAULT_NEXT;
  const path = value.split(/[?#]/)[0];
  if (path === "/login" || path.startsWith("/login/")) return DEFAULT_NEXT;
  if (path === "/logout" || path.startsWith("/logout/")) return DEFAULT_NEXT;
  return value;
}

// ── Petición ──────────────────────────────────────────────────────────────

/**
 * La IP del cliente, solo desde `x-real-ip` (en Vercel la fija la plataforma;
 * el navegador no puede falsearla), cortada a 45; `null` si no está. Al
 * desplegar fuera de Vercel, comprobar que el proxy fije esa cabecera.
 */
export async function getRequestIp(): Promise<string | null> {
  const ip = (await headers()).get("x-real-ip")?.trim();
  return ip ? ip.slice(0, MAX_IP_LENGTH) : null;
}

// ── Sesión ────────────────────────────────────────────────────────────────

export type SessionValidation =
  | { ok: true; session: ServerSession }
  | { ok: false; reason: "missing" | "expired" | "idle" | "inactive" };

/**
 * Crea la sesión del usuario: inserta la fila con IP y user agent, escribe
 * `last_access_at`, borra sus sesiones vencidas y pone `crm_session`. Las
 * filas viejas de `login_rate_limit` las borra `consumeIpAttempt`.
 */
export async function createSession(userId: string): Promise<ServerSession> {
  const requestHeaders = await headers();
  const ip = await getRequestIp();
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_DAYS * DAY_MS);

  const [row] = await db.$transaction([
    db.session.create({
      data: {
        id_user: userId,
        token_hash: hashToken(token),
        ip,
        user_agent:
          requestHeaders.get("user-agent")?.slice(0, MAX_USER_AGENT_LENGTH) ||
          null,
        created_at: now,
        last_seen_at: now,
        expires_at: expiresAt,
      },
      select: { id_session: true },
    }),
    db.users.update({
      where: { id_user: userId },
      data: { last_access_at: now },
      select: { id_user: true },
    }),
    db.session.deleteMany({
      where: { id_user: userId, expires_at: { lte: now } },
    }),
  ]);

  (await cookies()).set(SESSION_COOKIE, token, {
    ...COOKIE_OPTIONS,
    expires: expiresAt,
  });

  return {
    sessionId: row.id_session,
    userId,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Una sesión es válida si su fila existe, no venció, desde `last_seen_at`
 * pasaron menos minutos que el plazo de inactividad de `/settings`, y su
 * usuario está activo. Si no es válida, borra la fila.
 */
export async function validateSessionToken(
  token: string,
  now: Date,
): Promise<SessionValidation> {
  if (!token) return { ok: false, reason: "missing" };

  const row = await db.session.findUnique({
    where: { token_hash: hashToken(token) },
    select: {
      id_session: true,
      id_user: true,
      last_seen_at: true,
      expires_at: true,
      users: { select: { active: true } },
    },
  });
  if (!row) return { ok: false, reason: "missing" };

  let reason: "expired" | "idle" | "inactive" | null = null;
  if (row.expires_at.getTime() <= now.getTime()) {
    reason = "expired";
  } else {
    const { idleTimeoutMinutes } = await getSecurityPolicy();
    const idleMs = now.getTime() - row.last_seen_at.getTime();
    if (idleMs >= idleTimeoutMinutes * MINUTE_MS) reason = "idle";
    else if (!row.users.active) reason = "inactive";
  }

  if (reason) {
    await db.session.deleteMany({ where: { id_session: row.id_session } });
    return { ok: false, reason };
  }

  return {
    ok: true,
    session: {
      sessionId: row.id_session,
      userId: row.id_user,
      expiresAt: row.expires_at.toISOString(),
    },
  };
}

/** La sesión de `crm_session`, validada. Una consulta por petición. */
export const getSession = cache(async (): Promise<ServerSession | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const result = await validateSessionToken(token, new Date());
  return result.ok ? result.session : null;
});

/** El usuario de la sesión, como lo muestra la tarjeta del menú. */
export interface SessionUser {
  firstName: string;
  lastName: string;
  roleName: string; // "" si no tiene rol
}

/** El usuario de la sesión válida, o `null` sin sesión. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await getSession();
  if (!session) return null;
  const row = await db.users.findUnique({
    where: { id_user: session.userId },
    select: {
      first_name: true,
      last_name: true,
      rol: { select: { rol: true } },
    },
  });
  if (!row) return null;
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    roleName: row.rol?.rol ?? "",
  };
});

/** Para las consultas: sin sesión, `redirect("/login")`. */
export async function requireSession(): Promise<ServerSession> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

/**
 * El id del usuario de la sesión, para las páginas que lo pasan a sus
 * componentes (la cuenta propia). Sin sesión, `redirect("/login")`.
 */
export async function getSessionUserId(): Promise<string> {
  return (await requireSession()).userId;
}

/**
 * Para las Server Actions: sin sesión, redirige a
 * `/login?reason=expired&next=<ruta>`, con la ruta del `Referer`.
 */
export async function requireActionSession(): Promise<ServerSession> {
  const session = await getSession();
  if (session) return session;

  let next = DEFAULT_NEXT;
  const referer = (await headers()).get("referer");
  if (referer) {
    try {
      const url = new URL(referer);
      next = getSafeNext(`${url.pathname}${url.search}`);
    } catch {
      // Referer inválido: se vuelve a /dashboard.
    }
  }
  redirect(`/login?reason=expired&next=${encodeURIComponent(next)}`);
}

/** Borra la fila de la cookie actual y la cookie. */
export async function deleteSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.session.deleteMany({ where: { token_hash: hashToken(token) } });
  }
  cookieStore.delete(SESSION_COOKIE);
}

/** Borra todas las sesiones del usuario dentro de la transacción recibida. */
export async function deleteUserSessions(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  await tx.session.deleteMany({ where: { id_user: userId } });
}

// ── Progreso entre pasos (crm_login) ──────────────────────────────────────

/** SHA-256 hex del secreto cifrado: lo que guarda crm_login.setupSecretHash. */
export function hashSetupSecret(storedSecret: string): string {
  return hashToken(storedSecret);
}

/** true si el secreto guardado es el de este crm_login (timingSafeEqual). */
export function isPendingSetupSecret(
  pending: PendingLogin,
  storedSecret: string | null,
): boolean {
  if (pending.step !== "setup" || !pending.setupSecretHash || !storedSecret) {
    return false;
  }
  const actual = Buffer.from(hashSetupSecret(storedSecret));
  const expected = Buffer.from(pending.setupSecretHash);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * El progreso de un valor de `crm_login`; inválido o vencido, `null`. Una
 * cookie sin `email` cuenta como ausente, y un
 * `userId` nulo solo vale con `step: "password"`. Con `step: "setup"` exige
 * `setupSecretHash` (sin él, una cookie antigua, cuenta como ausente); con
 * los demás pasos lo ignora.
 */
export function parsePendingLogin(
  raw: string | undefined,
  now: Date,
): PendingLogin | null {
  const value = unsign("login", raw);
  if (
    !isRecord(value) ||
    (typeof value.userId !== "string" && value.userId !== null) ||
    typeof value.email !== "string" ||
    (value.step !== "password" &&
      value.step !== "code" &&
      value.step !== "setup" &&
      value.step !== "change") ||
    (value.userId === null && value.step !== "password") ||
    !isFutureIso(value.expiresAt, now)
  ) {
    return null;
  }
  if (value.step === "setup") {
    if (
      typeof value.setupSecretHash !== "string" ||
      !SETUP_SECRET_HASH_PATTERN.test(value.setupSecretHash)
    ) {
      return null;
    }
    return {
      userId: value.userId,
      email: value.email,
      step: value.step,
      next: getSafeNext(value.next),
      expiresAt: value.expiresAt,
      setupSecretHash: value.setupSecretHash,
    };
  }
  return {
    userId: value.userId,
    email: value.email,
    step: value.step,
    next: getSafeNext(value.next),
    expiresAt: value.expiresAt,
  };
}

export async function readPendingLogin(): Promise<PendingLogin | null> {
  const raw = (await cookies()).get(LOGIN_COOKIE)?.value;
  return parsePendingLogin(raw, new Date());
}

/** El usuario del progreso, como lo muestran el paso 3 y `/login/setup`. */
export interface PendingLoginUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  twoFactorActive: boolean;
}

/** El usuario activo con ese id, o `null` si no existe o está desactivado. */
export async function getLoginUser(
  userId: string,
): Promise<PendingLoginUser | null> {
  const row = await db.users.findUnique({
    where: { id_user: userId },
    select: {
      id_user: true,
      first_name: true,
      last_name: true,
      email: true,
      active: true,
      two_factor_active: true,
    },
  });
  if (!row?.active) return null;
  return {
    id: row.id_user,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    twoFactorActive: row.two_factor_active,
  };
}

/**
 * El progreso de `crm_login` y su usuario, para las páginas del paso 3 y
 * `/login/setup`. Sin progreso válido, sin cuenta, o si el usuario no existe
 * o está desactivado, `null`.
 */
export async function getPendingLoginUser(): Promise<{
  pending: PendingLogin;
  user: PendingLoginUser;
} | null> {
  const pending = await readPendingLogin();
  if (!pending?.userId) return null;
  const user = await getLoginUser(pending.userId);
  return user ? { pending, user } : null;
}

/**
 * El secreto TOTP cifrado sin confirmar de `/login/setup`: `null` si el
 * usuario no tiene secreto o ya activó la 2FA. Lo descifra la página.
 */
export async function getPendingTotpSecret(
  userId: string,
): Promise<string | null> {
  const row = await db.users.findUnique({
    where: { id_user: userId },
    select: { totp_secret: true, two_factor_active: true },
  });
  if (!row || row.two_factor_active) return null;
  return row.totp_secret;
}

/**
 * Escribe `crm_login` con vencimiento en 10 minutos desde ahora.
 * `setupSecretHash` solo se escribe con `step: "setup"`.
 */
export async function writePendingLogin(
  value: Omit<PendingLogin, "expiresAt">,
): Promise<PendingLogin> {
  const expiresAt = new Date(Date.now() + LOGIN_MAX_AGE_MINUTES * MINUTE_MS);
  const pending: PendingLogin = {
    userId: value.userId,
    email: value.email,
    step: value.step,
    next: getSafeNext(value.next),
    expiresAt: expiresAt.toISOString(),
    ...(value.step === "setup" && value.setupSecretHash
      ? { setupSecretHash: value.setupSecretHash }
      : {}),
  };
  (await cookies()).set(LOGIN_COOKIE, sign("login", pending), {
    ...COOKIE_OPTIONS,
    expires: expiresAt,
  });
  return pending;
}

export async function clearPendingLogin() {
  (await cookies()).delete(LOGIN_COOKIE);
}

// ── Dispositivos de confianza (crm_trusted) ───────────────────────────────

/** Sin valores ni URL de la base: el código de Prisma o el nombre del error. */
function logAuthError(action: string, error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[auth] ${action} falló: ${detail}`);
}

/**
 * userId → token. Se descartan las entradas cuyo valor no tiene el formato de
 * token: una cookie del formato anterior (fechas ISO) queda vacía.
 */
function parseTrustedDevices(raw: string | undefined): TrustedTokens {
  const value = unsign("trusted", raw);
  if (!isRecord(value)) return {};
  const tokens: TrustedTokens = {};
  for (const [userId, token] of Object.entries(value)) {
    if (typeof token === "string" && TRUSTED_TOKEN_PATTERN.test(token)) {
      tokens[userId] = token;
    }
  }
  return tokens;
}

export async function readTrustedDevices(): Promise<TrustedTokens> {
  const raw = (await cookies()).get(TRUSTED_COOKIE)?.value;
  return parseTrustedDevices(raw);
}

/**
 * Confía en este dispositivo para el usuario durante TRUST_DEVICE_DAYS: borra
 * la fila del token que este navegador ya tenía para él y sus filas vencidas,
 * crea la nueva con IP y navegador, y escribe su token en `crm_trusted`
 * (conserva los de las otras cuentas). Si la base falla, lo registra y no escribe la cookie. Nunca lanza.
 */
export async function trustDevice(userId: string): Promise<void> {
  try {
    const cookieStore = await cookies();
    const requestHeaders = await headers();
    const ip = await getRequestIp();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + TRUST_DEVICE_DAYS * DAY_MS);
    const tokens = parseTrustedDevices(cookieStore.get(TRUSTED_COOKIE)?.value);
    const previous = tokens[userId];
    const token = randomBytes(32).toString("base64url");

    await db.$transaction([
      ...(previous
        ? [
            db.trusted_device.deleteMany({
              where: { token_hash: hashToken(previous), id_user: userId },
            }),
          ]
        : []),
      db.trusted_device.deleteMany({
        where: { id_user: userId, expires_at: { lte: now } },
      }),
      db.trusted_device.create({
        data: {
          id_user: userId,
          token_hash: hashToken(token),
          ip,
          user_agent:
            requestHeaders.get("user-agent")?.slice(0, MAX_USER_AGENT_LENGTH) ||
            null,
          created_at: now,
          expires_at: expiresAt,
        },
        select: { id_trusted_device: true },
      }),
    ]);

    tokens[userId] = token;
    cookieStore.set(TRUSTED_COOKIE, sign("trusted", tokens), {
      ...COOKIE_OPTIONS,
      expires: expiresAt,
    });
  } catch (error) {
    logAuthError("trustDevice", error);
  }
}

/**
 * El `id_trusted_device` vigente (`expires_at > now`) del token de
 * `crm_trusted` para ese usuario, o `null`. Una cookie manipulada se descarta
 * sin consultar la base.
 */
export async function findTrustedDevice(
  userId: string,
  now: Date,
): Promise<string | null> {
  const tokenHash = await getTrustedTokenHash(userId);
  if (!tokenHash) return null;
  const row = await db.trusted_device.findFirst({
    where: {
      token_hash: tokenHash,
      id_user: userId,
      expires_at: { gt: now },
    },
    select: { id_trusted_device: true },
  });
  return row?.id_trusted_device ?? null;
}

/**
 * El SHA-256 del token de `crm_trusted` para ese usuario, o `null`: para
 * marcar "Este navegador" en la lista de dispositivos.
 */
export async function getTrustedTokenHash(
  userId: string,
): Promise<string | null> {
  const token = (await readTrustedDevices())[userId];
  return token ? hashToken(token) : null;
}

/** Escribe `last_used_at`; no alarga el vencimiento. Nunca lanza. */
export async function markTrustedDeviceUsed(
  deviceId: string,
  now: Date,
): Promise<void> {
  try {
    await db.trusted_device.updateMany({
      where: { id_trusted_device: deviceId },
      data: { last_used_at: now },
    });
  } catch (error) {
    logAuthError("markTrustedDeviceUsed", error);
  }
}

/** Borra todos los dispositivos de confianza del usuario, dentro de la transacción recibida. */
export async function deleteUserTrustedDevices(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.trusted_device.deleteMany({ where: { id_user: userId } });
}
