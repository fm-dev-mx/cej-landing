import Link from "next/link";
import { notFound } from "next/navigation";
import { panelSession } from "@/lib/commercial/queries";
import { customerName } from "@/lib/panel/text";
import { windowLabel } from "@/lib/panel/time";
import ScheduleForm from "@/components/panel/ScheduleForm";
import styles from "../../../panel.module.scss";

export default async function ReschedulePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const s = await panelSession();
  const { data: o, error } = await s.db
    .from("orders")
    .select(
      "id,folio,version,order_status,quantity_m3,scheduled_window_start,scheduled_window_end,customers!order_customer_company(display_name)",
    )
    .eq("id", id)
    .eq("company_id", s.company.id)
    .single();
  if (error || !o) notFound();
  const title = o.scheduled_window_start
    ? "Reprogramar entrega"
    : "Programar entrega";
  return (
    <>
      <Link href={`/panel/pedidos/${id}`}>‹ {o.folio}</Link>
      <h1>{title}</h1>
      <p className={styles.muted}>
        {customerName(o.customers?.display_name)} · {o.quantity_m3 ?? "?"} m³ ·
        ahora:{" "}
        {o.scheduled_window_start
          ? windowLabel(o.scheduled_window_start, o.scheduled_window_end)
          : "sin programar"}
      </p>
      {s.role === "viewer" ? (
        <p role="alert">Tu rol no permite programar entregas.</p>
      ) : ["confirmed", "scheduled"].includes(o.order_status) ? (
        <ScheduleForm
          id={o.id}
          version={o.version}
          currentStart={o.scheduled_window_start}
          currentEnd={o.scheduled_window_end}
        />
      ) : (
        <p role="alert">
          Solo se programan pedidos confirmados o ya programados.
        </p>
      )}
    </>
  );
}
