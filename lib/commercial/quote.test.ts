import { describe, it, expect } from "vitest";
import {
  calculateFreight,
  createSnapshot,
  documentLines,
  documentStatus,
  orderAmountLines,
  orderVolumeLine,
  returnChargeLines,
} from "./quote";
import { quoteTicket } from "./ticket";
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
    expect(lines.join("\n")).toContain("efectivos 5");
    expect(lines.join("\n")).toContain("$7,500.00");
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
  it("announces the return charge per truck without adding it to the total", () => {
    const input = quoteInputSchema.parse({
      volume: 10,
      strength: "200",
      type: "direct",
    });
    const plain = createSnapshot(input, company);
    const s = createSnapshot({ ...input, returnCharge: 1250.5 }, company);
    expect([s.total, s.subtotal, s.vat]).toEqual([
      plain.total,
      plain.subtotal,
      plain.vat,
    ]);
    expect(s.lines).toEqual(plain.lines);
    expect(s.needs_approval).toBe(false);
    const doc = { folio: "TEST", revision: 1, approved: false };
    const [note] = returnChargeLines(s);
    expect(note).toContain("$1,250.50 con IVA por camión");
    expect(note).toContain("No está incluido en el total");
    expect(documentLines({ ...doc, snapshot: s })).toContain(note);
    expect(quoteTicket({ ...doc, snapshot: s }).notes).toContain(note);
  });
  it("mentions no return charge when none was captured, zero, or the revision predates it", () => {
    const input = quoteInputSchema.parse({
      volume: 10,
      strength: "200",
      type: "direct",
    });
    const s = createSnapshot(input, company);
    const old = { ...s, inputs: undefined };
    for (const snapshot of [
      s,
      createSnapshot({ ...input, returnCharge: 0 }, company),
      old as unknown as typeof s,
    ]) {
      const doc = { folio: "TEST", revision: 1, snapshot, approved: false };
      expect(
        [...documentLines(doc), ...quoteTicket(doc).notes].join("\n"),
      ).not.toMatch(/regreso/i);
    }
  });
  it.each([-1, 100001])("rejects a return charge of %s", (returnCharge) => {
    expect(
      quoteInputSchema.safeParse({
        volume: 10,
        strength: "200",
        type: "direct",
        returnCharge,
      }).success,
    ).toBe(false);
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
