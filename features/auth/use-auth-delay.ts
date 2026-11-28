"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AUTH_DELAY_MS } from "@/features/auth/constants";

/**
 * Carga simulada: `run(texto, alTerminar)` muestra `texto` en el botón
 * principal durante AUTH_DELAY_MS y después llama a `alTerminar`. Un segundo
 * `run` durante la carga no hace nada.
 */
export function useAuthDelay() {
  const [loadingText, setLoadingText] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const run = useCallback((text: string, onDone: () => void) => {
    // El ref corta un segundo envío antes de que se pinte el estado de carga.
    if (timer.current) return;
    setLoadingText(text);
    timer.current = setTimeout(() => {
      timer.current = null;
      setLoadingText(null);
      onDone();
    }, AUTH_DELAY_MS);
  }, []);

  return { loadingText, run };
}
