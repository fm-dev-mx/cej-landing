// Minimal read-only reader for .xlsx workbooks (Office Open XML).
// Reads what the order import needs and nothing more: sheet names and visibility, hidden rows,
// cell values, date styles, and formulas with their cached results. It never recalculates.
import { strFromU8, unzipSync } from "fflate";
import { SaxesParser } from "saxes";

export interface XlsxError {
  error: string;
}
export type XlsxScalar = string | number | boolean | Date | XlsxError;
/** A formula keeps the cached result stored by the spreadsheet; `result` is absent when none was saved. */
export interface XlsxFormula {
  formula: string;
  result?: XlsxScalar;
}
export type XlsxValue = XlsxScalar | XlsxFormula;
export interface XlsxRow {
  number: number;
  hidden: boolean;
  /** Non-empty cells keyed by column letter, in column order. */
  cells: Map<string, XlsxValue>;
}
export interface XlsxSheet {
  name: string;
  state: "visible" | "hidden" | "veryHidden";
  rowCount: number;
  columnCount: number;
  rows: XlsxRow[];
}
export interface XlsxLimits {
  maxUncompressedBytes: number;
  maxRows: number;
  maxColumns: number;
  maxCells: number;
}

const LIMIT_ERROR = "workbook_limit";
const INVALID_ERROR = "workbook_invalid";

/** Column letter (A, Z, AA) from a 1-based index. */
export function columnLetter(index: number): string {
  let s = "";
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}
function splitRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,3})(\d+)$/.exec(ref);
  return m ? { col: columnIndex(m[1]), row: Number(m[2]) } : null;
}

// A1 references outside quoted text; not part of a name or a function (LOG10, Sheet1).
const CELL_REF = /(?<![A-Za-z0-9_.$])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g;
/** Moves the relative parts of a shared formula from its anchor cell to another cell. */
export function shiftFormula(formula: string, rows: number, cols: number): string {
  return formula
    .split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(CELL_REF, (_, absCol: string, col: string, absRow: string, row: string) => {
            const c = absCol ? col : columnLetter(columnIndex(col) + cols);
            const r = absRow ? row : String(Number(row) + rows);
            return `${absCol}${c}${absRow}${r}`;
          }),
    )
    .join("");
}

// Built-in number formats that Excel renders as dates or times (ECMA-376 §18.8.30).
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
function isDateFormat(code: string): boolean {
  const bare = code
    .replace(/"[^"]*"|\\.|_.|\*./g, "")
    .replace(/\[(?!h\]|hh\]|m\]|mm\]|s\]|ss\])[^\]]*\]/gi, "");
  return /[dmyhs]/i.test(bare.split(";")[0]);
}
function serialToDate(serial: number, date1904: boolean): Date {
  return new Date(Math.round((serial - 25569 + (date1904 ? 1462 : 0)) * 86400000));
}

interface Tag {
  name: string;
  attributes: Record<string, string | undefined>;
}
function parseXml(
  xml: string,
  on: {
    open?: (tag: Tag, path: string[]) => void;
    text?: (text: string, path: string[]) => void;
    close?: (name: string, path: string[]) => void;
  },
) {
  const parser = new SaxesParser();
  const path: string[] = [];
  // Element names without their prefix: some writers emit <x:row> instead of <row>.
  const local = (name: string) => name.slice(name.indexOf(":") + 1);
  parser.on("opentag", (tag) => {
    const name = local(tag.name);
    path.push(name);
    on.open?.({ name, attributes: tag.attributes as Record<string, string> }, path);
    if (tag.isSelfClosing) {
      on.close?.(name, path);
      path.pop();
    }
  });
  parser.on("closetag", (tag) => {
    if (tag.isSelfClosing) return;
    on.close?.(local(tag.name), path);
    path.pop();
  });
  if (on.text) {
    const text = on.text;
    parser.on("text", (t) => text(t, path));
    parser.on("cdata", (t) => text(t, path));
  }
  parser.write(xml).close();
}

/** Resolves a relationship target against the folder of the part that declares it. */
function resolveTarget(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}
function readRels(files: Record<string, Uint8Array>, part: string) {
  const relsPath = part.replace(/([^/]*)$/, "_rels/$1.rels");
  const rels = new Map<string, { type: string; target: string }>();
  const xml = files[relsPath];
  if (!xml) return rels;
  parseXml(strFromU8(xml), {
    open: (t) => {
      const { Id, Type, Target, TargetMode } = t.attributes;
      if (t.name === "Relationship" && Id && Type && Target && TargetMode !== "External")
        rels.set(Id, { type: Type.split("/").pop() ?? "", target: resolveTarget(part, Target) });
    },
  });
  return rels;
}

