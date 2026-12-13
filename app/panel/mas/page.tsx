import Link from "next/link";
import { panelSession } from "@/lib/commercial/queries";
import { logout, switchCompany } from "../actions";
import { roleLabels } from "@/lib/schemas/internal/order-status";
import styles from "../panel.module.scss";

/** Everything that does not fit in the four main tabs. */
export default async function MorePage() {
  const s = await panelSession();
  const canConfigure = ["owner", "admin"].includes(s.role);
  return (
    <>
      <h1>Más</h1>
      <ul className={styles.cards}>
        <li>
          <Link className={styles.tapCard} href="/panel/clientes">
            <span className={styles.strong}>Clientes</span>
            <span className={styles.muted}>Buscar, dar de alta y ver obras</span>
          </Link>
        </li>
        <li>
          <Link className={styles.tapCard} href="/panel/cotizaciones">
            <span className={styles.strong}>Cotizaciones</span>
            <span className={styles.muted}>Guardadas, revisiones y envío</span>
          </Link>
        </li>
        {canConfigure && (
          <li>
            <Link className={styles.tapCard} href="/panel/configuracion">
              <span className={styles.strong}>Configuración</span>
              <span className={styles.muted}>
                Datos de la empresa, usuarios e importaciones
              </span>
            </Link>
          </li>
        )}
      </ul>
      <p className={styles.muted}>
        {s.company.name} · {roleLabels[s.role]}
      </p>
      {s.members.length > 1 && (
        <form action={switchCompany} className={styles.search}>
          <label>
            Empresa
            <select name="company_id" defaultValue={s.company.id}>
              {s.members.map((m) => (
                <option key={m.company_id} value={m.company_id}>
                  {m.company_id === s.company.id ? s.company.name : m.company_id}
                </option>
              ))}
            </select>
          </label>
          <button>Cambiar</button>
        </form>
      )}
      <form action={logout}>
        <button className={`${styles.buttonSecondary} ${styles.block}`}>
          Salir de este dispositivo
        </button>
      </form>
    </>
  );
}
