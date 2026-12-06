import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { AppNav } from "@/app/app-nav";
import { IdleGuard } from "@/app/idle-guard";

export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <AppShell
      active="settings"
      nav={<AppNav active="settings" />}
      account={<AccountCard />}
    >
      {children}
      <IdleGuard />
    </AppShell>
  );
}
