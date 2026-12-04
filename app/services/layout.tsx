import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function ServicesLayout({ children }: LayoutProps<"/services">) {
  return (
    <AppShell active="services" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
