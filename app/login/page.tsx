import type { Metadata } from "next";
import { AccountStep } from "@/features/auth/components/account-step";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default function LoginPage() {
  return <AccountStep />;
}
