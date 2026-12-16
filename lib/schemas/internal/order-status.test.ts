import { describe, expect, it } from "vitest";
import { historicalStatus, orderStateText } from "./order-status";

const order = (over: object = {}) => ({
  order_status: "draft" as const,
  import_source: "libro.xlsx",
  pricing_snapshot_json: {},
  ...over,
});
const source = (source_status: string | null) => ({
  pricing_snapshot_json: { original_values: { source_status } },
});

describe("orderStateText", () => {
  it.each([
    ["Finalizado", "Finalizado · histórico"],
    ["cancelled", "Cancelado · histórico"],
    ["Pendiente de Anticipo", "Pendiente de Anticipo · histórico"],
    [null, "Sin estado · histórico"],
  ])("shows the workbook status %s", (status, text) => {
    expect(orderStateText(order(source(status)))).toBe(text);
  });
  it("shows the order's own status when it was not imported or has moved", () => {
    expect(orderStateText(order({ import_source: null }))).toBe("Borrador");
    expect(
      orderStateText(
        order({ ...source("Finalizado"), order_status: "confirmed" }),
      ),
    ).toBe("Confirmado");
    expect(historicalStatus(order({ import_source: null }))).toBeNull();
  });
});
