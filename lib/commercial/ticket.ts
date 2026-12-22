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
  /** Prices include VAT, so the lines add up to the total. */
  lines: { label: string; detail: string; amount: string | null }[];
  accept: { title: string; terms: string } | null;
  conditions: string | null;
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
const num = (n: number) =>
  n.toLocaleString("es-MX", { maximumFractionDigits: 3 });

type Snapshot = QuoteDocument["snapshot"];

function lineDetail(s: Snapshot, i: number) {
  const line = s.lines[i];
  if (line.unit === "oferta" || !line.quantity) return "";
  const truck = line.unit === "camión";
  const unit = truck && line.quantity !== 1 ? "camiones" : line.unit;
  const requested = (s.inputs as Partial<Snapshot["inputs"]> | undefined)
    ?.volume;
  const asked =
    i === 0 && typeof requested === "number" && requested !== line.quantity
      ? ` · solicitado: ${num(requested)} m³`
      : "";
  const pending = truck && s.pending_tax ? " · IVA por definir" : "";
  return `${num(line.quantity)} ${unit} × ${money(line.amount / line.quantity)}${asked}${pending}`;
}

export function quoteTicket(doc: QuoteDocument): Ticket {
  const s = doc.snapshot;
  const label = documentStatus(doc);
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
    totalLabel: s.pending_tax
      ? "Total provisional · falta el IVA del flete"
      : `Total · incluye ${money(s.vat)} de IVA`,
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
      detail: lineDetail(s, i),
      // With a single line it would repeat the total.
      amount: s.lines.length > 1 ? money(l.amount) : null,
    })),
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
    ...t.lines.map((l) =>
      [l.label, l.detail, l.amount].filter(Boolean).join(" | "),
    ),
    ...(t.accept ? [t.accept.title, t.accept.terms] : []),
    ...optional(t.conditions),
    ...t.issuer,
  ];
}
