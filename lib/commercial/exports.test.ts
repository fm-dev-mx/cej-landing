// @vitest-environment node
import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createSnapshot } from "./quote";
import { quoteInputSchema, type Company } from "./schemas";
import { quoteTicket } from "./ticket";
import { quotePdf, quotePng, ticketLayout, ticketSvg } from "./exports";

const company: Company = {
  id: "ce000000-0000-4000-8000-000000000002",
  name: "Empresa sintética B",
  quote_profile: {},
  profile_verified: false,
  freight_tax: null,
  freight_vat_rate: null,
};
const snapshot = createSnapshot(
  quoteInputSchema.parse({
    volume: 9.3,
    strength: "250",
    type: "pumped",
    hasFiber: true,
    zone: "samalayuca",
  }),
  company,
  new Date("2026-12-12T18:00:00Z"),
);
const doc = {
  folio: "COT-B-0007",
  revision: 2,
  snapshot,
  approved: false,
  customer: "Constructora Sintética",
  project: "Bodega & <Norte>",
};

describe("quote ticket", () => {
  it("shows customer, obra, product, service and billed volume", () => {
    const t = quoteTicket(doc);
    expect(t.folio).toBe("COT-B-0007 · revisión 2");
    expect(t.date).toMatch(/12 dic/);
    expect(t.validity).toBe("Vigencia por confirmar");
    expect(t.specs.map((s) => s.label)).toEqual([
      "Cliente",
      "Obra",
      "Producto",
      "Servicio",
      "Volumen a facturar",
    ]);
    expect(t.specs[2].value).toMatch(/con fibra/);
    expect(t.specs[3].value).toBe("Bombeado");
    expect(t.specs[4].value).toMatch(/pediste 9.3 m³/);
    expect(t.totalLabel).toBe("Total provisional");
    expect(t.lines.length).toBeGreaterThanOrEqual(3);
    expect(t.notes.some((n) => n.startsWith("Flete:"))).toBe(true);
  });

  it("keeps a generic quote without customer lines", () => {
    const t = quoteTicket({ ...doc, customer: null, project: null });
    expect(t.specs.map((s) => s.label)).not.toContain("Cliente");
    expect(t.label).toMatch(/BORRADOR|GENÉRICA/);
  });

  it("lays out every item inside the 1080 width and escapes the svg", () => {
    const layout = ticketLayout(quoteTicket(doc));
    expect(layout.width).toBe(1080);
    for (const it of layout.items) {
      if (it.t === "text") {
        expect(it.x).toBeGreaterThanOrEqual(0);
        expect(it.x).toBeLessThanOrEqual(1080);
        expect(it.y).toBeLessThan(layout.height);
      }
    }
    const svg = ticketSvg(layout, "");
    expect(svg).toContain("Bodega &amp; &lt;Norte&gt;");
    expect(svg).toContain("TOTAL PROVISIONAL");
  });

  it("renders the same ticket to PNG and PDF", async () => {
    const png = await quotePng(doc);
    const pdf = await quotePdf(doc);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe("%PDF");
    // CEJ_TICKET_OUT=<folder> keeps both files to look at them.
    const out = process.env.CEJ_TICKET_OUT;
    if (out) {
      await writeFile(path.join(out, "ticket.png"), png);
      await writeFile(path.join(out, "ticket.pdf"), pdf);
    }
  }, 30000);
});
