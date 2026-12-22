import { documentStatus, money, type QuoteDocument } from "./quote";

/** One quote revision as the customer reads it: same content on screen, image, PDF and text. */
export interface Ticket {
  label: string;
  folio: string;
  brand: string;
  recipient: { label: string; value: string }[];
  dates: { label: string; value: string }[];
  /** Amounts before VAT, so the lines add up to the subtotal. */
  lines: TicketLine[];
  subtotal: string;
  vatLabel: string;
  vat: string;
  totalLabel: string;
  total: string;
  sections: { label: string; text: string }[];
  issuer: string[];
}
export interface TicketLine {
  label: string;
  detail: string;
  quantity: string;
  unitPrice: string;
  amount: string;
}

export const PRICE_NOTE =
  "Precios en pesos mexicanos antes de IVA, redondeados al centavo.";

const TZ = "America/Ciudad_Juarez";
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: TZ,
  });
const num = (n: number) =>
  n.toLocaleString("es-MX", { maximumFractionDigits: 3 });
const pct = (rate: number) =>
  `${(rate * 100).toLocaleString("es-MX", { maximumFractionDigits: 2 })} %`;
const cents = (n: number) => Math.round(n * 100);

type Snapshot = QuoteDocument["snapshot"];
const isFreight = (s: Snapshot, line: Snapshot["lines"][number]) =>
  Boolean(s.freight) && line.unit === "camión";

/** Stored line amounts include VAT; take it out with the stored rates. */
function netCents(s: Snapshot) {
  const net = s.lines.map((line) => {
    if (!isFreight(s, line))
      return Math.round(cents(line.amount) / (1 + s.vat_rate));
    return s.pending_tax
      ? cents(line.amount)
      : Math.round(cents(line.amount) / (1 + (s.freight_vat_rate ?? 0)));
  });
  // The subtotal is rounded once, over the whole sale: the concrete takes the difference.
  if (net.length)
    net[0] += cents(s.subtotal) - net.reduce((sum, n) => sum + n, 0);
  return net;
}

function lineDetail(s: Snapshot, i: number) {
  const line = s.lines[i];
  const inputs = s.inputs as Partial<Snapshot["inputs"]> | undefined;
  if (isFreight(s, line) && s.freight) {
    const tax = s.pending_tax
      ? "IVA por definir"
      : s.freight_tax === "additional"
        ? "más IVA"
        : "IVA incluido";
    return `Tarifa de ${money(s.freight.rate)} por camión, ${tax}`;
  }
  return i === 0 &&
    typeof inputs?.volume === "number" &&
    inputs.volume !== line.quantity
    ? `Volumen solicitado: ${num(inputs.volume)} m³`
    : "";
}

function vatLabel(s: Snapshot) {
  if (s.pending_tax) return "IVA conocido (flete pendiente)";
  if (s.freight && s.freight_vat_rate !== s.vat_rate)
    return `IVA (${pct(s.vat_rate)}; flete ${pct(s.freight_vat_rate ?? 0)})`;
  return `IVA ${pct(s.vat_rate)}`;
}

export function quoteTicket(doc: QuoteDocument): Ticket {
  const s = doc.snapshot;
  const label = documentStatus(doc);
  const net = netCents(s);
  // The commercial name and the legal name are stored together, split by " · ".
  const [brand, ...legal] = s.issuer.name.split(" · ");
  return {
    label,
    folio:
      doc.revision > 1 ? `${doc.folio} · revisión ${doc.revision}` : doc.folio,
    brand,
    recipient: [
      ...(doc.customer ? [{ label: "Cliente", value: doc.customer }] : []),
      ...(doc.project ? [{ label: "Obra", value: doc.project }] : []),
    ],
    dates: [
      { label: "Fecha", value: day(s.issued_at) },
      {
        label: "Vigente hasta",
        value: s.valid_until ? day(s.valid_until) : "Por confirmar",
      },
    ],
    lines: s.lines.map((l, i) => {
      const single = l.unit === "oferta";
      return {
        // Older revisions stored internal remarks in the labels.
        label: l.label.replace(
          / · (requiere autorización|tratamiento de IVA pendiente)$/,
          "",
        ),
        detail: lineDetail(s, i),
        quantity: single
          ? ""
          : `${num(l.quantity)} ${l.unit === "camión" && l.quantity !== 1 ? "camiones" : l.unit}`,
        unitPrice:
          single || !l.quantity ? "" : money(net[i] / 100 / l.quantity),
        amount: money(net[i] / 100),
      };
    }),
    subtotal: money(s.subtotal),
    vatLabel: vatLabel(s),
    vat: money(s.vat),
    totalLabel: `Total${s.pending_tax ? " provisional" : ""}`,
    total: `${money(s.total)} MXN`,
    sections: [
      ...(s.conditions ? [{ label: "Condiciones", text: s.conditions }] : []),
      ...(s.access_note ? [{ label: "Entrega", text: s.access_note }] : []),
      // Nobody can accept a draft or a quote without validated issuer data.
      ...(s.accept_note && label === "COTIZACIÓN"
        ? [{ label: "Aceptación", text: s.accept_note }]
        : []),
    ],
    issuer: [
      ...(legal.length ? [legal.join(" · ")] : []),
      ...("tax_id" in s.issuer
        ? [`RFC: ${s.issuer.tax_id}`, s.issuer.address, s.issuer.contact]
        : []),
    ],
  };
}

/** The same quote as plain text, to paste in a chat. */
export function documentLines(doc: QuoteDocument): string[] {
  const t = quoteTicket(doc);
  return [
    t.brand,
    `${t.label} ${t.folio}`,
    ...[...t.recipient, ...t.dates].map((f) => `${f.label}: ${f.value}`),
    ...t.lines.map((l) =>
      [
        l.label,
        l.quantity && `${l.quantity} × ${l.unitPrice}`,
        l.amount,
        l.detail,
      ]
        .filter(Boolean)
        .join(" | "),
    ),
    `Subtotal (sin IVA): ${t.subtotal}`,
    `${t.vatLabel}: ${t.vat}`,
    `${t.totalLabel}: ${t.total}`,
    PRICE_NOTE,
    ...t.sections.map((x) => `${x.label}: ${x.text}`),
    ...t.issuer,
  ];
}
