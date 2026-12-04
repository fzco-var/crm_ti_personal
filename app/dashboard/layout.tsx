import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  return (
    <AppShell active="dashboard" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
