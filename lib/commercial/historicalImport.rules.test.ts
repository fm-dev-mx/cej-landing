// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StagedRow } from "./import";
import {
  amountsDigest,
  confirmationPhrase,
  fileSha256,
  foreignRows,
  hundredths,
  profileProblems,
  profileSchema,
  reconcile,
  refusal,
  runImport,
  STAGE_CHUNK,
  summarizeSource,
  targetOf,
  type ImportProfile,
  type ImportStore,
  type Inspection,
  type StoredOrder,
  type StoredRow,
} from "./historicalImport";

const row = (n: number, mapped: Record<string, unknown> = {}, codes: string[] = []): StagedRow => ({
  sheet: "Pedidos",
  sheet_state: "visible",
  row_number: n,
  hidden: false,
  row_hash: `hash-${n}`,
  raw: {},
  mapped: {
    reference: `R-${n}`,
    customer: "Cliente sintético",
    total: 100.5,
    volume: 2,
    ordered_at: "2026-01-02T00:00:00-07:00",
    counts_in_totals: true,
    issue_codes: codes,
    ...mapped,
  },
  issues: codes.map((c) => `mensaje ${c}`),
});
const inspection = (rows: StagedRow[]): Inspection => ({
  file_hash: "f".repeat(64),
  sheets: [{ name: "Pedidos", state: "visible", rowCount: rows.length, columns: ["B: Folio"], examined: true }],
  rows,
});

/** An in-memory database with the rules of `stage` and `cej_promote_import` the importer relies on. */
function fakeStore(failAt?: number) {
  const rows: StoredRow[] = [];
  const orders: StoredOrder[] = [];
  let promotions = 0;
  const store: ImportStore = {
    rows: async () => rows.map((r) => ({ ...r })),
    stage: async (_source, fileHash, incoming) => {
      expect(incoming.length).toBeLessThanOrEqual(STAGE_CHUNK);
      for (const r of incoming)
        if (!rows.some((x) => x.row_hash === r.row_hash))
          rows.push({ id: `id-${r.row_number}`, sheet: r.sheet, row_hash: r.row_hash, file_hash: fileHash, status: "staged", order_id: null });
    },
    promote: async (id) => {
      if (++promotions === failAt) throw new Error("red caída");
      const r = rows.find((x) => x.id === id)!;
      const n = Number(id.slice(3));
      if (n === 13) return "import_conflict";
      r.status = "promoted";
      r.order_id = `order-${n}`;
      orders.push({ id: r.order_id, external_ref: `R-${n}`, import_row_hash: r.row_hash, total_with_vat: "100.50", quantity_m3: 2, ordered_at: "2026-01-02T07:00:00+00:00" });
      return undefined;
    },
  };
  return { store, rows, orders };
}

describe("hundredths", () => {
  it.each([
    [1.005, 101],
    [10.024999999999999, 1002],
    [378.0249999999996, 37802],
    ["12345678.26", 1234567826],
    [7, 700],
    [0, 0],
    [0.1 + 0.2, 30],
    [1e-7, 0],
  ])("rounds %s as Postgres does", (value, cents) => expect(hundredths(value)).toBe(cents));
  it("keeps an unknown amount unknown", () => {
    expect(hundredths(null)).toBeNull();
    expect(hundredths(undefined)).toBeNull();
    expect(hundredths("")).toBeNull();
    expect(hundredths("abc")).toBeNull();
  });
});

describe("where it may write", () => {
  const owner = { interactive: true, agent: false };
  it.each(["127.0.0.1", "localhost", "[::1]"])("accepts %s without confirmation", (host) =>
    expect(refusal(targetOf(host), { interactive: false, agent: true })).toBeUndefined());
  it.each(["ref.supabase.co", "127.0.0.1.example.com", "localhost.example.com", "10.0.0.5", "host.docker.internal"])(
    "refuses %s unless the owner names it",
    (host) => {
      expect(refusal(targetOf(host), owner)).toMatch(/no es local/);
      expect(refusal(targetOf(host), { ...owner, productionHost: "otro.supabase.co" })).toMatch(/no es local/);
      expect(refusal(targetOf(host), { ...owner, productionHost: host })).toBeUndefined();
    },
  );
  it("refuses a remote target without a person at the terminal, or from an agent", () => {
    const remote = targetOf("ref.supabase.co");
    expect(refusal(remote, { productionHost: remote.host, interactive: false, agent: false })).toMatch(/interactiva/);
    expect(refusal(remote, { productionHost: remote.host, interactive: true, agent: true })).toMatch(/agente/);
  });
  it("asks for a phrase that names the target", () =>
    expect(confirmationPhrase("IMPORTAR", targetOf("ref.supabase.co"))).toBe("IMPORTAR EN ref.supabase.co"));
});

