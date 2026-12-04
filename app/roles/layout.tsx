import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function RolesLayout({ children }: LayoutProps<"/roles">) {
  return (
    <AppShell active="roles" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
