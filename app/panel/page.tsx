import Link from "next/link";
import {
  panelSession,
  loadTeam,
  loadPendingData,
} from "@/lib/commercial/queries";
import { money } from "@/lib/commercial/quote";
import CommandForm from "@/components/panel/CommandForm";
import { agree, count, customerName } from "@/lib/panel/text";
import { dayLabel, shortDateTime, todayIso, windowLabel } from "@/lib/panel/time";
import styles from "./panel.module.scss";

const VIEWS = [
  { key: "today", label: "Hoy", tag: "Hoy" },
  { key: "overdue", label: "Vencidas", tag: "Vencido" },
  { key: "upcoming", label: "Próximas", tag: "Próximo" },
] as const;

export default async function PanelHome({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; page?: string; done?: string }>;
}) {
  const params = await searchParams;
  const view =
    VIEWS.find((v) => v.key === params.view) ?? VIEWS[0];
  const page = Math.max(
    1,
    Math.min(100000, Math.trunc(Number(params.page) || 1)),
  );
  const s = await panelSession();
  const [team, queue, summaryResult, withoutTotal, deliveries, pending] =
    await Promise.all([
      loadTeam(),
      s.db
        .from("followup_queue")
        .select("*", { count: "exact" })
        .eq("company_id", s.company.id)
        .eq("due_bucket", view.key)
        .order("due_at")
        .order("id")
        .range((page - 1) * 20, page * 20 - 1),
      s.db.rpc("cej_summary", { c: s.company.id }),
      s.db
        .from("orders")
        .select("*", { count: "exact", head: true })
        .eq("company_id", s.company.id)
        .neq("order_status", "cancelled")
        .is("total_with_vat", null),
      s.db
        .from("orders")
        .select(
          "id,folio,scheduled_window_start,scheduled_window_end,quantity_m3,customers!order_customer_company(display_name)",
        )
        .eq("company_id", s.company.id)
        .eq("order_status", "scheduled")
        .gte("scheduled_window_end", new Date().toISOString())
        .order("scheduled_window_start")
        .limit(5),
      loadPendingData(s),
    ]);
  if (queue.error || summaryResult.error || withoutTotal.error || deliveries.error)
    throw new Error("read_failed");
  const totals = summaryResult.data as {
    requests: number;
    sales: number;
    sold: number;
    collected: number;
    delivered: number;
    pending_events: number;
  };
  const items = queue.data ?? [];
  const total = queue.count ?? 0;
  const ordersWithoutTotal = withoutTotal.count ?? 0;
  const canConfigure = ["owner", "admin"].includes(s.role);
  const pendingText = `${count(pending.length, "dato pendiente", "datos pendientes")} del propietario`;
  return (
    <>
      <h1>Hoy · {dayLabel(todayIso())}</h1>
      {pending.length > 0 &&
        (canConfigure ? (
          <Link className={styles.note} href="/panel/configuracion">
            {pendingText} › Configuración
          </Link>
        ) : (
          <p className={styles.note}>{pendingText}</p>
        ))}
      {params.done === "1" && (
        <p role="status">Recordatorio completado y guardado.</p>
      )}
      <section aria-labelledby="reminders-title">
        <h2 id="reminders-title">
          Recordatorios ({total})
        </h2>
        <nav className={styles.chips} aria-label="Filtrar recordatorios">
          {VIEWS.map((v) => (
            <Link
              key={v.key}
              className={styles.chip}
              href={`?view=${v.key}`}
              aria-current={v.key === view.key ? "page" : undefined}
            >
              {v.label}
            </Link>
          ))}
        </nav>
        {!items.length && (
          <p className={styles.empty}>
            Sin recordatorios en esta vista. Se actualizan al abrir el panel;
            no envían avisos fuera de sesión.
          </p>
        )}
        <ul className={styles.cards}>
          {items.map((f) => (
            <li key={f.id} className={styles.card}>
              <div className={styles.row}>
                <strong>{f.action}</strong>
                <span
                  className={`${styles.tag} ${view.key === "overdue" ? styles.tagError : view.key === "today" ? styles.tagWarn : ""}`}
                >
                  {view.tag}
                </span>
              </div>
              <p className={styles.muted}>
                <Link href={`/panel/clientes/${f.customer_id}`}>
                  {customerName(f.customer_name)}
                </Link>{" "}
                · {f.project_name ?? "Sin obra"} · {shortDateTime(f.due_at!)}
                {" · "}
                {f.responsible_id === s.userId
                  ? "tú"
                  : (team.find((m) => m.value === f.responsible_id)?.label ??
                    "miembro inactivo")}
              </p>
              {s.role !== "viewer" && (
                <details className={styles.fold}>
                  <summary>Completar</summary>
                  <CommandForm
                    kind="complete_followup"
                    payload={{ id: f.id!, expected_version: f.version! }}
                    fields={[
                      { name: "result", label: "Resultado", required: true },
                      {
                        name: "next_action",
                        label: "Siguiente acción (opcional)",
                      },
                      {
                        name: "next_due_at",
                        label: "Siguiente recordatorio (hora de tu dispositivo)",
                        type: "datetime-local",
                      },
                    ]}
                    destination={`/panel?view=${view.key}&page=${page}&done=1`}
                    label="Completar y guardar siguiente"
                  />
                </details>
              )}
            </li>
          ))}
        </ul>
        {(page > 1 || page * 20 < total) && (
          <nav className={styles.pager} aria-label="Páginas de recordatorios">
            {page > 1 ? (
              <Link href={`?view=${view.key}&page=${page - 1}`}>Anterior</Link>
            ) : (
              <span />
            )}
            <span className={styles.muted}>Página {page}</span>
            {page * 20 < total ? (
              <Link href={`?view=${view.key}&page=${page + 1}`}>Siguiente</Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
      <section aria-labelledby="deliveries-title">
        <h2 id="deliveries-title">Próximas entregas</h2>
        {!deliveries.data?.length && (
          <p className={styles.empty}>Sin entregas programadas.</p>
        )}
        <ul className={styles.cards}>
          {deliveries.data?.map((o) => (
            <li key={o.id}>
              <Link className={styles.tapCard} href={`/panel/pedidos/${o.id}`}>
                <span className={styles.row}>
                  <span className={styles.folio}>{o.folio}</span>
                  <span>
                    {windowLabel(o.scheduled_window_start!, o.scheduled_window_end)}
                  </span>
                </span>
                <span className={styles.muted}>
                  {customerName(o.customers?.display_name)} ·{" "}
                  {o.quantity_m3 ?? "?"} m³
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/panel/agenda">Ver la agenda</Link>
      </section>
      <details className={styles.fold}>
        <summary>Ventas y cobros registrados</summary>
        <p>
          {totals.requests} solicitudes reales · {totals.sales} ventas
          confirmadas
        </p>
        <p>
          Vendido: {money(totals.sold)} · cobrado: {money(totals.collected)} ·
          entregados: {totals.delivered}
          {ordersWithoutTotal > 0 && (
            <>
              {" "}
              · {count(ordersWithoutTotal, "pedido")} sin total (no suman ni se
              estiman)
            </>
          )}
        </p>
        <p>
          {count(totals.pending_events, "intención", "intenciones")} de
          marketing {agree(totals.pending_events, "pendiente", "pendientes")}.
          Registro local no significa envío, aceptación ni atribución.
        </p>
      </details>
    </>
  );
}
