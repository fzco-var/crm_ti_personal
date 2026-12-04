import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function ClientsLayout({ children }: LayoutProps<"/clients">) {
  return (
    <AppShell active="clients" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
