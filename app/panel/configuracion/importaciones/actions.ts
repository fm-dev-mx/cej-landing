"use server";
import type { Json } from "@/types/database";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/requirePermission";
import { createAdminClient } from "@/lib/supabase/server";
import { inspectWorkbook } from "@/lib/commercial/import";
import {
  MAX_IMPORT_ROWS,
  missingSheets,
  oversizeMessage,
  parseSheetNames,
  validSheetNames,
} from "@/lib/commercial/importSheets";
const mappingSchema = z.object({
  headerRow: z.coerce.number().int().positive().max(200),
  reference: z.string().regex(/^[A-Z]{1,2}$/),
  customer: z.string().regex(/^[A-Z]{1,2}$/),
  phone: z.string().optional(),
  volume: z.string().optional(),
  total: z.string().optional(),
  orderedAt: z.string().optional(),
  address: z.string().optional(),
  // Comma-separated sheet names; empty means every sheet.
  sheets: z
    .string()
    .optional()
    .transform((v) => parseSheetNames(v ?? ""))
    .refine(validSheetNames, "sheets_invalid"),
});
export async function stageWorkbook(form: FormData) {
  const s = await requirePermission("import");
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.endsWith(".xlsx"))
    return { ok: false, message: "Selecciona el archivo XLSX correcto." };
  if (file.size > 10 * 1024 * 1024)
    return { ok: false, message: "El límite de revisión es 10 MB." };
  const parsed = mappingSchema.safeParse(
    Object.fromEntries(
      [
        "headerRow",
        "reference",
        "customer",
        "phone",
        "volume",
        "total",
        "orderedAt",
        "address",
        "sheets",
      ].map((k) => [k, String(form.get(k) ?? "")]),
    ),
  );
  if (!parsed.success && parseSheetNames(String(form.get("sheets") ?? "")))
    return {
      ok: false,
      message:
        "Para elegir hojas indica también la fila de encabezados y las columnas de referencia y cliente (máximo 50 hojas, 31 caracteres cada nombre).",
    };
  try {
    const result = await inspectWorkbook(
      new Uint8Array(await file.arrayBuffer()),
      parsed.success ? parsed.data : undefined,
    );
    const missing = missingSheets(
      parsed.success ? parsed.data.sheets : undefined,
      result.sheets,
    );
    if (missing.length)
      return {
        ok: false,
        message: `El archivo no tiene la hoja: ${missing.join(", ")}. Hojas disponibles: ${result.sheets.map((x) => x.name).join(", ")}.`,
      };
    if (result.rows.length > MAX_IMPORT_ROWS)
      return {
        ok: false,
        message: oversizeMessage(result.sheets, result.rows.length),
      };
    const { error } = await createAdminClient().rpc("cej_command", {
      c: s.company.id,
      actor: s.userId,
      kind: "stage",
      p: JSON.parse(
        JSON.stringify({
          source_name: file.name,
          file_hash: result.file_hash,
          rows: result.rows,
        }),
      ) as Json,
    });
    if (error) throw new Error("stage_failed");
    return {
      ok: true,
      message: `Vista previa guardada: ${result.sheets.map((x) => `${x.name} (${x.state}, ${x.rowCount} filas)`).join("; ")}. ${result.rows.length} filas examinadas. Repetir/reordenar el mismo contenido no duplica las filas. No se importaron pedidos.`,
    };
  } catch {
    return {
      ok: false,
      message:
        "No se pudo revisar el archivo. Comprueba formato, límites y permisos; no se importaron pedidos.",
    };
  }
}
export async function promoteImport(id: string, expectedHash: string) {
  const s = await requirePermission("import");
  const { data, error } = await createAdminClient().rpc("cej_promote_import", {
    c: s.company.id,
    actor: s.userId,
    row_id: id,
    expected_hash: expectedHash,
  });
  return error
    ? {
        ok: false,
        message:
          error.message === "import_conflict"
            ? "Ya existe esa referencia. La fuente antigua no reemplazó el pedido; concilia ambos registros."
            : "No se promovió la fila. Revisa mapeo, incidencias, duplicados y permisos.",
      }
    : {
        ok: true,
        message: `Pedido histórico guardado: ${(data as { folio: string }).folio}. No se inventaron pagos, entrega ni venta confirmada.`,
      };
}
