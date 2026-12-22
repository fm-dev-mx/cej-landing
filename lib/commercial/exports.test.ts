// @vitest-environment node
import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createSnapshot } from "./quote";
import { quoteInputSchema, type Company } from "./schemas";
import { documentLines, quoteTicket } from "./ticket";
import {
  quoteFonts,
  quotePdf,
  quotePng,
  ticketLayout,
  ticketSvg,
  widthOf,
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
const profile = {
  name: "Marca sintética · RAZÓN SINTÉTICA SA DE CV",
  tax_id: "XAXX010101000",
  address: "Dirección sintética 100, Ciudad Juárez",
  contact: "Teléfono y WhatsApp: 656 000 0000; ensayo@example.com",
  conditions: "Pago de ensayo antes del colado.",
  validity_days: 7,
};
const validated: Company = {
  ...company,
  quote_profile: profile,
  profile_verified: true,
  freight_tax: "included",
  freight_vat_rate: 0.16,
};
const cents = (text: string) =>
  Math.round(Number(text.replace(/[^\d.-]/g, "")) * 100);
const sum = (lines: { amount: string | null }[]) =>
  lines.reduce((total, line) => total + cents(line.amount!), 0);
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
  it("shows customer, dates and priced lines that add up to the total", () => {
    const t = quoteTicket(doc);
    expect(t.folio).toBe("COT-B-0007 · revisión 2");
    expect(t.customer).toBe("Constructora Sintética");
    expect(t.project).toBe("Bodega & <Norte>");
    expect(t.date).toMatch(/12 dic/);
    expect(t.validity).toBe("Vigencia por confirmar");
    expect(t.totalLabel).toBe("Total provisional");
    expect(t.taxNote).toBe("MXN, IVA del flete por definir");
    expect(t.lines).toHaveLength(3);
    expect(t.lines[0].label).toBe("Concreto f’c 250 kg/cm²");
    expect(t.lines[0].details).toEqual([
      expect.stringMatching(/^9\.5 m³ × \$[\d,.]+$/),
      "Bombeado incluido. Solicitado: 9.3 m³",
    ]);
    expect(t.lines[2].details).toEqual([
      expect.stringMatching(/camion(es)? × \$1,500\.00$/),
      "IVA por definir",
    ]);
    expect(sum(t.lines)).toBe(cents(t.total));
  });

  it("offers a validated quote with VAT-included prices, terms and issuer, and no internal remarks", () => {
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
    expect(t.label).toBe("Cotización");
    expect(t.folio).toBe("COT-B-0007");
    expect(t.brand).toBe("Marca sintética");
    expect(t.totalLabel).toBe("Total");
    expect(t.taxNote).toBe("MXN, incluye $3,197.91 de IVA");
    expect(sum(t.lines)).toBe(cents(t.total));
    expect(t.terms).toContain("/terminos");
    expect(t.conditions).toEqual({
      label: "Pago",
      value: "De ensayo antes del colado",
    });
    expect(t.contact).toEqual({
      label: "Teléfono y WhatsApp",
      value: "656 000 0000",
      whatsapp: true,
    });
    expect(t.issuer).toBe("RAZÓN SINTÉTICA SA DE CV · RFC XAXX010101000");
    const text = documentLines({ ...doc, snapshot, approved: false }).join("\n");
    expect(JSON.stringify(t) + text).not.toMatch(
      /requiere autorización|tratamiento de IVA|Pendiente ·|genérica|privado/i,
    );
  });

  it("does not offer terms on a draft", () => {
    expect(quoteTicket(doc).label).toBe("Borrador · no autorizado");
    expect(quoteTicket(doc).terms).toBeNull();
  });

  it("keeps payment terms and contacts written another way in full", () => {
    const t = quoteTicket({
      ...doc,
      snapshot: createSnapshot(snapshot.inputs, {
        ...validated,
        quote_profile: {
          ...profile,
          contact: "ventas@example.com",
          conditions: "Pago anticipado. No incluye permisos.",
        },
      }),
    });
    expect(t.conditions).toEqual({
      label: "Condiciones",
      value: "Pago anticipado. No incluye permisos.",
    });
    expect(t.contact).toEqual({
      label: "Contacto",
      value: "ventas@example.com",
      whatsapp: false,
    });
  });

  it("shows the phone wherever the profile has it among its contacts", () => {
    const t = quoteTicket({
      ...doc,
      snapshot: createSnapshot(snapshot.inputs, {
        ...validated,
        quote_profile: {
          ...profile,
          contact: "ventas6560000001@example.com; Teléfono: (656) 000-0000",
        },
      }),
    });
    expect(t.contact).toEqual({
      label: "Teléfono",
      value: "(656) 000-0000",
      whatsapp: false,
    });
  });

  it("marks the phone with the WhatsApp icon only when the profile says so", async () => {
    const fonts = await quoteFonts();
    const icons = (contact: string) => {
      const withContact = createSnapshot(snapshot.inputs, {
        ...validated,
        quote_profile: { ...profile, contact },
      });
      const layout = ticketLayout(
        quoteTicket({ ...doc, snapshot: withContact }),
        fonts,
      );
      return layout.items.filter((it) => it.t === "whatsapp").length;
    };
    expect(icons("Teléfono y WhatsApp: 656 000 0000")).toBe(1);
    expect(icons("Teléfono: 656 000 0000")).toBe(0);
    expect(icons("WhatsApp: ventas@example.com")).toBe(0);
  });

  it("reads from the customer to the concepts to the total, the largest text", async () => {
    const fonts = await quoteFonts();
    const { items } = ticketLayout(quoteTicket(doc), fonts);
    const texts = items.flatMap((it) =>
      it.t === "text" ? [it] : [],
    );
    const at = (text: string) => texts.findIndex((it) => it.text === text);
    const t = quoteTicket(doc);
    const order = [
      t.label,
      "Cliente",
      t.customer!,
      "Concepto",
      t.lines[0].label,
      t.total,
      t.validity,
    ].map(at);
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(texts[at(t.total)].size).toBe(
      Math.max(...texts.map((it) => it.size)),
    );
    // The customer has a panel of its own, which ends before the concepts.
    const panel = items.find((it) => it.t === "rect");
    const { y, h } = panel as { y: number; h: number };
    expect(y).toBeLessThan(texts[at("Cliente")].y);
    expect(y + h).toBeGreaterThan(texts[at(t.customer!)].y);
    expect(y + h).toBeLessThan(texts[at("Concepto")].y);
  });

  it("omits the amount of a single line, which would repeat the total", () => {
    const single = createSnapshot(
      quoteInputSchema.parse({ volume: 10, strength: "200", type: "direct" }),
      company,
    );
    const t = quoteTicket({ ...doc, snapshot: single });
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0].amount).toBeNull();
    const [quantity, price] = t.lines[0].details[0].split(" m³ × ");
    expect(Number(quantity) * cents(price)).toBe(cents(t.total));
  });

  it("adds the VAT to a freight rate agreed without it", () => {
    const t = quoteTicket({
      ...doc,
      snapshot: createSnapshot(snapshot.inputs, {
        ...validated,
        freight_tax: "additional",
      }),
    });
    expect(t.lines[2].details).toEqual([
      expect.stringMatching(/× \$1,740\.00$/),
    ]);
    expect(sum(t.lines)).toBe(cents(t.total));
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
    ).toEqual(quoteTicket(doc).lines.map((l) => l.label));
  });

  it("keeps a generic quote without customer lines", () => {
    const t = quoteTicket({ ...doc, customer: null, project: null });
    expect([t.customer, t.project]).toEqual([null, null]);
  });

  it("keeps every text inside the page and apart from its neighbors", async () => {
    const fonts = await quoteFonts();
    const long = "Palabrasinespacios".repeat(6);
    const t = quoteTicket({
      ...doc,
      customer: long,
      project: `Obra ${long}`,
      snapshot: createSnapshot(snapshot.inputs, {
        ...validated,
        quote_profile: { ...profile, contact: `${long}: ${long}` },
      }),
    });
    const layout = ticketLayout(
      { ...t, total: "$123,456,789,012.00", terms: long },
      fonts,
    );
    const boxes = layout.items.flatMap((it) =>
      it.t === "text"
        ? [
            {
              text: it.text,
              y: it.y,
              left: it.x,
              right:
                it.x + widthOf(fonts[it.face].font, it.text, it.size, it.track),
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
  });

  it("draws a name with letters Geist lacks using the fallback font", async () => {
    const fonts = await quoteFonts();
    const { items } = ticketLayout(
      quoteTicket({ ...doc, customer: "Борис", project: null }),
      fonts,
    );
    const faces = items.flatMap((it) =>
      it.t === "text" ? [[it.text, it.face]] : [],
    );
    expect(faces).toContainEqual(["Борис", "fallback"]);
    expect(faces.filter(([, face]) => face === "fallback")).toHaveLength(1);
  });

  it("draws text as outlines, so the server needs no installed font", async () => {
    const fonts = await quoteFonts();
    const svg = ticketSvg(ticketLayout(quoteTicket(doc), fonts), fonts, "");
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("Bodega");
    expect(svg).toContain("<path");
    expect(wrapText(fonts.regular.font, "uno dos\ntres", 1000, 20)).toEqual([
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
