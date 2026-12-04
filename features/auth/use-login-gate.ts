"use client";

import { useClock } from "@/features/auth/use-clock";

/**
 * `true` cuando el navegador conoce la hora: hasta entonces la pantalla
 * muestra "Cargando inicio de sesión…". Las redirecciones entre pasos las
 * hacen el proxy y las páginas, en el servidor.
 */
export function useLoginGate(): boolean {
  return useClock() !== null;
}
