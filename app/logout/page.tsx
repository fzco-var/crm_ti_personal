import type { Metadata } from "next";
import { LogoutScreen } from "@/features/auth/components/logout-screen";

export const metadata: Metadata = { title: "Cerrar sesión" };

export default function LogoutPage() {
  return <LogoutScreen />;
}
