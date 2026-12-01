import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function ProjectsLayout({ children }: LayoutProps<"/projects">) {
  return (
    <AppShell active="projects">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
