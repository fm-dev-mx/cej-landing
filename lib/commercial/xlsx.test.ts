// @vitest-environment node
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { zipParts } from "@/tests/helpers/xlsx";
import { columnLetter, readXlsx, shiftFormula } from "./xlsx";

const LIMITS = { maxUncompressedBytes: 1024 * 1024, maxRows: 100, maxColumns: 20, maxCells: 1000 };
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';

/** A workbook whose parts are written by hand, to test the reader on exact XML. */
function workbook(opts: {
  sheets: { name: string; state?: string; xml: string; type?: string }[];
  shared?: string;
  styles?: string;
  date1904?: boolean;
}) {
  const parts: Record<string, string> = {
    "_rels/.rels": `<Relationships ${PKG}><Relationship Id="r1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${NS} xmlns:r="${REL}">${opts.date1904 ? '<workbookPr date1904="1"/>' : ""}<sheets>${opts.sheets
      .map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="s${i}"/>`)
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships ${PKG}>${opts.sheets
      .map((s, i) => `<Relationship Id="s${i}" Type="${REL}/${s.type ?? "worksheet"}" Target="/xl/worksheets/sheet${i}.xml"/>`)
      .join("")}<Relationship Id="ss" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="st" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst ${NS}>${opts.shared ?? ""}</sst>`,
    "xl/styles.xml": `<styleSheet ${NS}>${opts.styles ?? ""}</styleSheet>`,
  };
  opts.sheets.forEach((s, i) => {
    parts[`xl/worksheets/sheet${i}.xml`] = `<worksheet ${NS}><sheetData>${s.xml}</sheetData></worksheet>`;
  });
  return zipParts(parts);
}
const unzip = (zip: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(zip)).map(([k, v]) => [k, strFromU8(v)]));
const cells = (xml: string, extra: Partial<Parameters<typeof workbook>[0]> = {}) =>
  readXlsx(workbook({ sheets: [{ name: "Hoja", xml }], ...extra }), LIMITS)[0];

describe("readXlsx", () => {
  it("reads shared, rich, inline, boolean, error and numeric cells", () => {
    const sheet = cells(
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>en línea</t></is></c>` +
        `<c r="D1" t="b"><v>1</v></c><c r="E1" t="e"><v>#N/A</v></c><c r="F1"><v>12.5</v></c><c r="G1" s="0"/></row>`,
      { shared: `<si><t>uno &amp; dos</t></si><si><r><t>Cli</t></r><r><rPr><b/></rPr><t>ente</t></r><rPh><t>x</t></rPh></si>` },
    );
    expect(Object.fromEntries(sheet.rows[0].cells)).toEqual({
      A: "uno & dos",
      B: "Cliente",
      C: "en línea",
      D: true,
      E: { error: "#N/A" },
      F: 12.5,
    });
  });

  it("turns date-styled numbers into dates, including custom formats and the 1904 system", () => {
    const styles = `<numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00 &quot;m3&quot;"/></numFmts>` +
      `<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>`;
    const xml = `<row r="1"><c r="A1" s="1"><v>46083</v></c><c r="B1" s="2"><v>46083</v></c><c r="C1" s="3"><v>46083</v></c><c r="D1"><v>46083</v></c></row>`;
    const row = Object.fromEntries(cells(xml, { styles }).rows[0].cells);
    expect(row.A).toEqual(new Date("2026-03-02T00:00:00.000Z"));
    expect(row.B).toEqual(new Date("2026-03-02T00:00:00.000Z"));
    expect(row.C).toBe(46083);
    expect(row.D).toBe(46083);
    const in1904 = cells(`<row r="1"><c r="A1" s="1"><v>44621</v></c></row>`, { styles, date1904: true });
    expect(in1904.rows[0].cells.get("A")).toEqual(new Date("2026-03-02T00:00:00.000Z"));
  });

  it("keeps formulas with their cached result and resolves shared formulas per cell", () => {
    const sheet = cells(
      `<row r="2"><c r="E2"><f t="shared" ref="E2:E4" si="0">D2*$D$2+SUM(D2:D3)</f><v>4</v></c></row>` +
        `<row r="3"><c r="E3"><f t="shared" si="0"/><v>9</v></c></row>` +
        `<row r="4"><c r="E4"><f t="shared" si="0"/></c><c r="F4" t="str"><f>"A1"&amp;B4</f><v>x</v></c></row>`,
    );
    expect(sheet.rows.map((r) => Object.fromEntries(r.cells))).toEqual([
      { E: { formula: "D2*$D$2+SUM(D2:D3)", result: 4 } },
      { E: { formula: "D3*$D$2+SUM(D3:D4)", result: 9 } },
      { E: { formula: "D4*$D$2+SUM(D4:D5)" }, F: { formula: '"A1"&B4', result: "x" } },
    ]);
  });

  it("reports sheet state, hidden rows, sizes and skips empty rows and chart sheets", () => {
    const book = workbook({
      sheets: [
        { name: "Visible", xml: `<row><c><v>1</v></c><c><v>2</v></c></row><row r="5" hidden="1"><c r="C5"><v>3</v></c></row><row r="6"/>` },
        { name: "Oculta", state: "veryHidden", xml: `<row r="1"><c r="A1"><v>1</v></c></row>` },
        { name: "Gráfica", type: "chartsheet", xml: "" },
      ],
    });
    const [visible, hidden, ...rest] = readXlsx(book, LIMITS);
    expect(rest).toEqual([]);
    expect(visible).toMatchObject({ name: "Visible", state: "visible", rowCount: 5, columnCount: 3 });
    expect(visible.rows.map((r) => [r.number, r.hidden, [...r.cells.keys()]])).toEqual([
      [1, false, ["A", "B"]],
      [5, true, ["C"]],
    ]);
    expect(hidden.state).toBe("veryHidden");
  });

  it("fills every cell of a merged range with its top-left value", () => {
    const xml = `<row r="2"><c r="A2" t="inlineStr"><is><t>F-1</t></is></c><c r="D2"><v>2</v></c></row><row r="3"><c r="D3"><v>3</v></c></row>`;
    const parts = workbook({ sheets: [{ name: "H", xml }] });
    const sheet = readXlsx(
      zipParts({
        ...Object.fromEntries(Object.entries(unzip(parts))),
        "xl/worksheets/sheet0.xml": `<worksheet ${NS}><sheetData>${xml}</sheetData><mergeCells><mergeCell ref="A2:B4"/></mergeCells></worksheet>`,
      }),
      LIMITS,
    )[0];
    expect(sheet.rows.map((r) => [r.number, Object.fromEntries(r.cells)])).toEqual([
      [2, { A: "F-1", B: "F-1", D: 2 }],
      [3, { A: "F-1", B: "F-1", D: 3 }],
      [4, { A: "F-1", B: "F-1" }],
    ]);
  });

  it("tolerates invalid row numbers, ISO date cells and prefixed elements", () => {
    const sheet = cells(`<row r="x"><c t="d"><v>2026-03-02T00:00:00Z</v></c></row><row r="abc"><c><v>1</v></c></row>`);
    expect(sheet.rows.map((r) => [r.number, r.cells.get("A")])).toEqual([
      [1, new Date("2026-03-02T00:00:00Z")],
      [2, 1],
    ]);
    const prefixed = readXlsx(
      zipParts({
        ...unzip(workbook({ sheets: [{ name: "H", xml: "" }] })),
        "xl/worksheets/sheet0.xml": `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
      }),
      LIMITS,
    )[0];
    expect(prefixed.rows[0].cells.get("A")).toBe(7);
  });

  it("refuses workbooks beyond the limits", () => {
    const wide = `<row r="1"><c r="Z1"><v>1</v></c></row>`;
    expect(() => cells(wide)).toThrow("workbook_limit");
    const many = `<row r="1">${Array.from({ length: 11 }, (_, i) => `<c r="${columnLetter(i + 1)}1"><v>1</v></c>`).join("")}</row>`;
    expect(() => readXlsx(workbook({ sheets: [{ name: "H", xml: many }] }), { ...LIMITS, maxCells: 10 })).toThrow("workbook_limit");
    expect(() => readXlsx(workbook({ sheets: [{ name: "H", xml: wide }] }), { ...LIMITS, maxUncompressedBytes: 100 })).toThrow(
      "workbook_limit",
    );
  });

  it("keeps a hidden row that only holds merged values and refuses oversized ranges or empty rows", () => {
    const withMerge = (xml: string, ref: string) =>
      zipParts({
        ...unzip(workbook({ sheets: [{ name: "H", xml }] })),
        "xl/worksheets/sheet0.xml": `<worksheet ${NS}><sheetData>${xml}</sheetData><mergeCells><mergeCell ref="${ref}"/></mergeCells></worksheet>`,
      });
    const sheet = readXlsx(withMerge(`<row r="1"><c r="A1"><v>5</v></c></row><row r="2" hidden="1"/>`, "A1:A2"), LIMITS)[0];
    expect(sheet.rows.map((r) => [r.number, r.hidden, r.cells.get("A")])).toEqual([
      [1, false, 5],
      [2, true, 5],
    ]);
    expect(() => readXlsx(withMerge(`<row r="1"><c r="A1"><v>5</v></c></row>`, "A1:A1048576"), LIMITS)).toThrow("workbook_limit");
    expect(() => cells(`<row r="101"/>`)).toThrow("workbook_limit");
  });

  it("rejects files that are not workbooks", () => {
    expect(() => readXlsx(zipParts({ "a.xml": "<a/>" }), LIMITS)).toThrow("workbook_invalid");
    expect(() => readXlsx(new TextEncoder().encode("no es un zip"), LIMITS)).toThrow("workbook_invalid");
    const broken = { ...unzip(workbook({ sheets: [{ name: "H", xml: "" }] })), "xl/worksheets/sheet0.xml": "<worksheet><sheetData>" };
    expect(() => readXlsx(zipParts(broken), LIMITS)).toThrow("workbook_invalid");
  });
});

describe("shiftFormula", () => {
  it("moves relative references only, outside text and names", () => {
    expect(shiftFormula("A1+$B$2+C$3+$D4+LOG10(A1)", 2, 1)).toBe("B3+$B$2+D$3+$D6+LOG10(B3)");
    expect(shiftFormula(`"A1"&'Hoja 1'!A1&Hoja1!Z9`, 1, 1)).toBe(`"A1"&'Hoja 1'!B2&Hoja1!AA10`);
  });
});
