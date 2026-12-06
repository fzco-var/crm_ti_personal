import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { AppNav } from "@/app/app-nav";
import { IdleGuard } from "@/app/idle-guard";

export default function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  return (
    <AppShell
      active="dashboard"
      nav={<AppNav active="dashboard" />}
      account={<AccountCard />}
    >
      {children}
      <IdleGuard />
    </AppShell>
  );
}
