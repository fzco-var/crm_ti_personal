import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <AppShell active="settings" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