describe("source summary and profile", () => {
  const rows = [
    row(1),
    row(2, { total: null }, ["formula_empty"]),
    row(3, { counts_in_totals: false }),
    row(4, { ordered_at: null }, ["date_unparseable"]),
  ];
  const found = inspection(rows);
  const source = summarizeSource(found);
  const bytes = new TextEncoder().encode("libro sintético");
  const profile: ImportProfile = profileSchema.parse({
    sourceName: "x.xlsx",
    sha256: fileSha256(bytes),
    fingerprint: "f".repeat(64),
    mapping: { headerRow: 1, reference: "B", customer: "C", sheets: ["Pedidos"] },
    headers: { Pedidos: { B: "Folio" } },
    expected: {
      read: 4, promotable: 3, pending: 1, blocked: 1,
      active: 2, cancelled: 1, amountsDigest: amountsDigest(bytes, source),
    },
  });

  it("separates pending, blocked and cancelled rows", () => {
    expect(source).toMatchObject({ read: 4, promotable: 3, pending: 1, blocked: 1 });
    expect(source.active).toMatchObject({ orders: 2, total: 10050, withoutTotal: 1 });
    expect(source.cancelled.orders).toBe(1);
    expect(source.blockedByCode).toEqual({ date_unparseable: 1 });
  });
  it("accepts the reviewed file and names each difference otherwise", () => {
    expect(profileProblems(profile, bytes, found, source)).toEqual([]);
    expect(profileProblems(profile, new Uint8Array([1]), found, source)).toHaveLength(2);
    const moved = { ...profile, headers: { Pedidos: { A: "Folio" }, Otra: {} } };
    expect(profileProblems(moved, bytes, found, source)).toHaveLength(2);
    const fewer = summarizeSource(inspection(rows.slice(1)));
    expect(profileProblems(profile, bytes, found, fewer).length).toBeGreaterThan(0);
    const cent = { ...source, active: { ...source.active, total: source.active.total + 1 } };
    expect(profileProblems(profile, bytes, found, cent)).toEqual(["Los totales o volúmenes no son los revisados"]);
  });
  it("keeps the committed profile valid", () => {
    const file = JSON.parse(readFileSync("scripts/imports/registro-cej-captura-2026-11-13.json", "utf8"));
    const p = profileSchema.parse(file);
    expect(p.expected.promotable + p.expected.blocked).toBe(p.expected.read);
    expect(p.expected.active + p.expected.cancelled).toBe(p.expected.promotable);
  });
});

describe("import and reconciliation", () => {
  const rows = Array.from({ length: 450 }, (_, i) => row(i + 100));
  const found = inspection([...rows, row(1, { ordered_at: null }, ["date_unparseable"])]);

  it("stages everything, promotes what it may, and adds nothing when repeated", async () => {
    const db = fakeStore();
    expect(await runImport(db.store, "x.xlsx", found)).toEqual({ stagedBefore: 0, newlyStaged: 451, promoted: 450, already: 0, refused: {} });
    expect(reconcile(found, db.rows, db.orders)).toMatchObject({ staged: 451, promoted: 450, inReview: 1, matches: true });
    expect(await runImport(db.store, "x.xlsx", found)).toMatchObject({ newlyStaged: 0, promoted: 0, already: 450 });
    expect(db.orders).toHaveLength(450);
  });
  it("continues where an interrupted run stopped", async () => {
    const db = fakeStore(200);
    await expect(runImport(db.store, "x.xlsx", found)).rejects.toThrow("red caída");
    expect(await runImport(db.store, "x.xlsx", found)).toMatchObject({ already: 199, promoted: 251 });
    expect(db.orders).toHaveLength(450);
  });
  it("leaves a conflicting row in review and says it does not match", async () => {
    const db = fakeStore();
    const withConflict = inspection([row(12), row(13)]);
    expect(await runImport(db.store, "x.xlsx", withConflict)).toMatchObject({ promoted: 1, refused: { import_conflict: 1 } });
    expect(reconcile(withConflict, db.rows, db.orders)).toMatchObject({ matches: false, mismatches: { missing: 1 } });
  });
  it("writes nothing when the same name already holds another file", async () => {
    const db = fakeStore();
    db.rows.push({ id: "id-9", sheet: "Pedidos", row_hash: "otro", file_hash: "0".repeat(64), status: "staged", order_id: null });
    expect(foreignRows(db.rows, found.file_hash)).toBe(1);
    await expect(runImport(db.store, "x.xlsx", found)).rejects.toThrow(/otro archivo/);
    expect(db.rows).toHaveLength(1);
  });
  it.each([
    ["total", { total_with_vat: "100.51" }],
    ["volume", { quantity_m3: 3 }],
    ["date", { ordered_at: "2026-01-03T07:00:00Z" }],
    ["reference", { external_ref: "otra" }],
  ])("detects a changed %s", async (what, change) => {
    const db = fakeStore();
    const one = inspection([row(5)]);
    await runImport(db.store, "x.xlsx", one);
    expect(reconcile(one, db.rows, [{ ...db.orders[0], ...change }])).toMatchObject({ matches: false, mismatches: { [what]: 1 } });
  });
  it("detects an order no source row explains", async () => {
    const db = fakeStore();
    const one = inspection([row(5)]);
    await runImport(db.store, "x.xlsx", one);
    const extra = { ...db.orders[0], id: "order-x" };
    expect(reconcile(one, db.rows, [...db.orders, extra])).toMatchObject({ matches: false, ordersWithoutSourceRow: 1 });
  });
});
