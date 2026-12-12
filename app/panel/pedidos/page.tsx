import { orderStatusLabels } from "@/lib/schemas/internal/order-status";
import Link from "next/link";
import { redirect } from "next/navigation";
import { listOrders, panelSession } from "@/lib/commercial/queries";
import { money } from "@/lib/commercial/quote";
import { agree, count, customerName } from "@/lib/panel/text";
import { windowLabel } from "@/lib/panel/time";
import styles from "../panel.module.scss";

const STATUS_CHIPS = [
  { value: "", label: "Todos" },
  { value: "confirmed", label: "Por programar" },
  { value: "scheduled", label: "Programados" },
  { value: "in_progress", label: "En entrega" },
  { value: "draft", label: "Borrador" },
  { value: "completed", label: "Entregados" },
  { value: "cancelled", label: "Cancelados" },
];

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { enter, ...params } = await searchParams;
  const { orders, total, page } = await listOrders(params);
  const back = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] =>
      Boolean(entry[1]),
    ),
  ).toString();
  const detailHref = (id: string) =>
    `/panel/pedidos/${id}?return=${encodeURIComponent(`/panel/pedidos?${back}#order-${id}`)}`;
  // Enter in the search box with exactly one match opens it; links and paging never do.
  if (enter === "1" && params.q && total === 1 && orders[0])
    redirect(detailHref(orders[0].id));
  const s = await panelSession();
  const projectIds = [
    ...new Set(orders.map((o) => o.project_id).filter(Boolean)),
  ] as string[];
  const projects = projectIds.length
    ? await s.db
        .from("projects")
        .select("id,name")
        .eq("company_id", s.company.id)
        .in("id", projectIds)
    : { data: [], error: null };
  if (projects.error) throw new Error("read_failed");
  const projectName = (id: string | null) =>
    projects.data?.find((p) => p.id === id)?.name;
  const hrefWith = (changes: Record<string, string>) => {
    const p = new URLSearchParams(back);
    p.delete("page");
    for (const [k, v] of Object.entries(changes))
      if (v) p.set(k, v);
      else p.delete(k);
    const qs = p.toString();
    return `/panel/pedidos${qs ? `?${qs}` : ""}`;
  };
  const status = params.status ?? "";
  return (
    <>
      <h1>Pedidos</h1>
      <form className={styles.search} role="search">
        <input type="hidden" name="enter" value="1" />
        {status && <input type="hidden" name="status" value={status} />}
        <label>
          <span className={styles.visuallyHidden}>
            Buscar por folio actual/anterior, cliente o teléfono
          </span>
          <input
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="Folio, cliente o teléfono"
            enterKeyHint="search"
          />
        </label>
        <button>Buscar</button>
      </form>
      <nav
        className={`${styles.chips} ${styles.chipsScroll}`}
        aria-label="Filtrar por estado"
      >
        {STATUS_CHIPS.map((c) => (
          <Link
            key={c.value || "all"}
            className={styles.chip}
            href={hrefWith({ status: c.value })}
            aria-current={c.value === status ? "page" : undefined}
          >
            {c.label}
          </Link>
        ))}
      </nav>
      <p className={styles.muted} role="status">
        {count(total, "pedido")} {agree(total, "coincide", "coinciden")}
        {params.q ? ` con «${params.q}»` : ""}
        {total > 20 && ` · página ${page} de ${Math.ceil(total / 20)}`}
      </p>
      <ul className={styles.cards}>
        {orders.map((o) => (
          <li key={o.id} id={`order-${o.id}`}>
            <Link className={styles.tapCard} href={detailHref(o.id)}>
              <span className={styles.row}>
                <span className={styles.folio}>{o.folio}</span>
                <span className={styles.tag}>
                  {orderStatusLabels[o.order_status]}
                </span>
              </span>
              <span className={styles.strong}>
                {customerName(o.customers?.display_name)}
              </span>
              <span className={styles.muted}>
                {[
                  projectName(o.project_id),
                  `${o.quantity_m3 ?? "Sin volumen"} m³`,
                  o.total_with_vat === null
                    ? "total desconocido"
                    : money(Number(o.total_with_vat)),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className={styles.muted}>
                {o.scheduled_window_start
                  ? `Entrega ${windowLabel(o.scheduled_window_start, o.scheduled_window_end)}`
                  : "Entrega sin programar"}
                {o.customers?.primary_phone_norm
                  ? ` · ${o.customers.primary_phone_norm}`
                  : ""}
                {o.legacy_folio_raw ? ` · folio anterior ${o.legacy_folio_raw}` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {!orders.length && (
        <p className={styles.empty}>No hay pedidos con estos filtros.</p>
      )}
      {(page > 1 || page * 20 < total) && (
        <nav className={styles.pager} aria-label="Páginas">
          {page > 1 ? (
            <Link href={hrefWith({ page: String(page - 1) })}>
              Anterior
            </Link>
          ) : (
            <span />
          )}
          {page * 20 < total ? (
            <Link href={hrefWith({ page: String(page + 1) })}>
              Siguiente
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </>
  );
}
