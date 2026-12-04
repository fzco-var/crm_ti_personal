import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function UsersLayout({ children }: LayoutProps<"/users">) {
  return (
    <AppShell active="users" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