function readSharedStrings(xml: Uint8Array | undefined): string[] {
  const strings: string[] = [];
  if (!xml) return strings;
  let current = "";
  parseXml(strFromU8(xml), {
    open: (t) => {
      if (t.name === "si") current = "";
    },
    // Rich text runs are joined; phonetic hints (rPh) are not part of the text.
    text: (text, path) => {
      if (path.at(-1) === "t" && !path.includes("rPh")) current += text;
    },
    close: (name) => {
      if (name === "si") strings.push(current);
    },
  });
  return strings;
}

function readDateStyles(xml: Uint8Array | undefined): boolean[] {
  const dateStyles: boolean[] = [];
  if (!xml) return dateStyles;
  const custom = new Map<number, string>();
  parseXml(strFromU8(xml), {
    open: (t, path) => {
      if (t.name === "numFmt")
        custom.set(Number(t.attributes.numFmtId), t.attributes.formatCode ?? "");
      else if (t.name === "xf" && path.at(-2) === "cellXfs") {
        const id = Number(t.attributes.numFmtId ?? 0);
        const code = custom.get(id);
        dateStyles.push(code === undefined ? DATE_FORMAT_IDS.has(id) : isDateFormat(code));
      }
    },
  });
  return dateStyles;
}

interface SheetContext {
  shared: string[];
  dateStyles: boolean[];
  date1904: boolean;
  limits: XlsxLimits;
  cellBudget: { used: number };
}

function readSheet(xml: Uint8Array, name: string, state: XlsxSheet["state"], ctx: SheetContext): XlsxSheet {
  const rows = new Map<number, XlsxRow>();
  const hiddenRows = new Set<number>();
  const merges: string[] = [];
  const sharedFormulas = new Map<string, { formula: string; col: number; row: number }>();
  let rowCount = 0,
    columnCount = 0,
    rowNumber = 0,
    col = 0;
  let inRow = false;
  let cell: { type: string; style: number; value: string; inline: string; formula?: string; sharedId?: string; isShared: boolean } | null = null;

  const put = (target: XlsxRow, column: number, value: XlsxValue) => {
    if (++ctx.cellBudget.used > ctx.limits.maxCells) throw new Error(LIMIT_ERROR);
    target.cells.set(columnLetter(column), value);
    rowCount = Math.max(rowCount, target.number);
    columnCount = Math.max(columnCount, column);
    if (rowCount > ctx.limits.maxRows || columnCount > ctx.limits.maxColumns) throw new Error(LIMIT_ERROR);
  };
  const rowAt = (n: number) => {
    let r = rows.get(n);
    if (!r) rows.set(n, (r = { number: n, hidden: hiddenRows.has(n), cells: new Map() }));
    return r;
  };
  const finishCell = () => {
    if (!cell || !inRow) return;
    const { type, value } = cell;
    const hasValue = value !== "" || (type === "inlineStr" && cell.inline !== "");
    let scalar: XlsxScalar | undefined;
    if (hasValue) {
      if (type === "s") scalar = ctx.shared[Number(value)] ?? "";
      else if (type === "inlineStr") scalar = cell.inline;
      else if (type === "str") scalar = value;
      else if (type === "b") scalar = value === "1" || value === "true";
      else if (type === "e") scalar = { error: value };
      else if (type === "d") scalar = new Date(value);
      else {
        const n = Number(value);
        scalar = ctx.dateStyles[cell.style] && Number.isFinite(n) ? serialToDate(n, ctx.date1904) : n;
      }
    }
    let formula = cell.formula;
    if (cell.isShared && cell.sharedId !== undefined) {
      const anchor = sharedFormulas.get(cell.sharedId);
      if (formula) sharedFormulas.set(cell.sharedId, { formula, col, row: rowNumber });
      else if (anchor) formula = shiftFormula(anchor.formula, rowNumber - anchor.row, col - anchor.col);
    }
    const value_: XlsxValue | undefined =
      formula !== undefined ? (scalar === undefined ? { formula } : { formula, result: scalar }) : scalar;
    if (value_ !== undefined) put(rowAt(rowNumber), col, value_);
  };

  parseXml(strFromU8(xml), {
    open: (t) => {
      const a = t.attributes;
      if (t.name === "row") {
        const n = Number(a.r);
        rowNumber = Number.isInteger(n) && n > rowNumber ? n : rowNumber + 1;
        // Rows are created only when a cell lands in them, but a row past the limit fails even if empty.
        if (rowNumber > ctx.limits.maxRows) throw new Error(LIMIT_ERROR);
        col = 0;
        inRow = true;
        if (a.hidden === "1" || a.hidden === "true") hiddenRows.add(rowNumber);
      } else if (t.name === "c") {
        const ref = a.r ? splitRef(a.r) : null;
        col = ref ? ref.col : col + 1;
        cell = { type: a.t ?? "n", style: Number(a.s ?? 0), value: "", inline: "", isShared: false };
      } else if (t.name === "f" && cell) {
        cell.formula = "";
        if (a.t === "shared") {
          cell.isShared = true;
          cell.sharedId = a.si;
        }
      } else if (t.name === "mergeCell" && a.ref) merges.push(a.ref);
    },
    text: (text, path) => {
      if (!cell) return;
      const tag = path.at(-1);
      if (tag === "v") cell.value += text;
      else if (tag === "f") cell.formula = (cell.formula ?? "") + text;
      else if (tag === "t" && path.includes("is") && !path.includes("rPh")) cell.inline += text;
    },
    close: (tagName) => {
      if (tagName === "f" && cell?.isShared && cell.formula === "") cell.formula = undefined;
      else if (tagName === "c") {
        finishCell();
        cell = null;
      } else if (tagName === "row") inRow = false;
    },
  });
  // A merged range shows its top-left value in every cell of the range, as Excel displays it.
  for (const ref of merges) {
    const [from, to] = ref.split(":").map(splitRef);
    if (!from || !to) continue;
    const value = rows.get(from.row)?.cells.get(columnLetter(from.col));
    if (value === undefined) continue;
    for (let r = from.row; r <= to.row; r++)
      for (let c = from.col; c <= to.col; c++) {
        const target = rowAt(r);
        if (!target.cells.has(columnLetter(c))) put(target, c, value);
      }
  }
  return {
    name,
    state,
    rowCount,
    columnCount,
    rows: [...rows.values()].filter((r) => r.cells.size).sort((a, b) => a.number - b.number),
  };
}

