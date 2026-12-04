"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LogoIcon } from "@/components/icons";
import { signOut } from "@/features/auth/actions";

/**
 * Borra la sesión en el servidor (la fila, `crm_session` y `crm_login`) y
 * lleva a `/login`. No borra el correo recordado ni `crm_trusted`. Ocurre en
 * un efecto del navegador, no al renderizar ni al precargar.
 */
export function LogoutScreen() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    signOut()
      .catch(() => {})
      .finally(() => {
        if (active) router.replace("/login");
      });
    return () => {
      active = false;
    };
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
