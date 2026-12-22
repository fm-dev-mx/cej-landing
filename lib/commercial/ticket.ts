import { documentStatus, money, type QuoteDocument } from "./quote";

interface Field {
  label: string;
  value: string;
}
/**
 * One quote revision as the customer reads it: who it is for, what it covers,
 * the total and until when. Same content on screen, image, PDF and text.
 */
export interface Ticket {
  label: string;
  folio: string;
  date: string;
  brand: string;
  customer: string | null;
  project: string | null;
  /** Prices include VAT, so the lines add up to the total. */
  lines: { label: string; details: string[]; amount: string | null }[];
  totalLabel: string;
  total: string;
  taxNote: string;
  validity: string;
  conditions: Field | null;
  contact: (Field & { whatsapp: boolean }) | null;
  terms: string | null;
  issuer: string | null;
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
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

type Snapshot = QuoteDocument["snapshot"];

function ticketLine(s: Snapshot, i: number): Ticket["lines"][number] {
  const line = s.lines[i];
  // Older revisions stored internal remarks in the labels.
  const [label, ...notes] = line.label
    .replace(/ · (requiere autorización|tratamiento de IVA pendiente)$/, "")
    .split(" · ")
    .map(capital);
  const priced = line.unit !== "oferta" && line.quantity;
  const truck = line.unit === "camión";
  const requested = (s.inputs as Partial<Snapshot["inputs"]> | undefined)
    ?.volume;
  if (
    priced &&
    i === 0 &&
    typeof requested === "number" &&
    requested !== line.quantity
  )
    notes.push(`Solicitado: ${num(requested)} m³`);
  if (truck && s.pending_tax) notes.push("IVA por definir");
  const unit = truck && line.quantity !== 1 ? "camiones" : line.unit;
  return {
    label,
    details: [
      priced
        ? `${num(line.quantity)} ${unit} × ${money(line.amount / line.quantity)}`
        : "",
      notes.join(". "),
    ].filter(Boolean),
    // With a single line it would repeat the total.
    amount: s.lines.length > 1 ? money(line.amount) : null,
  };
}

/** One sentence about payment reads as "Pago"; anything else keeps its full text. */
function conditionsField(text: string): Field {
  const payment = /^Pago ([^.]+)\.?$/.exec(text);
  return payment
    ? { label: "Pago", value: capital(payment[1]) }
    : { label: "Condiciones", value: text };
}

/** The phone among the contacts of the profile, or the first one if none has it. */
function contactField(text: string): NonNullable<Ticket["contact"]> {
  const contacts = text.split(/\s*;\s*/);
  const isPhone = (part: string) =>
    !part.includes("@") && /(\d[\s().-]*){10}/.test(part);
  const contact = contacts.find(isPhone) ?? contacts[0];
  const whatsapp = isPhone(contact) && /whatsapp/i.test(contact);
  const [, label, value] = /^([^:]+):\s+(.+)$/.exec(contact) ?? [];
  return label
    ? { label, value, whatsapp }
    : { label: "Contacto", value: contact, whatsapp };
}

export function quoteTicket(doc: QuoteDocument): Ticket {
  const s = doc.snapshot;
  const status = documentStatus(doc);
  // The commercial name and the legal name are stored together, split by " · ".
  const [brand, ...legal] = s.issuer.name.split(" · ");
  const issuer = "tax_id" in s.issuer ? s.issuer : null;
  if (issuer) legal.push(`RFC ${issuer.tax_id}`);
  return {
    label: capital(status.toLowerCase()),
    folio:
      doc.revision > 1 ? `${doc.folio} · revisión ${doc.revision}` : doc.folio,
    date: day(s.issued_at),
    brand,
    customer: doc.customer || null,
    project: doc.project || null,
    lines: s.lines.map((_, i) => ticketLine(s, i)),
    totalLabel: s.pending_tax ? "Total provisional" : "Total",
    total: money(s.total),
    taxNote: s.pending_tax
      ? "MXN, IVA del flete por definir"
      : `MXN, incluye ${money(s.vat)} de IVA`,
    validity: s.valid_until
      ? `Vigente hasta el ${day(s.valid_until)}`
      : "Vigencia por confirmar",
    conditions: s.conditions ? conditionsField(s.conditions) : null,
    contact: issuer ? contactField(issuer.contact) : null,
    // A draft or a quote without validated issuer data offers no terms yet.
    terms: (status === "COTIZACIÓN" && s.terms_note) || null,
    issuer: legal.join(" · ") || null,
  };
}

/** The same quote as plain text, to paste in a chat. */
export function documentLines(doc: QuoteDocument): string[] {
  const t = quoteTicket(doc);
  const optional = (value: string | null) => (value ? [value] : []);
  const field = (f: Field | null) => (f ? [`${f.label}: ${f.value}`] : []);
  return [
    t.brand,
    `${t.label} ${t.folio} · ${t.date}`,
    ...field(t.customer ? { label: "Cliente", value: t.customer } : null),
    ...field(t.project ? { label: "Obra", value: t.project } : null),
    ...t.lines.map((l) =>
      [l.label, ...l.details, l.amount].filter(Boolean).join(" | "),
    ),
    `${t.totalLabel}: ${t.total} ${t.taxNote}`,
    t.validity,
    ...field(t.conditions),
    ...field(t.contact),
    ...optional(t.terms),
    ...optional(t.issuer),
  ];
}
