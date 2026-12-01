import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function ClientsLayout({ children }: LayoutProps<"/clients">) {
  return (
    <AppShell active="clients">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
