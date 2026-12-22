import { describe, it, expect } from "vitest";
import {
  ACCEPT_NOTE,
  ACCESS_NOTE,
  calculateFreight,
  createSnapshot,
  documentStatus,
  orderAmountLines,
  orderVolumeLine,
} from "./quote";
import { documentLines, quoteTicket } from "./ticket";
import { quoteInputSchema, normalizePhone, type Company } from "./schemas";
import { calcVolumeFromArea, calcQuote } from "@/lib/pricing";
export const company: Company = {
  id: "ce000000-0000-4000-8000-000000000001",
  name: "Empresa sintética",
  quote_profile: {},
  profile_verified: false,
  freight_tax: null,
  freight_vat_rate: null,
};
describe("Samalayuca acceptance cases", () => {
  it.each([
    [10, "direct", 2, 3000],
    [10, "pumped", 3, 4500],
    [14, "direct", 2, 3000],
    [14, "pumped", 3, 4500],
    [15, "direct", 3, 4500],
    [15, "pumped", 4, 6000],
  ] as const)("%s m³ %s", (volume, type, effective, amount) => {
    const input = quoteInputSchema.parse({ volume, type, strength: "200" });
    expect(calculateFreight(input)).toMatchObject({
      effective,
      amount,
      capacity: 7,
    });
  });
  it("supports another capacity and requires reason for a positive integer operational override", () => {
    const input = quoteInputSchema.parse({
      volume: 15,
      type: "pumped",
      strength: "200",
      capacity: 5,
    });
    expect(calculateFreight(input)).toMatchObject({
      suggested: 4,
      amount: 6000,
    });
    expect(() => calculateFreight({ ...input, trucks: 5 })).toThrow(
      "truck_reason_required",
    );
    expect(
      calculateFreight({
        ...input,
        trucks: 5,
        truckReason: "Acceso de obra validado",
      }),
    ).toMatchObject({ effective: 5, suggested: 4, amount: 7500 });
    for (const trucks of [0, -1, 1.2, Infinity])
      expect(() =>
        calculateFreight({ ...input, trucks, truckReason: "test" }),
      ).toThrow();
  });
});
describe("shared pricing and immutable commercial output", () => {
  it("uses the public engine, includes fiber and never adds another pump charge", () => {
    const input = quoteInputSchema.parse({
      volume: 10,
      strength: "200",
      type: "pumped",
      hasFiber: true,
    });
    const s = createSnapshot(input, company);
    expect(s.total).toBe(
      calcQuote(10, "200", "pumped", undefined, { hasFiber: true }).total,
    );
    expect(s.lines).toHaveLength(2);
    expect(s.lines[1].amount).toBe(1300);
    expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(s.total);
  });
  it("keeps unknown freight tax pending only for the affected zone", () => {
    const input = quoteInputSchema.parse({
      volume: 14,
      strength: "200",
      type: "direct",
      zone: "samalayuca",
    });
    const s = createSnapshot(input, company);
    expect(s.pending_tax).toBe(true);
    expect(
      createSnapshot({ ...input, zone: "local" }, company).pending_tax,
    ).toBe(false);
    expect(
      documentStatus({
        folio: "TEST",
        revision: 1,
        snapshot: s,
        approved: true,
      }),
    ).toContain("BORRADOR");
  });
  it("classifies operational count separately from economic rate exceptions and preserves the amount in output", () => {
    const input = quoteInputSchema.parse({
      volume: 15,
      strength: "200",
      type: "pumped",
      zone: "samalayuca",
      capacity: 5,
      trucks: 5,
      truckReason: "Operación validada",
    });
    const s = createSnapshot(input, {
      ...company,
      freight_tax: "included",
      freight_vat_rate: 0.08,
    });
    expect(s.needs_approval).toBe(false);
    expect(s.freight?.amount).toBe(7500);
    const lines = documentLines({
      folio: "TEST",
      revision: 1,
      snapshot: s,
      approved: false,
    });
    // $1,500.00 with 8 % VAT included, five trucks.
    expect(lines.join("\n")).toContain("5 camiones × $1,388.89 | $6,944.4");
    expect(lines.join("\n")).toContain("Tarifa de $1,500.00 por camión");
    expect(
      createSnapshot(
        { ...input, freightRate: 1600, reason: "Tarifa especial" },
        company,
      ).needs_approval,
    ).toBe(true);
  });
  it("keeps 7/10 cm coffered factors as geometry rather than products or concrete thickness", () => {
    expect(
      calcVolumeFromArea({
        areaM2: 100,
        hasCofferedSlab: true,
        cofferedSize: "7",
      }),
    ).toBeCloseTo(8.5);
    expect(
      calcVolumeFromArea({
        areaM2: 100,
        hasCofferedSlab: true,
        cofferedSize: "10",
      }),
    ).toBeCloseTo(10.8);
  });
  it("points new quotes to the terms without naming a charge, and leaves old revisions as issued", () => {
    const s = createSnapshot(
      quoteInputSchema.parse({ volume: 10, strength: "200", type: "direct" }),
      company,
    );
    const doc = { folio: "TEST", revision: 1, approved: false };
    const text = `${ACCESS_NOTE} ${ACCEPT_NOTE}`;
    expect(text).toContain("www.concretodejuarez.com/terminos");
    expect(text).not.toMatch(/\$|\d|cargo|regreso/i);
    // Only a validated quote asks to be accepted.
    const ready = { ...doc, snapshot: { ...s, formal_ready: true } };
    expect(quoteTicket(ready).sections).toEqual([
      { label: "Entrega", text: ACCESS_NOTE },
      { label: "Aceptación", text: ACCEPT_NOTE },
    ]);
    expect(documentLines(ready)).toContain(`Aceptación: ${ACCEPT_NOTE}`);
    expect(quoteTicket({ ...doc, snapshot: s }).label).toBe(
      "COTIZACIÓN PRELIMINAR",
    );
    const old = {
      ...ready,
      snapshot: {
        ...ready.snapshot,
        access_note: undefined,
        accept_note: undefined,
      },
    };
    expect(quoteTicket(old).sections).toEqual([]);
  });
  it("does not export economic exception reasons or private operational notes", () => {
    const s = createSnapshot(
      quoteInputSchema.parse({
        volume: 10,
        strength: "200",
        type: "direct",
        discount: 100,
        reason: "PRIVATE MARGIN",
      }),
      company,
    );
    expect(
      documentLines({
        folio: "TEST",
        revision: 1,
        snapshot: s,
        approved: false,
      }).join("\n"),
    ).not.toContain("PRIVATE");
  });
});
it.each([
  ["656 123 4567", "526561234567"],
  ["+52 6561234567", "526561234567"],
  ["+5216561234567", "526561234567"],
  ["+1 915 123 4567", "19151234567"],
  ["", null],
])("normalizes capture and import phone %s identically", (raw, expected) =>
  expect(normalizePhone(raw!)).toBe(expected),
);

