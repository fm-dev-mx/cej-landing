import {
  historicalStatus,
  orderStateText,
  orderStatusLabels,
} from "@/lib/schemas/internal/order-status";
import Link from "next/link";
import { notFound } from "next/navigation";
import { panelSession } from "@/lib/commercial/queries";
import { money, orderAmountLines } from "@/lib/commercial/quote";
import { customerName } from "@/lib/panel/text";
import { PANEL_TZ, windowLabel } from "@/lib/panel/time";
import CommandForm from "@/components/panel/CommandForm";
import styles from "../../panel.module.scss";
const when = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", { timeZone: PANEL_TZ });
const windowText = (start: string, end: string) =>
  `${when(start)} a ${when(end)}`;
/** "de <ventana anterior> a <ventana nueva>" when a history row changed the window. */
function windowChange(h: {
  from_window_start: string | null;
  from_window_end: string | null;
  to_window_start: string | null;
  to_window_end: string | null;
}) {
  if (!h.to_window_start || !h.to_window_end) return "";
  const changed =
    h.from_window_start !== h.to_window_start ||
    h.from_window_end !== h.to_window_end;
  if (!changed) return "";
  const next = windowText(h.to_window_start, h.to_window_end);
  return h.from_window_start && h.from_window_end
    ? ` · ventana anterior: de ${windowText(h.from_window_start, h.from_window_end)} · ventana nueva: de ${next}`
    : ` · ventana: de ${next}`;
}
const volumeText = (v: number | string | null) =>
  v === null || v === ""
    ? "Desconocido"
    : `${Number(v).toLocaleString("es-MX", { maximumFractionDigits: 3 })} m³`;
