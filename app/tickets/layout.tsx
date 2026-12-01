import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function TicketsLayout({ children }: LayoutProps<"/tickets">) {
  return (
    <AppShell active="tickets">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
