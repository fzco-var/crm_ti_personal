"use client";

import { useRouter } from "next/navigation";
import { PASSKEY_USER_IDS } from "@/features/auth/constants";
import { startSession } from "@/features/auth/storage";

/**
 * Passkey simulada: pone el botón principal en carga con "Esperando tu
 * passkey…" (con el `run` de `useAuthDelay` del formulario) y después entra
 * como el primer usuario de PASSKEY_USER_IDS, sin contraseña ni código.
 */
export function usePasskeyLogin(
  run: (text: string, onDone: () => void) => void,
) {
  const router = useRouter();

  return function startPasskeyLogin() {
    run("Esperando tu passkey…", () => {
      startSession(PASSKEY_USER_IDS[0], "passkey");
      router.replace("/dashboard");
    });
  };
}
