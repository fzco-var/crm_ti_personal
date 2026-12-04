import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function TicketsLayout({ children }: LayoutProps<"/tickets">) {
  return (
    <AppShell active="tickets" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
