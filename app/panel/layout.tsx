import type { Metadata } from "next";
import Image from "next/image";
import { panelSession } from "@/lib/commercial/queries";
import TabBar from "@/components/panel/TabBar";
import styles from "./panel.module.scss";
import { roleLabels } from "@/lib/schemas/internal/order-status";
export const metadata: Metadata = {
  title: "Panel CEJ",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export default async function PanelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const s = await panelSession();
  return (
    <div className={styles.shell}>
      <div className={styles.content}>
        <a className={`${styles.skip} ${styles.visuallyHiddenUntilFocus}`} href="#panel-content">
          Saltar al contenido
        </a>
        <header className={styles.header}>
          <Image
            src="/logo-horizontal.png"
            width={140}
            height={60}
            alt="CEJ"
            priority
          />
          <span>
            {s.company.name} · {roleLabels[s.role]}
          </span>
        </header>
        <main id="panel-content">{children}</main>
      </div>
      <TabBar />
    </div>
  );
}
