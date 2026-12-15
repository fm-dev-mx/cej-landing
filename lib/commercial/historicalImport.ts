import { createHash } from "node:crypto";
import { z } from "zod";
import { hasBlockingIssue, type inspectWorkbook, type StagedRow } from "./import";

// Rules of the one-off historical import (scripts/import-history.mjs). Everything reported from
// here is an aggregate: no names, phones, addresses or references ever reach the output.

const column = z.string().regex(/^[A-Z]{1,2}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const sha = z.string().regex(/^[0-9a-f]{64}$/);

/** A reviewed import: one exact file, how its columns are read and what must come out of it. */
export const profileSchema = z.strictObject({
  sourceName: z.string().min(1),
  sha256: sha,
  fingerprint: sha,
  mapping: z.strictObject({
    headerRow: z.number().int().positive(),
    reference: column,
    customer: column,
    phone: column.optional(),
    volume: column.optional(),
    total: column.optional(),
    orderedAt: column.optional(),
    address: column.optional(),
    sheets: z.array(z.string().min(1)).min(1),
    cachedFormulaColumns: z.array(column).optional(),
    dateOnlyTimeZone: z.string().optional(),
    orderedAtRange: z.strictObject({ from: day, to: day }).optional(),
    status: column.optional(),
    cancelledValues: z.array(z.string()).optional(),
    lineKind: column.optional(),
    extraValues: z.array(z.string()).optional(),
    groupByReference: z.boolean().optional(),
    vatIncludedRate: z.number().min(0).max(1).optional(),
  }),
  headers: z.record(z.string(), z.record(column, z.string())),
  expected: z.strictObject({
    read: z.number().int(),
    promotable: z.number().int(),
    pending: z.number().int(),
    blocked: z.number().int(),
    active: z.number().int(),
    cancelled: z.number().int(),
    amountsDigest: sha,
  }),
});
export type ImportProfile = z.infer<typeof profileSchema>;

export const fileSha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Whole cents (or hundredths of m³), rounded on the decimal text as Postgres `round(x, 2)` does.
 * Multiplying by 100 would turn 10.024999999999999 into 1002.5 and gain a cent.
 */
export function hundredths(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const parts = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(n));
  if (!parts) return Math.round(n * 100); // exponent notation: below 0.000001 or beyond 1e21
  const [, sign, whole, fraction = ""] = parts;
  const digits = fraction.padEnd(3, "0");
  const cents = Number(whole) * 100 + Number(digits.slice(0, 2)) + (digits[2] >= "5" ? 1 : 0);
  return sign && cents ? -cents : cents;
}
export const decimal = (cents: number) => (cents / 100).toFixed(2);

export type Target = { host: string; local: boolean };
/** Only a loopback address counts as local; everything else needs the owner. */
export function targetOf(host: string): Target {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  return { host: name, local: name === "127.0.0.1" || name === "localhost" || name === "::1" };
}
/** Why a write to `target` must not start, or undefined when it may (after the typed phrase, if remote). */
export function refusal(
  target: Target,
  given: { productionHost?: string; interactive: boolean; agent: boolean },
): string | undefined {
  if (target.local)
    return given.productionHost ? "--production-host no aplica a un destino local." : undefined;
  if (given.agent)
    return `El destino ${target.host} no es local y esta terminal es de un agente: solo el dueño lo ejecuta, en su propia PowerShell.`;
  if (targetOf(given.productionHost ?? "").host !== target.host)
    return `El destino ${target.host} no es local. Solo el dueño puede autorizarlo, con --production-host=${target.host}.`;
  if (!given.interactive)
    return "Un destino no local exige que el dueño escriba la confirmación en una terminal interactiva.";
  return undefined;
}
export const confirmationPhrase = (verb: "IMPORTAR" | "DESHACER", target: Target) => `${verb} EN ${target.host}`;

export type Inspection = Awaited<ReturnType<typeof inspectWorkbook>>;
type Mapped = {
  reference: string;
  total?: number | null;
  volume?: number | null;
  ordered_at: string;
  counts_in_totals?: boolean;
  issue_codes?: string[];
};
const mappedOf = (row: StagedRow) => row.mapped as unknown as Mapped;
export const isPromotable = (row: StagedRow) => !hasBlockingIssue(row);

