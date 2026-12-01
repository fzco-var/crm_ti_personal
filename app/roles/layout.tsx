import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function RolesLayout({ children }: LayoutProps<"/roles">) {
  return (
    <AppShell active="roles">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
