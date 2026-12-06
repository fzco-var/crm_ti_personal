import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { AppNav } from "@/app/app-nav";
import { IdleGuard } from "@/app/idle-guard";

export default function ServicesLayout({ children }: LayoutProps<"/services">) {
  return (
    <AppShell
      active="services"
      nav={<AppNav active="services" />}
      account={<AccountCard />}
    >
      {children}
      <IdleGuard />
    </AppShell>
  );
}
