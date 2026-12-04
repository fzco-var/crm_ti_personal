import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { IdleGuard } from "@/app/idle-guard";

export default function ProjectsLayout({ children }: LayoutProps<"/projects">) {
  return (
    <AppShell active="projects" account={<AccountCard />}>
      {children}
      <IdleGuard />
    </AppShell>
  );
}
