import { LoginFrame } from "@/features/auth/components/login-frame";

export default function LoginLayout({ children }: LayoutProps<"/login">) {
  return <LoginFrame>{children}</LoginFrame>;
}
