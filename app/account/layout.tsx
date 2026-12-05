import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function AccountLayout({ children }: LayoutProps<"/account">) {
  return (
    <AppShell active="account" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
