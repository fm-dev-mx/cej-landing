import Link from "next/link";
import { panelSession } from "@/lib/commercial/queries";
import { orderStatusLabels } from "@/lib/schemas/internal/order-status";
import { customerName } from "@/lib/panel/text";
import { dayLabel, shortTime, todayIso } from "@/lib/panel/time";
import { agendaBlocks, shiftDate } from "@/lib/panel/agenda";
import styles from "../panel.module.scss";

const SPANS = [
  { days: 1, label: "Día" },
  { days: 7, label: "Semana" },
  { days: 14, label: "2 semanas" },
];

export default async function Agenda({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; days?: string }>;
}) {
  const p = await searchParams;
  const s = await panelSession();
  const days = [1, 7, 14].includes(Number(p.days)) ? Number(p.days) : 7;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? "") ? p.date! : todayIso();
  const start = new Date(`${date}T12:00:00Z`);
  if (!Number.isFinite(start.getTime())) throw new Error("invalid_date");
  const dates = Array.from({ length: days }, (_, i) => shiftDate(date, i));
  const { data: orders, error } = await s.db
    .from("orders")
    .select(
      "id,folio,scheduled_window_start,scheduled_window_end,scheduled_date,quantity_m3,customers!order_customer_company(display_name)",
    )
    .eq("company_id", s.company.id)
    .eq("order_status", "scheduled")
    .gte("scheduled_date", dates[0])
    .lte("scheduled_date", dates.at(-1))
    .order("scheduled_window_start");
  if (error) throw new Error("read_failed");
  const all = orders ?? [];
  const blocks = agendaBlocks(dates, (d) =>
    all.filter((o) => o.scheduled_date === d),
  );
  const href = (d: string, n = days) => `/panel/agenda?date=${d}&days=${n}`;
  const overlaps = (o: (typeof all)[number]) =>
    all.some(
      (other) =>
        other.id !== o.id &&
        other.scheduled_window_start &&
        other.scheduled_window_end &&
        o.scheduled_window_start &&
        o.scheduled_window_end &&
        other.scheduled_window_start < o.scheduled_window_end &&
        other.scheduled_window_end > o.scheduled_window_start,
    );
  const range =
    days === 1
      ? dayLabel(date)
      : `${dayLabel(dates[0])} – ${dayLabel(dates.at(-1)!)}`;
  return (
    <>
      <h1>Agenda</h1>
      <nav className={styles.chips} aria-label="Periodo">
        {SPANS.map((sp) => (
          <Link
            key={sp.days}
            className={styles.chip}
            href={href(date, sp.days)}
            aria-current={sp.days === days ? "page" : undefined}
          >
            {sp.label}
          </Link>
        ))}
      </nav>
      <nav className={styles.pager} aria-label="Cambiar periodo">
        <Link
          className={styles.buttonSecondary}
          href={href(shiftDate(date, -days))}
          aria-label="Periodo anterior"
        >
          ‹
        </Link>
        <strong>{range}</strong>
        <Link
          className={styles.buttonSecondary}
          href={href(shiftDate(date, days))}
          aria-label="Periodo siguiente"
        >
          ›
        </Link>
      </nav>
      {blocks.map((b) =>
        b.kind === "empty" ? (
          <p key={b.from} className={styles.empty}>
            {b.from === b.to
              ? dayLabel(b.from)
              : `${dayLabel(b.from)} – ${dayLabel(b.to)}`}{" "}
            · sin entregas
          </p>
        ) : (
          <section key={b.date} aria-labelledby={`day-${b.date}`}>
            <h2 id={`day-${b.date}`}>{dayLabel(b.date)}</h2>
            <ul className={styles.cards}>
              {b.items.map((o) => (
                <li key={o.id}>
                  <Link
                    className={styles.tapCard}
                    href={`/panel/pedidos/${o.id}`}
                  >
                    <span className={styles.row}>
                      <strong>
                        {shortTime(o.scheduled_window_start!)}–
                        {shortTime(o.scheduled_window_end!)}
                      </strong>
                      <span className={styles.folio}>{o.folio}</span>
                    </span>
                    <span className={styles.muted}>
                      {customerName(o.customers?.display_name)} ·{" "}
                      {o.quantity_m3 ?? "?"} m³ · {orderStatusLabels.scheduled}
                    </span>
                    {overlaps(o) && (
                      <span className={`${styles.tag} ${styles.tagWarn}`}>
                        Ventana coincidente: revisar
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
      <details className={styles.fold}>
        <summary>Ir a una fecha</summary>
        <form className={styles.search}>
          <input type="hidden" name="days" value={days} />
          <label>
            Desde
            <input name="date" type="date" defaultValue={date} required />
          </label>
          <button>Ver agenda</button>
        </form>
      </details>
      <p className={styles.muted}>
        Hora de Ciudad Juárez. Las coincidencias son ventanas a revisar; no
        representan disponibilidad de flota.
      </p>
    </>
  );
}
