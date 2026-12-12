import { Prisma } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_COOKIE, SESSION_COOKIE } from "@/features/auth/constants";
import {
  parsePendingLogin,
  validateSessionToken,
  type SessionValidation,
} from "@/features/auth/session";

// Protección de rutas. Sin sesión válida, toda ruta del CRM lleva a
// /login?next=<ruta>; con sesión, /login y sus pasos llevan a /dashboard. Valida
// la sesión contra la base, pero no escribe last_seen_at: los prefetch no son
// actividad. Las consultas y las acciones vuelven a comprobar la sesión.

function redirectTo(request: NextRequest, path: string) {
  return NextResponse.redirect(new URL(path, request.url));
}

/** Sin los valores ni la URL de la base. */
function logError(error: unknown) {
  const detail =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? `Prisma ${error.code}`
      : error instanceof Error
        ? error.name
        : typeof error;
  console.error(`[auth] proxy falló: ${detail}`);
}

export async function proxy(request: NextRequest) {
  // Las Server Actions se comprueban dentro de cada acción.
  if (request.headers.has("next-action")) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  if (pathname === "/logout") return NextResponse.next();
  // El scheduler no tiene sesión; handleSchedule rechaza lo que no sea suyo.
  if (pathname.startsWith("/api/schedules/")) return NextResponse.next();

  const now = new Date();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  let validation: SessionValidation | null = null;
  if (token) {
    try {
      validation = await validateSessionToken(token, now);
    } catch (error) {
      // La base no responde: sin sesión, pero sin borrar la cookie.
      logError(error);
    }
  }
  const hasSession = validation?.ok === true;

  let response: NextResponse;
  if (pathname === "/login" || pathname.startsWith("/login/")) {
    if (hasSession) {
      response = redirectTo(request, "/dashboard");
    } else if (
      pathname === "/login/password" ||
      pathname === "/login/verify" ||
      pathname === "/login/setup" ||
      pathname === "/login/change-password"
    ) {
      const pending = parsePendingLogin(
        request.cookies.get(LOGIN_COOKIE)?.value,
        now,
      );
      // /login/verify exige step "code", /login/setup "setup" y
      // /login/change-password "change"; si no, cada uno lleva al paso que
      // corresponde al progreso. /login/password admite cualquier progreso
      // salvo "change": la contraseña temporal ya se demostró.
      const stepPath = {
        password: "/login/password",
        code: "/login/verify",
        setup: "/login/setup",
        change: "/login/change-password",
      } as const;
      if (!pending) response = redirectTo(request, "/login");
      else if (
        (pathname !== "/login/password" || pending.step === "change") &&
        pathname !== stepPath[pending.step]
      ) {
        response = redirectTo(request, stepPath[pending.step]);
      } else response = NextResponse.next();
    } else {
      response = NextResponse.next();
    }
  } else if (hasSession) {
    response = NextResponse.next();
  } else {
    const params = new URLSearchParams({ next: `${pathname}${search}` });
    if (validation?.ok === false) {
      if (validation.reason === "idle") params.set("reason", "idle");
      if (validation.reason === "expired") params.set("reason", "expired");
    }
    response = redirectTo(request, `/login?${params}`);
  }

  // Una cookie que no es válida se borra; validateSessionToken ya borró la fila.
  if (validation?.ok === false) response.cookies.delete(SESSION_COOKIE);
  return response;
}

export const config = {
  // Todo salvo los estáticos de Next, el favicon y los archivos estáticos por extensión.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpe?g|gif|webp|avif|ico|txt|xml|webmanifest|woff2?|map)$).*)",
  ],
};
