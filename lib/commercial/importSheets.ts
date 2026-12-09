export const MAX_IMPORT_ROWS = 5000;
const MAX_SHEET_NAMES = 50;
const MAX_SHEET_NAME_LENGTH = 31; // Excel's own limit

/** «Hoja 1, Hoja 2» → ["Hoja 1", "Hoja 2"]. Empty text means every sheet (undefined). */
export function parseSheetNames(text: string): string[] | undefined {
  const names = [
    ...new Set(
      text
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ];
  return names.length ? names : undefined;
}

export function validSheetNames(names: string[] | undefined): boolean {
  return (
    !names ||
    (names.length <= MAX_SHEET_NAMES &&
      names.every((n) => n.length <= MAX_SHEET_NAME_LENGTH))
  );
}

type SheetInfo = { name: string; state: string; rowCount: number; examined: boolean };

const fmt = (n: number) => n.toLocaleString("en-US");

/** Tells how many rows each sheet has so the owner can pick which sheets to load. */
export function oversizeMessage(sheets: SheetInfo[], examinedRows: number): string {
  const perSheet = sheets
    .map(
      (s) =>
        `${s.name} (${s.state}${s.examined ? "" : ", no examinada"}): ${fmt(s.rowCount)} filas`,
    )
    .join("; ");
  return `El lote examinado tiene ${fmt(examinedRows)} filas y el límite es ${fmt(MAX_IMPORT_ROWS)}. Filas por hoja: ${perSheet}. Escribe en «Hojas a examinar» los nombres de las hojas que quieras cargar en este lote, separados por coma, de modo que sumen ${fmt(MAX_IMPORT_ROWS)} filas o menos, y repite con otro grupo de hojas para el resto.`;
}

/** Names the user typed that the workbook does not have (case-sensitive, like the importer). */
export function missingSheets(names: string[] | undefined, sheets: { name: string }[]): string[] {
  if (!names) return [];
  const have = new Set(sheets.map((s) => s.name));
  return names.filter((n) => !have.has(n));
}
