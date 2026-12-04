"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LogoIcon } from "@/components/icons";

/**
 * Lleva a `/login`. No borra el correo recordado ni los dispositivos de
 * confianza. El paso 8 del SPEC 21 añade `signOut`, que borra la sesión del
 * servidor. Ocurre en un efecto del navegador, no al renderizar ni al precargar.
 */
export function LogoutScreen() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/login");
  }, [router]);

  return (
    <div className="flex min-h-screen flex-1 flex-col items-center justify-center gap-4 bg-canvas px-4 text-ink">
      <span className="flex size-[30px] items-center justify-center rounded-lg bg-ink text-ink-inverse">
        <LogoIcon />
      </span>
      <p role="status" className="text-base text-ink-muted">
        Cerrando sesión…
      </p>
    </div>
  );
}