export type Sums = { orders: number; total: number; volume: number; withoutTotal: number; withoutVolume: number };
const emptySums = (): Sums => ({ orders: 0, total: 0, volume: 0, withoutTotal: 0, withoutVolume: 0 });
function add(sums: Sums, total: number | null, volume: number | null) {
  sums.orders++;
  if (total === null) sums.withoutTotal++;
  else sums.total += total;
  if (volume === null) sums.withoutVolume++;
  else sums.volume += volume;
}

export function summarizeSource(inspection: Inspection) {
  const promotable = inspection.rows.filter(isPromotable);
  const active = emptySums();
  const cancelled = emptySums();
  for (const row of promotable) {
    const m = mappedOf(row);
    add(m.counts_in_totals === false ? cancelled : active, hundredths(m.total), hundredths(m.volume));
  }
  const pendingByCode: Record<string, number> = {};
  const blockedByCode: Record<string, number> = {};
  for (const row of inspection.rows) {
    const bucket = isPromotable(row) ? pendingByCode : blockedByCode;
    for (const code of new Set(mappedOf(row)?.issue_codes ?? [])) bucket[code] = (bucket[code] ?? 0) + 1;
  }
  return {
    read: inspection.rows.length,
    hiddenRows: inspection.rows.filter((r) => r.hidden).length,
    promotable: promotable.length,
    pending: promotable.filter((r) => r.issues.length > 0).length,
    blocked: inspection.rows.length - promotable.length,
    pendingByCode,
    blockedByCode,
    active,
    cancelled,
  };
}
export type SourceSummary = ReturnType<typeof summarizeSource>;

/**
 * Pins the reviewed totals without publishing them: this repository is public. The workbook itself is
 * part of the digest, so nobody can recover the amounts by trying values without having the file.
 */
export function amountsDigest(bytes: Uint8Array, source: SourceSummary): string {
  const amounts = [source.active, source.cancelled].map((s) => [s.total, s.volume, s.withoutTotal, s.withoutVolume]);
  return createHash("sha256").update(bytes).update(JSON.stringify(amounts)).digest("hex");
}

/** Everything that differs between the reviewed profile and the file on disk. Empty means go. */
export function profileProblems(
  profile: ImportProfile,
  bytes: Uint8Array,
  inspection: Inspection,
  source: SourceSummary,
): string[] {
  const out: string[] = [];
  const differs = (what: string, expected: unknown, got: unknown) => {
    if (expected !== got) out.push(`${what}: se esperaba ${String(expected)} y salió ${String(got)}`);
  };
  differs("SHA-256 del archivo", profile.sha256, fileSha256(bytes));
  differs("Huella del importador", profile.fingerprint, inspection.file_hash);
  for (const [name, columns] of Object.entries(profile.headers)) {
    const sheet = inspection.sheets.find((s) => s.name === name);
    if (!sheet) {
      out.push(`Falta la hoja ${name}`);
      continue;
    }
    for (const [letter, title] of Object.entries(columns))
      if (!sheet.columns.includes(`${letter}: ${title}`))
        out.push(`Hoja ${name}: la columna ${letter} ya no es «${title}»`);
  }
  for (const key of ["read", "promotable", "pending", "blocked"] as const)
    differs(`Filas (${key})`, profile.expected[key], source[key]);
  for (const key of ["active", "cancelled"] as const)
    differs(`Pedidos (${key})`, profile.expected[key], source[key].orders);
  if (profile.expected.amountsDigest !== amountsDigest(bytes, source))
    out.push("Los totales o volúmenes no son los revisados");
  return out;
}

export type StoredRow = {
  id: string;
  sheet: string;
  row_hash: string;
  file_hash: string;
  status: string;
  order_id: string | null;
};
export type StoredOrder = {
  id: string;
  external_ref: string | null;
  import_row_hash: string | null;
  total_with_vat: number | string | null;
  quantity_m3: number | string | null;
  ordered_at: string;
};

