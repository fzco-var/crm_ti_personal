import type { Metadata } from "next";
import { VerifyStep } from "@/features/auth/components/verify-step";

export const metadata: Metadata = { title: "Código de verificación" };

export default function LoginVerifyPage() {
  return <VerifyStep />;
}
