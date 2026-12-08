// @vitest-environment node
import { it, expect } from "vitest";
import { buildXlsx, type FixtureCell } from "@/tests/helpers/xlsx";
import { inspectWorkbook } from "./import";
it("includes hidden sheets/rows, preserves provenance and is independent of row ordering", async () => {
  const header = ["Referencia", "Cliente", "Teléfono", "Volumen", "Total", "Fecha"];
  const a: FixtureCell[] = ["SYN-1", "Cliente de ensayo", "6561234567", 10, 30000, "2026-11-14T09:00:00-07:00"];
  const b: FixtureCell[] = ["SYN-2", "Otro de ensayo", "+52 6561234567", 14, null, "2026-11-14T10:00:00-07:00"];
  const mapping = {
    headerRow: 1,
    reference: "A",
    customer: "B",
    phone: "C",
    volume: "D",
    total: "E",
    orderedAt: "F",
  };
  const first = await inspectWorkbook(
    buildXlsx([{ name: "Datos", state: "hidden", rows: [header, a, b], hiddenRows: [2] }]),
    mapping,
  );
  expect(first.rows[0]).toMatchObject({
    sheet_state: "hidden",
    hidden: true,
    row_number: 2,
    mapped: { phone: "526561234567", total: 30000 },
  });
  expect(first.rows[1].mapped?.total).toBeNull();
  const second = await inspectWorkbook(
    buildXlsx([{ name: "Datos", state: "hidden", rows: [header, b, a] }]),
    mapping,
  );
  expect(first.rows.map((r) => r.row_hash).sort()).toEqual(
    second.rows.map((r) => r.row_hash).sort(),
  );
});
it("does not infer formula totals, unknown dates, payments or current prices", async () => {
  const result = await inspectWorkbook(
    buildXlsx([
      {
        name: "Datos",
        rows: [
          ["Ref", "Cliente", "Total", "Fecha"],
          ["SYN", "Cliente", { formula: "2*3", result: 6 }, new Date()],
        ],
      },
    ]),
    { headerRow: 1, reference: "A", customer: "B", total: "C", orderedAt: "D" },
  );
  expect(result.rows[0].mapped?.total).toBeNull();
  expect(result.rows[0].issues.length).toBeGreaterThan(0);
  expect(result.rows[0].raw.C).toEqual({ formula: "2*3", result: 6 });
});
