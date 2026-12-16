import type { Database } from "@/types/database";
// Transitions are enforced once by the database command, never by a second client state machine.
export const orderStatusLabels: Record<
  Database["public"]["Enums"]["order_status_enum"],
  string
> = {
  draft: "Borrador",
  confirmed: "Confirmado",
  scheduled: "Programado",
  in_progress: "En entrega",
  completed: "Entregado",
  cancelled: "Cancelado",
};
/** Workbook status of an imported order nobody has moved yet; null for any other order. */
export function historicalStatus(order: {
  order_status: Database["public"]["Enums"]["order_status_enum"];
  import_source: string | null;
  pricing_snapshot_json: unknown;
}): string | null {
  if (order.order_status !== "draft" || !order.import_source) return null;
  const snapshot = order.pricing_snapshot_json as {
    original_values?: { source_status?: unknown };
  } | null;
  const status = snapshot?.original_values?.source_status;
  return (typeof status === "string" && status.trim()) || "Sin estado";
}
/** Tag shown for an order. Keep the mapping in step with the SQL function cej_order_state. */
export function orderStateText(
  order: Parameters<typeof historicalStatus>[0],
): string {
  const source = historicalStatus(order);
  if (source === null) return orderStatusLabels[order.order_status];
  return `${source === "cancelled" ? orderStatusLabels.cancelled : source} · histórico`;
}
export const paymentStatusLabels: Record<
  Database["public"]["Enums"]["payment_status_enum"],
  string
> = {
  pending: "Pendiente",
  partial: "Parcial",
  paid: "Liquidado",
  overpaid: "Excedente",
};
export const roleLabels: Record<string, string> = {
  owner: "Propietario",
  admin: "Administrador",
  operator: "Operador",
  viewer: "Consulta",
};