export default async function OrderDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ return?: string; saved?: string }>;
}) {
  const { id } = await params;
  const search = await searchParams;
  const s = await panelSession();
  const { data: o, error } = await s.db
    .from("orders")
    .select(
      "*,customers!order_customer_company(display_name,primary_phone_norm),projects(name)",
    )
    .eq("id", id)
    .eq("company_id", s.company.id)
    .single();
  if (error || !o) notFound();
  const [payments, history, sale] = await Promise.all([
    s.db
      .from("order_payments")
      .select("*")
      .eq("order_id", id)
      .eq("company_id", s.company.id)
      .order("paid_at"),
    s.db
      .from("order_status_history")
      .select("*")
      .eq("order_id", id)
      .eq("company_id", s.company.id)
      .order("changed_at"),
    s.db
      .from("sale_facts")
      .select("*")
      .eq("order_id", id)
      .eq("company_id", s.company.id)
      .maybeSingle(),
  ]);
  if (payments.error || history.error || sale.error)
    throw new Error("read_failed");
  const back = search.return?.startsWith("/panel/pedidos?")
    ? search.return
    : "/panel/pedidos";
  const payload = { id, expected_version: o.version };
  const pendingIssues = Array.isArray(o.pending_issues)
    ? (o.pending_issues as Array<{ code?: string; message?: string } | string>)
    : [];
  const collected = (payments.data ?? [])
    .filter((p) => !p.voided_at)
    .reduce(
      (a, p) => a + (p.direction === "in" ? 1 : -1) * Number(p.amount_mxn),
      0,
    );
  const phone = o.customers?.primary_phone_norm;
  const canEdit = s.role !== "viewer";
  const status = o.order_status;
  const open = !["completed", "cancelled"].includes(status);
  const scheduleHref = `/panel/pedidos/${id}/reprogramar`;
  return (
    <>
      <Link href={back} aria-label="Volver a los pedidos y filtros">
        ‹ Pedidos
      </Link>
      <div className={styles.topline}>
        <h1>{o.folio}</h1>
        <span className={styles.tag}>{orderStateText(o)}</span>
      </div>
      {search.saved === "schedule" && (
        <p role="status">Entrega programada y guardada.</p>
      )}
      <div className={styles.row}>
        <strong>
          {o.customer_id ? (
            <Link href={`/panel/clientes/${o.customer_id}`}>
              {customerName(o.customers?.display_name)}
            </Link>
          ) : (
            customerName(o.customers?.display_name)
          )}
        </strong>
        {phone && (
          <a className={styles.buttonSecondary} href={`tel:+${phone}`}>
            Llamar
          </a>
        )}
      </div>
      <dl className={styles.facts}>
        <div>
          <dt>Entrega</dt>
          <dd>
            {o.scheduled_window_start
              ? windowLabel(o.scheduled_window_start, o.scheduled_window_end)
              : "Sin programar"}
          </dd>
        </div>
        <div>
          <dt>Volumen</dt>
          <dd>{volumeText(o.quantity_m3)}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>
            {o.total_with_vat === null
              ? "Desconocido"
              : money(Number(o.total_with_vat))}
          </dd>
        </div>
        <div>
          <dt>Cobrado</dt>
          <dd>
            {money(collected)}
            {o.import_source ? " (histórico)" : ""}
          </dd>
        </div>
      </dl>
      <p className={styles.muted}>
        {o.projects?.name ?? "Sin obra"} · {o.delivery_address_text}
      </p>
      {pendingIssues.length > 0 && (
        <div role="status" className={styles.note}>
          <strong>Datos pendientes del pedido (importación):</strong>
          <ul>
            {pendingIssues.map((iss, idx) => (
              <li key={idx}>
                {typeof iss === "string" ? iss : iss.message || iss.code}
              </li>
            ))}
          </ul>
        </div>
      )}
      {canEdit && status === "draft" && !o.import_source && (
        <section className={styles.card} aria-labelledby="confirm-title">
          <h2 id="confirm-title">Confirmar venta</h2>
          <p className={styles.muted}>
            No requiere anticipo. Confirma cuando el cliente aceptó y el equipo
            confirmó el pedido.
          </p>
          <CommandForm
            kind="confirm"
            payload={payload}
            fields={[
              {
                name: "accepted",
                label:
                  "El cliente aceptó esta oferta y el equipo confirma el pedido",
                type: "checkbox",
                required: true,
              },
              {
                name: "accepted_at",
                label: "Fecha de aceptación (hora de tu dispositivo)",
                type: "datetime-local",
                required: true,
              },
              {
                name: "source_channel",
                label: "Canal real del cliente",
                type: "select",
                options: [
                  { value: "phone_call", label: "Llamada" },
                  { value: "chat", label: "Conversación / WhatsApp" },
                  { value: "website", label: "Sitio web" },
                  { value: "physical_store", label: "Presencial" },
                  { value: "other", label: "Otro confirmado" },
                ],
              },
              {
                name: "origin",
                label: "Origen conocido del cliente (opcional)",
              },
            ]}
            label="Confirmar venta"
          />
        </section>
      )}
      {canEdit && ["confirmed", "scheduled"].includes(status) && (
        <Link className={`${styles.button} ${styles.block}`} href={scheduleHref}>
          {o.scheduled_window_start ? "Reprogramar entrega" : "Programar entrega"}
        </Link>
      )}
      {canEdit && status === "in_progress" && (
        <section className={styles.card} aria-labelledby="deliver-title">
          <h2 id="deliver-title">Marcar entregado</h2>
          <CommandForm
            kind="status"
            payload={{ ...payload, status: "completed" }}
            fields={[
              {
                name: "reason",
                label: "Resultado de la entrega",
                required: true,
              },
            ]}
            label="Marcar entregado"
          />
        </section>
      )}
      {canEdit && open && (
        <div className={styles.actions}>
          {status === "scheduled" && (
            <details className={styles.fold}>
              <summary>Cambiar estado</summary>
              <CommandForm
                kind="status"
                payload={payload}
                fields={[
                  {
                    name: "status",
                    label: "Nuevo estado",
                    type: "select",
                    required: true,
                    placeholder: "Elige el nuevo estado",
                    options: [
                      { value: "in_progress", label: "En entrega" },
                      { value: "completed", label: "Entregado" },
                    ],
                  },
                  {
                    name: "reason",
                    label: "Resultado o motivo",
                    required: true,
                  },
                ]}
                label="Guardar estado"
              />
            </details>
          )}
          {o.confirmed_at && (
            <details className={styles.fold}>
              <summary>Registrar cobro</summary>
              <CommandForm
                kind="payment"
                payload={payload}
                fields={[
                  {
                    name: "amount",
                    label: "Importe recibido (MXN)",
                    type: "number",
                    min: 0.01,
                    step: "0.01",
                    required: true,
                  },
                  {
                    name: "kind_payment",
                    label: "Concepto",
                    type: "select",
                    required: true,
                    placeholder: "Elige el concepto",
                    options: [
                      { value: "anticipo", label: "Anticipo" },
                      { value: "abono", label: "Abono" },
                      { value: "liquidacion", label: "Liquidación" },
                    ],
                  },
                  {
                    name: "method",
                    label: "Medio",
                    type: "select",
                    required: true,
                    placeholder: "Elige el medio",
                    options: [
                      { value: "efectivo", label: "Efectivo" },
                      { value: "transferencia", label: "Transferencia" },
                      { value: "deposito", label: "Depósito" },
                      { value: "otro", label: "Otro" },
                    ],
                  },
                  {
                    name: "paid_at",
                    label: "Fecha real (hora de tu dispositivo)",
                    type: "datetime-local",
                    required: true,
                  },
                  { name: "reference", label: "Referencia (opcional)" },
                ]}
                label="Registrar cobro"
              />
            </details>
          )}
        </div>
      )}
      <details className={styles.fold}>
        <summary>Precio e IVA</summary>
        {orderAmountLines(o).map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p>
          Venta:{" "}
          {sale.data
            ? `confirmada ${when(sale.data.occurred_at)}`
            : "sin confirmar"}
          {o.import_source
            ? " · histórico: pagos anteriores y saldo desconocidos"
            : ""}
        </p>
        {o.quote_revision_id && (
          <p>
            Revisión aceptada: {o.quote_revision_id}. El importe se conserva sin
            recalcular.
          </p>
        )}
      </details>
      <details className={styles.fold}>
        <summary>Cobros registrados ({payments.data?.length ?? 0})</summary>
        <ul>
          {payments.data?.map((p) => (
            <li key={p.id}>
              {p.kind} · {money(Number(p.amount_mxn))} · {p.method} ·{" "}
              {p.voided_at ? "anulado" : "registrado"}
            </li>
          ))}
        </ul>
      </details>
      <details className={styles.fold}>
        <summary>Historial ({history.data?.length ?? 0} cambios)</summary>
        <ul>
          {history.data?.map((h) => (
            <li key={h.id}>
              {when(h.changed_at)} ·{" "}
              {h.from_status ? orderStatusLabels[h.from_status] : "Inicio"} →{" "}
              {orderStatusLabels[h.to_status]}
              {windowChange(h)} · {h.reason}
            </li>
          ))}
        </ul>
      </details>
      {/* The database refuses to move a historical order: the workbook has no product. */}
      {canEdit && open && historicalStatus(o) === null && (
        <details className={styles.fold}>
          <summary>Cancelar pedido</summary>
          <CommandForm
            kind="status"
            payload={{ ...payload, status: "cancelled" }}
            fields={[
              {
                name: "reason",
                label: "Motivo de la cancelación",
                required: true,
              },
            ]}
            label="Cancelar pedido"
          />
        </details>
      )}
    </>
  );
}
