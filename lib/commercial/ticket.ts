import { documentStatus, money, type QuoteDocument } from "./quote";

/**
 * One quote revision as the customer reads it, most important first: the total,
 * what it covers, until when, and how to accept. Same content on screen, image, PDF and text.
 */
export interface Ticket {
  label: string;
  folio: string;
  date: string;
  brand: string;
  customer: string | null;
  project: string | null;
  totalLabel: string;
  total: string;
  validity: string;
  /** Amounts before VAT, so the lines add up to the subtotal. */
  lines: { label: string; detail: string; amount: string }[];
  /** Only when it adds something: with one line it repeats its amount. */
  subtotal: string | null;
  vatLabel: string;
  vat: string;
  accept: { title: string; terms: string } | null;
  conditions: string | null;
  issuer: string[];
}

export const LINES_LABEL = "Detalle";
export const PRICE_NOTE = "Precios sin IVA";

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

function lineDetail(s: Snapshot, i: number, net: number) {
  const line = s.lines[i];
  if (line.unit === "oferta" || !line.quantity) return "";
  if (isFreight(s, line) && s.freight) {
    const tax = s.pending_tax
      ? "· IVA por definir"
      : s.freight_tax === "additional"
        ? "más IVA"
        : "con IVA";
    // The customer knows the rate per truck, not its amount before VAT.
    return `${num(line.quantity)} ${line.quantity === 1 ? "camión" : "camiones"} × ${money(s.freight.rate)} ${tax}`;
  }
  const requested = (s.inputs as Partial<Snapshot["inputs"]> | undefined)
    ?.volume;
  const asked =
    i === 0 && typeof requested === "number" && requested !== line.quantity
      ? ` · solicitado: ${num(requested)} m³`
      : "";
  return `${num(line.quantity)} ${line.unit} × ${money(net / 100 / line.quantity)}${asked}`;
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
    date: day(s.issued_at),
    brand,
    customer: doc.customer || null,
    project: doc.project || null,
    totalLabel: s.pending_tax ? "Total provisional" : "Total con IVA",
    total: `${money(s.total)} MXN`,
    validity: s.valid_until
      ? `Precio vigente hasta el ${day(s.valid_until)}`
      : "Vigencia por confirmar",
    lines: s.lines.map((l, i) => ({
      // Older revisions stored internal remarks in the labels.
      label: l.label.replace(
        / · (requiere autorización|tratamiento de IVA pendiente)$/,
        "",
      ),
      detail: lineDetail(s, i, net[i]),
      amount: money(net[i] / 100),
    })),
    subtotal: s.lines.length > 1 ? money(s.subtotal) : null,
    vatLabel: vatLabel(s),
    vat: money(s.vat),
    // Nobody can accept a draft or a quote without validated issuer data.
    accept:
      s.accept_note && s.terms_note && label === "COTIZACIÓN"
        ? { title: s.accept_note, terms: s.terms_note }
        : null,
    conditions: s.conditions || null,
    issuer:
      "tax_id" in s.issuer
        ? [
            [...legal, `RFC ${s.issuer.tax_id}`].join(" · "),
            s.issuer.address,
            s.issuer.contact,
          ]
        : legal,
  };
}

/** The same quote as plain text, to paste in a chat. */
export function documentLines(doc: QuoteDocument): string[] {
  const t = quoteTicket(doc);
  const optional = (value: string | null, prefix = "") =>
    value ? [`${prefix}${value}`] : [];
  return [
    t.brand,
    `${t.label} ${t.folio} · ${t.date}`,
    ...optional(t.customer, "Cliente: "),
    ...optional(t.project, "Obra: "),
    `${t.totalLabel}: ${t.total}`,
    t.validity,
    `${LINES_LABEL} · ${PRICE_NOTE}`,
    ...t.lines.map((l) =>
      [l.label, l.detail, l.amount].filter(Boolean).join(" | "),
    ),
    ...optional(t.subtotal, "Subtotal: "),
    `${t.vatLabel}: ${t.vat}`,
    ...(t.accept ? [t.accept.title, t.accept.terms] : []),
    ...optional(t.conditions),
    ...t.issuer,
  ];
}
