import { AppShell } from "@/components/app-shell";
import { IdleGuard } from "@/app/idle-guard";

export default function ServicesLayout({ children }: LayoutProps<"/services">) {
  return (
    <AppShell active="services">
      {children}
      <IdleGuard />
    </AppShell>
  );
}
