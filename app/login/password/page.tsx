import type { Metadata } from "next";
import { PasswordStep } from "@/features/auth/components/password-step";

export const metadata: Metadata = { title: "Contraseña" };

export default function LoginPasswordPage() {
  return <PasswordStep />;
}
