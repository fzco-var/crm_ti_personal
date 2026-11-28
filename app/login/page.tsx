import type { Metadata } from "next";
import { LoginCard } from "@/features/auth/components/login-frame";

export const metadata: Metadata = { title: "Iniciar sesión" };

// Provisional: el armazón vacío hasta el paso 1 del flujo.
export default function LoginPage() {
  return <LoginCard step={0} />;
}
