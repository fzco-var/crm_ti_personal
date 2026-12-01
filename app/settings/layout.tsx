import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <AppShell active="settings">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
