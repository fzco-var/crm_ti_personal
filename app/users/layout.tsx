import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function UsersLayout({ children }: LayoutProps<"/users">) {
  return (
    <AppShell active="users">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