/**
 * Reads every worksheet of an .xlsx file. Throws `workbook_limit` when a limit is exceeded and
 * `workbook_invalid` for anything that is not a readable workbook.
 */
export function readXlsx(bytes: Uint8Array, limits: XlsxLimits): XlsxSheet[] {
  try {
    return readParts(bytes, limits);
  } catch (e) {
    if (e instanceof Error && (e.message === LIMIT_ERROR || e.message === INVALID_ERROR)) throw e;
    throw new Error(INVALID_ERROR);
  }
}
function readParts(bytes: Uint8Array, limits: XlsxLimits): XlsxSheet[] {
  let uncompressed = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!f.name.endsWith(".xml") && !f.name.endsWith(".rels")) return false;
      uncompressed += f.originalSize;
      if (uncompressed > limits.maxUncompressedBytes) throw new Error(LIMIT_ERROR);
      return true;
    },
  });
  const root = readRels(files, "");
  const workbookPath = [...root.values()].find((r) => r.type === "officeDocument")?.target ?? "xl/workbook.xml";
  const workbookXml = files[workbookPath];
  if (!workbookXml) throw new Error(INVALID_ERROR);
  const rels = readRels(files, workbookPath);
  const partOf = (type: string) => [...rels.values()].find((r) => r.type === type)?.target;
  const sheetRefs: { name: string; state: XlsxSheet["state"]; target?: string }[] = [];
  let date1904 = false;
  parseXml(strFromU8(workbookXml), {
    open: (t) => {
      const a = t.attributes;
      if (t.name === "workbookPr") date1904 = a.date1904 === "1" || a.date1904 === "true";
      else if (t.name === "sheet") {
        const rel = rels.get(a["r:id"] ?? "");
        sheetRefs.push({
          name: a.name ?? "",
          state: a.state === "hidden" || a.state === "veryHidden" ? a.state : "visible",
          // Chart and dialog sheets have no cells; they are not part of the import.
          target: rel?.type === "worksheet" ? rel.target : undefined,
        });
      }
    },
  });
  const sharedPath = partOf("sharedStrings");
  const stylesPath = partOf("styles");
  const ctx: SheetContext = {
    shared: readSharedStrings(sharedPath ? files[sharedPath] : undefined),
    dateStyles: readDateStyles(stylesPath ? files[stylesPath] : undefined),
    date1904,
    limits,
    cellBudget: { used: 0 },
  };
  return sheetRefs.flatMap((s) => {
    const xml = s.target ? files[s.target] : undefined;
    return xml ? [readSheet(xml, s.name, s.state, ctx)] : [];
  });
}
