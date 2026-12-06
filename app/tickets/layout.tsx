import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { AppNav } from "@/app/app-nav";
import { IdleGuard } from "@/app/idle-guard";

export default function TicketsLayout({ children }: LayoutProps<"/tickets">) {
  return (
    <AppShell
      active="tickets"
      nav={<AppNav active="tickets" />}
      account={<AccountCard />}
    >
      {children}
      <IdleGuard />
    </AppShell>
  );
}