describe("order volume line", () => {
  // T1424: the order screen never showed the stored m³, so a wrong volume went unnoticed.
  it("shows the stored volume in m³", () => {
    expect(orderVolumeLine({ quantity_m3: 9 })).toBe("Volumen: 9 m³");
    expect(orderVolumeLine({ quantity_m3: "12.5" })).toBe("Volumen: 12.5 m³");
  });
  it("says the volume is unknown instead of hiding it", () => {
    expect(orderVolumeLine({ quantity_m3: null })).toBe("Volumen: sin dato");
  });
});

describe("order amount breakdown", () => {
  it("shows price, subtotal, stored VAT difference and total", () => {
    const lines = orderAmountLines({
      unit_price_before_vat: "1000.00",
      vat_rate: "0.0800",
      total_before_vat: "2000.00",
      total_with_vat: "2160.00",
    });
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("Precio unitario sin IVA");
    expect(lines[1]).toContain("2,000.00");
    expect(lines[2]).toMatch(/^IVA 8 %: .*160\.00$/);
    expect(lines[3]).toContain("2,160.00");
  });
  it("keeps the total alone when no subtotal is stored", () => {
    expect(
      orderAmountLines({ total_with_vat: 500, total_before_vat: null }),
    ).toEqual([expect.stringMatching(/^Importe pactado: .*500\.00 MXN$/)]);
  });
  it("shows the stored subtotal and leaves VAT and total unknown when the total is missing", () => {
    expect(
      orderAmountLines({
        total_with_vat: null,
        total_before_vat: "2000.00",
        vat_rate: "0.1600",
      }),
    ).toEqual([
      expect.stringMatching(/^Subtotal: .*2,000\.00$/),
      "IVA: Desconocido",
      "Importe pactado (con IVA): Desconocido",
    ]);
  });
  it("omits the rate and unit price when they were not stored", () => {
    const lines = orderAmountLines({
      total_with_vat: "1160.00",
      total_before_vat: "1000.00",
      vat_rate: null,
    });
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^IVA: .*160\.00$/);
  });
  it("does not recalculate VAT with a rate different from the stored amounts", () => {
    // Stored 8 % historic total: VAT stays the stored difference even if the rate field says 16 %.
    const lines = orderAmountLines({
      total_with_vat: "1080.00",
      total_before_vat: "1000.00",
      vat_rate: "0.1600",
    });
    expect(lines[1]).toMatch(/80\.00$/);
  });
  it("reports an unknown total", () => {
    expect(orderAmountLines({ total_with_vat: null })).toEqual([
      "Importe pactado: Desconocido",
    ]);
  });
});
