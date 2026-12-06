import Link from "next/link";
import type { ReactNode } from "react";
import {
  ClientsIcon,
  DashboardIcon,
  LogoIcon,
  ProjectsIcon,
  RolesIcon,
  ServicesIcon,
  SettingsIcon,
  TicketsIcon,
  UsersIcon,
} from "@/components/icons";

// Los elementos sin `href` se muestran deshabilitados: su pantalla no existe.
const NAV_GROUPS = [
  {
    label: "Operación",
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        Icon: DashboardIcon,
        href: "/dashboard",
      },
      {
        id: "clients",
        label: "Clientes",
        Icon: ClientsIcon,
        href: "/clients",
      },
      {
        id: "services",
        label: "Servicios",
        Icon: ServicesIcon,
        href: "/services",
      },
      {
        id: "tickets",
        label: "Tickets",
        Icon: TicketsIcon,
        href: "/tickets",
      },
      {
        id: "projects",
        label: "Proyectos",
        Icon: ProjectsIcon,
        href: "/projects",
      },
    ],
  },
  {
    label: "Configuración",
    items: [
      { id: "users", label: "Usuarios", Icon: UsersIcon, href: "/users" },
      {
        id: "roles",
        label: "Roles y permisos",
        Icon: RolesIcon,
        href: "/roles",
      },
      {
        id: "settings",
        label: "Ajustes",
        Icon: SettingsIcon,
        href: "/settings",
      },
    ],
  },
] as const;

export type NavItemId = (typeof NAV_GROUPS)[number]["items"][number]["id"];

/** `"account"` en `/account`: marca la tarjeta del usuario y ningún elemento. */
export type ActiveNavItem = NavItemId | "account";

/**
 * Los elementos del menú que están en `allowed`, en su orden. Un grupo sin
 * elementos no muestra su título.
 */
export function NavMenu({
  active,
  allowed,
}: {
  active: ActiveNavItem;
  allowed: NavItemId[];
}) {
  return NAV_GROUPS.map((group) => {
    const items = group.items.filter(({ id }) => allowed.includes(id));
    if (items.length === 0) return null;
    return (
      <div key={group.label} className="crm-nav-group">
        <span className="crm-nav-label">{group.label}</span>
        {items.map(({ id, label, Icon, ...item }) =>
          "href" in item ? (
            <Link
              key={id}
              href={item.href}
              className="crm-nav-item"
              aria-current={id === active ? "page" : undefined}
            >
              <Icon />
              {label}
            </Link>
          ) : (
            <a
              key={id}
              role="link"
              aria-disabled="true"
              className="crm-nav-item"
            >
              <Icon />
              {label}
            </a>
          ),
        )}
      </div>
    );
  });
}

export function AppShell({
  active,
  nav,
  account,
  children,
}: {
  active: ActiveNavItem;
  /** Los elementos del menú; normalmente `<NavMenu>` filtrado por permisos. */
  nav: ReactNode;
  /** Nombre y rol del usuario de la sesión, sobre "Cerrar sesión"; enlaza a `/account`. */
  account: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="crm-shell">
      <nav aria-label="Principal" className="crm-sidebar">
        <span className="flex items-center gap-2.5 px-2 text-brand font-bold tracking-[-0.01em]">
          <span className="flex size-[30px] items-center justify-center rounded-lg bg-ink text-ink-inverse">
            <LogoIcon />
          </span>
          CRM TI
        </span>

        {nav}

        <div className="mt-auto flex flex-col gap-2 rounded-control border border-line bg-surface p-2.5">
          <Link
            href="/account"
            className="crm-account-link"
            aria-current={active === "account" ? "page" : undefined}
          >
            <span className="sr-only">Mi cuenta: </span>
            {account}
          </Link>
          {/* Sin precarga: `/logout` cierra la sesión al montarse. */}
          <Link
            href="/logout"
            prefetch={false}
            className="crm-link crm-hit self-start text-xs text-ink-soft hover:text-ink"
          >
            Cerrar sesión
          </Link>
        </div>
      </nav>

      <main className="crm-main">{children}</main>
    </div>
  );
}
