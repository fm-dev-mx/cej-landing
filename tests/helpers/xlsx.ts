// Test-only writer of minimal .xlsx files, so import tests build real workbooks without a library.
import { strToU8, zipSync } from "fflate";

export type FixtureCell =
  | string
  | number
  | boolean
  | Date
  | null
  | undefined
  | { formula: string; result?: string | number | Date };
export interface FixtureSheet {
  name: string;
  state?: "hidden" | "veryHidden";
  rows: FixtureCell[][];
  hiddenRows?: number[];
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const col = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const serial = (d: Date) => d.getTime() / 86400000 + 25569;
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function cellXml(ref: string, v: FixtureCell, shared: string[]): string {
  if (v === null || v === undefined) return "";
  const value = (x: string | number | Date) =>
    x instanceof Date
      ? { attrs: ' s="1"', v: String(serial(x)) }
      : typeof x === "number"
        ? { attrs: "", v: String(x) }
        : { attrs: ' t="str"', v: esc(x) };
  if (typeof v === "object" && !(v instanceof Date)) {
    const r = v.result === undefined ? { attrs: "", v: "" } : value(v.result);
    return `<c r="${ref}"${r.attrs}><f>${esc(v.formula)}</f>${r.v ? `<v>${r.v}</v>` : ""}</c>`;
  }
  if (typeof v === "string") {
    shared.push(v);
    return `<c r="${ref}" t="s"><v>${shared.length - 1}</v></c>`;
  }
  if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
  const x = value(v);
  return `<c r="${ref}"${x.attrs}><v>${x.v}</v></c>`;
}

/** Builds an .xlsx file; strings go to the shared string table and dates use a date style. */
export function buildXlsx(sheets: FixtureSheet[]): Uint8Array {
  const shared: string[] = [];
  const files: Record<string, Uint8Array> = {};
  sheets.forEach((sheet, i) => {
    const rows = sheet.rows
      .map((cells, r) => {
        const n = r + 1;
        const hidden = sheet.hiddenRows?.includes(n) ? ' hidden="1"' : "";
        return `<row r="${n}"${hidden}>${cells.map((v, c) => cellXml(`${col(c)}${n}`, v, shared)).join("")}</row>`;
      })
      .join("");
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`);
  });
  const sheetTags = sheets
    .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`)
    .join("");
  files["xl/workbook.xml"] = strToU8(`<workbook ${NS} xmlns:r="${REL}"><sheets>${sheetTags}</sheets></workbook>`);
  const n = sheets.length;
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join("")}<Relationship Id="rId${n + 1}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId${n + 2}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  files["xl/sharedStrings.xml"] = strToU8(`<sst ${NS}>${shared.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`);
  files["xl/styles.xml"] = strToU8(`<styleSheet ${NS}><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`);
  files["_rels/.rels"] = strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  return zipSync(files);
}

/** Zips raw parts as given, for reader tests that need exact XML. */
export const zipParts = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
