"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { readPendingLogin, readSession } from "@/features/auth/storage";
import type { StoredPendingLogin } from "@/features/auth/types/auth";
import { findActiveUserByEmail } from "@/features/auth/utils";

type GateResult =
  { redirect: string } | { redirect: null; pending: StoredPendingLogin | null };

/** A dónde lleva cada pantalla según lo guardado; `step` empieza en 0. */
function evaluateGate(step: number): GateResult {
  if (readSession()) return { redirect: "/dashboard" };
  const pending = readPendingLogin();
  if (step === 0) return { redirect: null, pending };
  if (!pending || !findActiveUserByEmail(pending.email)) {
    return { redirect: "/login" };
  }
  if (step === 2 && !pending.passwordOk) return { redirect: "/login/password" };
  return { redirect: null, pending };
}

// Lo guardado no avisa de cambios en la misma pestaña: se lee al renderizar.
function subscribe() {
  return () => {};
}

export type LoginGate =
  { ready: false } | { ready: true; pending: StoredPendingLogin | null };

/**
 * Lee la sesión y el progreso del flujo en el navegador. Hasta conocerlos, o
 * mientras redirige, devuelve `ready: false` para mostrar "Cargando inicio de
 * sesión…". Con sesión válida lleva a `/dashboard`; sin el progreso que pide el
 * paso, al paso que falta. La redirección corre en un efecto, así que se repite
 * cuando Activity vuelve a mostrar la pantalla.
 */
export function useLoginGate(step: number): LoginGate {
  const router = useRouter();
  // El snapshot es texto para que sea estable entre renders.
  const snapshot = useSyncExternalStore(
    subscribe,
    () => JSON.stringify(evaluateGate(step)),
    () => null,
  );
  const result = useMemo(
    () => (snapshot ? (JSON.parse(snapshot) as GateResult) : null),
    [snapshot],
  );
  const redirect = result?.redirect ?? null;

  useEffect(() => {
    if (redirect) router.replace(redirect);
  }, [redirect, router]);

  if (!result || result.redirect !== null) return { ready: false };
  return { ready: true, pending: result.pending };
}
