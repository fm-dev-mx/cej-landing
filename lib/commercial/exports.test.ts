// @vitest-environment node
import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createSnapshot } from "./quote";
import { quoteInputSchema, type Company } from "./schemas";
import { documentLines, PRICE_NOTE, quoteTicket } from "./ticket";
import {
  quoteFont,
  quotePdf,
  quotePng,
  ticketLayout,
  ticketSvg,
  wrapText,
} from "./exports";

const company: Company = {
  id: "ce000000-0000-4000-8000-000000000002",
  name: "Empresa sintética B",
  quote_profile: {},
  profile_verified: false,
  freight_tax: null,
  freight_vat_rate: null,
};
const validated: Company = {
  ...company,
  quote_profile: {
    name: "Marca sintética · RAZÓN SINTÉTICA SA DE CV",
    tax_id: "XAXX010101000",
    address: "Dirección sintética 100, Ciudad Juárez",
    contact: "Teléfono: 656 000 0000",
    conditions: "Pago de ensayo antes del colado.",
    validity_days: 7,
  },
  profile_verified: true,
  freight_tax: "included",
  freight_vat_rate: 0.16,
};
const cents = (text: string) =>
  Math.round(Number(text.replace(/[^\d.-]/g, "")) * 100);
const sum = (lines: { amount: string }[]) =>
  lines.reduce((total, line) => total + cents(line.amount), 0);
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
  it("shows recipient, dates and priced lines that add up to the subtotal", () => {
    const t = quoteTicket(doc);
    expect(t.folio).toBe("COT-B-0007 · revisión 2");
    expect(t.recipient.map((f) => f.label)).toEqual(["Cliente", "Obra"]);
    expect(t.dates[0].value).toMatch(/12 dic/);
    expect(t.dates[1].value).toBe("Por confirmar");
    expect(t.totalLabel).toBe("Total provisional");
    expect(t.lines).toHaveLength(3);
    expect(t.lines[0].detail).toBe("Volumen solicitado: 9.3 m³");
    expect(t.lines[2].detail).toContain("$1,500.00 por camión");
    expect(sum(t.lines)).toBe(cents(t.subtotal));
  });

  it("offers a validated quote with net prices, terms and issuer, and no internal remarks", () => {
    const t = quoteTicket({
      ...doc,
      revision: 1,
      snapshot: createSnapshot(
        quoteInputSchema.parse({
          volume: 9.3,
          strength: "250",
          type: "pumped",
          hasFiber: true,
          zone: "samalayuca",
          mode: "formal",
          discount: 500,
          reason: "Motivo privado",
        }),
        validated,
      ),
      approved: true,
    });
    expect(t.label).toBe("COTIZACIÓN");
    expect(t.folio).toBe("COT-B-0007");
    expect(t.brand).toBe("Marca sintética");
    expect(t.vatLabel).toBe("IVA (8 %; flete 16 %)");
    expect(sum(t.lines)).toBe(cents(t.subtotal));
    expect(cents(t.subtotal) + cents(t.vat)).toBe(cents(t.total));
    expect(t.sections.map((s) => s.label)).toEqual([
      "Condiciones",
      "Entrega",
      "Aceptación",
    ]);
    expect(t.issuer.slice(0, 2)).toEqual([
      "RAZÓN SINTÉTICA SA DE CV",
      "RFC: XAXX010101000",
    ]);
    const text = documentLines({ ...doc, snapshot, approved: false }).join("\n");
    expect(JSON.stringify(t) + text).not.toMatch(
      /requiere autorización|tratamiento de IVA|Pendiente ·|genérica|privado/i,
    );
  });

  it("does not ask to accept a draft", () => {
    expect(quoteTicket(doc).label).toContain("BORRADOR");
    expect(quoteTicket(doc).sections.map((s) => s.label)).toEqual(["Entrega"]);
  });

  it("says in the copied text that prices are before VAT", () => {
    expect(documentLines(doc)).toContain(PRICE_NOTE);
  });

  it.each([
    "requiere autorización",
    "tratamiento de IVA pendiente",
  ])("cleans the internal remark «%s» stored in older revisions", (remark) => {
    const old = {
      ...snapshot,
      lines: snapshot.lines.map((l) => ({
        ...l,
        label: `${l.label} · ${remark}`,
      })),
    };
    expect(
      quoteTicket({ ...doc, snapshot: old }).lines.map((l) => l.label),
    ).toEqual(snapshot.lines.map((l) => l.label));
  });

  it("keeps a generic quote without customer lines", () => {
    const t = quoteTicket({ ...doc, customer: null, project: null });
    expect(t.recipient).toEqual([]);
  });

  it("keeps every text inside the page and apart from its neighbors", async () => {
    const { font } = await quoteFont();
    const long = "Palabrasinespacios".repeat(6);
    const layout = ticketLayout(
      quoteTicket({ ...doc, customer: long, project: `Obra ${long}` }),
      font,
    );
    const boxes = layout.items.flatMap((it) =>
      it.t === "text"
        ? [
            {
              text: it.text,
              y: it.y,
              left: it.x,
              right:
                it.x +
                (font.layout(it.text).advanceWidth / font.unitsPerEm) * it.size +
                it.track * it.text.length,
            },
          ]
        : [],
    );
    expect(layout.width).toBe(1080);
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(50);
      expect(box.right).toBeLessThanOrEqual(1030);
      expect(box.y).toBeLessThan(layout.height);
      for (const other of boxes)
        if (other !== box && Math.abs(other.y - box.y) < 8)
          expect(
            other.left >= box.right || box.left >= other.right,
            `${box.text} / ${other.text}`,
          ).toBe(true);
    }
    expect(boxes.map((b) => b.text)).toContain("TOTAL PROVISIONAL");
  });

  it("draws text as outlines, so the server needs no installed font", async () => {
    const { font } = await quoteFont();
    const svg = ticketSvg(ticketLayout(quoteTicket(doc), font), font, "");
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("Bodega");
    expect(svg).toContain("<path");
    expect(wrapText(font, "uno dos\ntres", 1000, 20)).toEqual([
      "uno dos",
      "tres",
    ]);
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
