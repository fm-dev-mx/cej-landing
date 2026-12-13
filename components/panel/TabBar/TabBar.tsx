"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Ellipsis, House, ListOrdered, Plus } from "lucide-react";
import styles from "@/app/panel/panel.module.scss";

/** The tab a panel path belongs to; «Más» groups clients, quotes and settings. */
export function activeTab(path: string): string {
  if (path === "/panel") return "hoy";
  if (path.startsWith("/panel/pedidos")) return "pedidos";
  if (path.startsWith("/panel/cotizar")) return "nuevo";
  if (path.startsWith("/panel/agenda")) return "agenda";
  return "mas";
}

const TABS = [
  { key: "hoy", href: "/panel", label: "Hoy", Icon: House },
  { key: "pedidos", href: "/panel/pedidos", label: "Pedidos", Icon: ListOrdered },
  { key: "nuevo", href: "/panel/cotizar", label: "Nuevo", Icon: Plus },
  { key: "agenda", href: "/panel/agenda", label: "Agenda", Icon: CalendarDays },
  { key: "mas", href: "/panel/mas", label: "Más", Icon: Ellipsis },
] as const;

/** Fixed bottom navigation: five destinations, the current one marked for assistive tech. */
export default function TabBar() {
  const current = activeTab(usePathname() ?? "/panel");
  return (
    <nav aria-label="Panel CEJ" className={styles.tabbar}>
      {TABS.map(({ key, href, label, Icon }) => (
        <Link
          key={key}
          href={href}
          className={`${styles.tab} ${key === "nuevo" ? styles.tabNew : ""}`}
          aria-current={current === key ? "page" : undefined}
        >
          <Icon aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