/** Section B of docs/cutover-package.md: each promotable source row against the order it became. */
export function reconcile(inspection: Inspection, stored: StoredRow[], orders: StoredOrder[]) {
  const key = (r: { sheet: string; row_hash: string }) => `${r.sheet}:${r.row_hash}`;
  const rowByKey = new Map(stored.map((r) => [key(r), r]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const active = emptySums();
  const cancelled = emptySums();
  const mismatches = { missing: 0, reference: 0, total: 0, volume: 0, date: 0 };
  const matched = new Set<string>();
  for (const row of inspection.rows.filter(isPromotable)) {
    const m = mappedOf(row);
    const orderId = rowByKey.get(key(row))?.order_id;
    const order = orderId ? orderById.get(orderId) : undefined;
    if (!order) {
      mismatches.missing++;
      continue;
    }
    matched.add(order.id);
    const total = hundredths(order.total_with_vat);
    const volume = hundredths(order.quantity_m3);
    add(m.counts_in_totals === false ? cancelled : active, total, volume);
    if (order.external_ref !== m.reference) mismatches.reference++;
    if (total !== hundredths(m.total)) mismatches.total++;
    if (volume !== hundredths(m.volume)) mismatches.volume++;
    if (Date.parse(order.ordered_at) !== Date.parse(m.ordered_at)) mismatches.date++;
  }
  const known = new Set(inspection.rows.map(key));
  const unknownRows = stored.filter((r) => !known.has(key(r))).length;
  return {
    staged: stored.length,
    promoted: stored.filter((r) => r.status === "promoted").length,
    inReview: stored.filter((r) => r.status === "staged").length,
    active,
    cancelled,
    mismatches,
    unknownRows,
    ordersWithoutSourceRow: orders.filter((o) => !matched.has(o.id)).length,
    matches:
      Object.values(mismatches).every((n) => n === 0) &&
      unknownRows === 0 &&
      orders.length === matched.size,
  };
}

/** The parts of the database the importer touches, so the flow can be tested without one. */
export interface ImportStore {
  rows(sourceName: string): Promise<StoredRow[]>;
  stage(sourceName: string, fileHash: string, rows: StagedRow[]): Promise<void>;
  /** Resolves with the refusal code when the database keeps the row in review; throws on anything else. */
  promote(id: string, rowHash: string): Promise<string | undefined>;
}

export const STAGE_CHUNK = 200;

/** Same file name with other content already staged: the undo could not tell the two apart. */
export function foreignRows(stored: StoredRow[], fileHash: string): number {
  return stored.filter((r) => r.file_hash !== fileHash).length;
}

/**
 * Stages every row and promotes the promotable ones, one at a time: matching customers by phone has
 * no lock in the database. Stopping halfway is safe, a second run continues where it stopped.
 */
export async function runImport(
  store: ImportStore,
  sourceName: string,
  inspection: Inspection,
  progress: (done: number, of: number) => void = () => {},
) {
  const before = await store.rows(sourceName);
  if (foreignRows(before, inspection.file_hash))
    throw new Error("El destino ya tiene filas de otro archivo con este mismo nombre; no se escribió nada.");
  for (let i = 0; i < inspection.rows.length; i += STAGE_CHUNK)
    await store.stage(sourceName, inspection.file_hash, inspection.rows.slice(i, i + STAGE_CHUNK));
  const stored = new Map((await store.rows(sourceName)).map((r) => [`${r.sheet}:${r.row_hash}`, r]));
  const promotable = inspection.rows.filter(isPromotable);
  const refused: Record<string, number> = {};
  let promoted = 0;
  let already = 0;
  for (const [i, row] of promotable.entries()) {
    const target = stored.get(`${row.sheet}:${row.row_hash}`);
    if (!target) throw new Error("Una fila examinada no quedó en el área de revisión.");
    if (target.status === "promoted") already++;
    else {
      const code = await store.promote(target.id, row.row_hash);
      if (code) refused[code] = (refused[code] ?? 0) + 1;
      else promoted++;
    }
    progress(i + 1, promotable.length);
  }
  return { stagedBefore: before.length, newlyStaged: stored.size - before.length, promoted, already, refused };
}
