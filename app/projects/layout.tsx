import { AppShell } from "@/components/app-shell";
import { AccountCard } from "@/app/account-card";
import { AppNav } from "@/app/app-nav";
import { IdleGuard } from "@/app/idle-guard";

export default function ProjectsLayout({ children }: LayoutProps<"/projects">) {
  return (
    <AppShell
      active="projects"
      nav={<AppNav active="projects" />}
      account={<AccountCard />}
    >
      {children}
      <IdleGuard />
    </AppShell>
  );
}
