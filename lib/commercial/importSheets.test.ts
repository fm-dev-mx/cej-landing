import { describe, expect, it } from "vitest";
import {
  missingSheets,
  oversizeMessage,
  parseSheetNames,
  validSheetNames,
} from "./importSheets";

describe("import sheet selection", () => {
  it("parses comma separated names, trimming and de-duplicating", () => {
    expect(parseSheetNames(" Ventas 2024 , Ventas 2025,,Ventas 2024")).toEqual([
      "Ventas 2024",
      "Ventas 2025",
    ]);
  });
  it("treats empty text as every sheet", () => {
    expect(parseSheetNames("")).toBeUndefined();
    expect(parseSheetNames(" , ")).toBeUndefined();
  });
  it("rejects too many or too long names", () => {
    expect(validSheetNames(["a".repeat(32)])).toBe(false);
    expect(validSheetNames(Array.from({ length: 51 }, (_, i) => `h${i}`))).toBe(false);
    expect(validSheetNames(["Hoja1"])).toBe(true);
    expect(validSheetNames(undefined)).toBe(true);
  });
  it("lists the names the workbook does not have", () => {
    expect(missingSheets(["A", "Z"], [{ name: "A" }, { name: "B" }])).toEqual(["Z"]);
    expect(missingSheets(undefined, [{ name: "A" }])).toEqual([]);
  });
  it("reports the row count of every sheet when the batch is too big", () => {
    const msg = oversizeMessage(
      [
        { name: "Ventas", state: "visible", rowCount: 6200, examined: true },
        { name: "Archivo", state: "hidden", rowCount: 1300, examined: true },
        { name: "Notas", state: "visible", rowCount: 12, examined: false },
      ],
      7500,
    );
    expect(msg).toContain("7,500 filas");
    expect(msg).toContain("Ventas (visible): 6,200 filas");
    expect(msg).toContain("Archivo (hidden): 1,300 filas");
    expect(msg).toContain("Notas (visible, no examinada): 12 filas");
    expect(msg).toContain("5,000");
  });
});
