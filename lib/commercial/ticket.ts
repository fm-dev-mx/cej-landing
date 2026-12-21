import { getQuoteProductLabel } from "@/config/business";
import { pendingLine, snapshotPending } from "./pending";
import {
  documentStatus,
  money,
  returnChargeLines,
  type QuoteDocument,
} from "./quote";

/** One quote revision as the ticket shows it: same content on screen, image and PDF. */
export interface Ticket {
  label: string;
  folio: string;
  date: string;
  validity: string;
  specs: { label: string; value: string }[];
  lines: { label: string; detail: string; amount: string }[];
  subtotal: string;
  vatLabel: string;
  vat: string;
  totalLabel: string;
  total: string;
  notes: string[];
  issuer: string[];
}

const TZ = "America/Ciudad_Juarez";
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: TZ,
  });
const m3 = (n: number) =>
  `${n.toLocaleString("es-MX", { maximumFractionDigits: 2 })} m³`;

export function quoteTicket(doc: QuoteDocument): Ticket {
  const s = doc.snapshot;
  const inputs = s.inputs as Partial<typeof s.inputs> | undefined;
  const billed = s.pricing?.volume?.billedM3;
  const specs: Ticket["specs"] = [];
  if (doc.customer) specs.push({ label: "Cliente", value: doc.customer });
  if (doc.project) specs.push({ label: "Obra", value: doc.project });
  if (inputs?.strength)
    specs.push({
      label: "Producto",
      value: `${getQuoteProductLabel(inputs.strength)}${inputs.hasFiber ? " con fibra" : ""}`,
    });
  if (inputs?.type)
    specs.push({
      label: "Servicio",
      value: inputs.type === "pumped" ? "Bombeado" : "Tiro directo",
    });
  if (typeof billed === "number")
    specs.push({
      label: "Volumen a facturar",
      value:
        typeof inputs?.volume === "number" && inputs.volume !== billed
          ? `${m3(billed)} (pediste ${m3(inputs.volume)})`
          : m3(billed),
    });
  return {
    label: documentStatus(doc),
    folio: `${doc.folio} · revisión ${doc.revision}`,
    date: day(s.issued_at),
    validity: s.valid_until
      ? `Vigente hasta ${day(s.valid_until)}`
      : "Vigencia por confirmar",
    specs,
    lines: s.lines.map((l) => ({
      label: l.label,
      detail: `${l.quantity.toLocaleString("es-MX", { maximumFractionDigits: 3 })} ${l.unit}`,
      amount: money(l.amount),
    })),
    subtotal: money(s.subtotal),
    vatLabel: `IVA${s.pending_tax ? " conocido (flete pendiente)" : ""}`,
    vat: money(s.vat),
    totalLabel: `Total${s.pending_tax ? " provisional" : ""}`,
    total: `${money(s.total)} MXN`,
    notes: [
      ...(s.freight
        ? [
            `Flete: ${s.freight.effective} camiones de ${s.freight.capacity} m³ a ${money(s.freight.rate)} por camión.`,
          ]
        : []),
      ...returnChargeLines(s),
      s.conditions ?? "Condiciones: pendientes de validación por el propietario",
      ...snapshotPending(s).map(pendingLine),
    ],
    issuer: [
      s.issuer.name,
      ...("tax_id" in s.issuer
        ? [`RFC: ${s.issuer.tax_id}`, s.issuer.address, s.issuer.contact]
        : []),
    ],
  };
}
