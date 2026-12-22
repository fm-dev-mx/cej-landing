import { PDFDocument, rgb, setCharacterSpacing, type PDFFont } from "pdf-lib";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { QuoteDocument } from "./quote";
import { quoteTicket, type Ticket } from "./ticket";
import { WHATSAPP_PATH } from "@/components/ui/Icon/WhatsAppIcon";

/** Quote colors, from styles/_tokens.scss. */
const C = {
  navy: "#0e2240",
  text: "#111827",
  muted: "#4b5563",
  onDark: "#cbd5e1",
  panel: "#f1f4f8",
  border: "#d1d5db",
  whatsapp: "#1fa855",
  white: "#ffffff",
};
const W = 1080;
const PAD = 72;
const RIGHT = W - PAD;
const INNER = RIGHT - PAD;

/** Geist is the site's typeface; Noto covers names with letters Geist lacks. */
const FILES = {
  regular: () => load(path.join(process.cwd(), "public/fonts/Geist-Regular.ttf")),
  semibold: () =>
    load(path.join(process.cwd(), "public/fonts/Geist-SemiBold.ttf")),
  bold: () => load(path.join(process.cwd(), "public/fonts/Geist-Bold.ttf")),
  fallback: () =>
    load(path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf")),
};
type Face = keyof typeof FILES;
export type QuoteFonts = Record<Face, { bytes: Buffer; font: Font }>;

async function load(file: string) {
  const bytes = await readFile(file);
  return { bytes, font: fontkit.create(bytes) };
}
let bundledFonts: Promise<QuoteFonts> | undefined;
export function quoteFonts() {
  bundledFonts ??= Promise.all([
    FILES.regular(),
    FILES.semibold(),
    FILES.bold(),
    FILES.fallback(),
  ]).then(([regular, semibold, bold, fallback]) => ({
    regular,
    semibold,
    bold,
    fallback,
  }));
  return bundledFonts;
}

interface TextStyle {
  size: number;
  color?: string;
  face?: Face;
  /** Extra space between characters. */
  track?: number;
}
type Item =
  | ({ t: "text"; x: number; y: number; text: string } & Required<TextStyle>)
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: string }
  | { t: "logo"; x: number; y: number; w: number; h: number }
  | { t: "whatsapp"; x: number; y: number; size: number };
export interface TicketLayout {
  width: number;
  height: number;
  items: Item[];
}

/** Figures of equal width, so amounts line up in their column. */
const FEATURES = { tnum: true };
const shape = (font: Font, text: string) => font.layout(text, FEATURES);

export const widthOf = (font: Font, text: string, size: number, track = 0) =>
  (shape(font, text).advanceWidth / font.unitsPerEm) * size +
  track * [...text].length;

/** Breaks text to a real width; a single word wider than the column is split. */
export function wrapText(
  font: Font,
  text: string,
  width: number,
  size: number,
): string[] {
  const fits = (value: string) => widthOf(font, value, size) <= width;
  const lines: string[] = [];
  for (const part of text.split("\n")) {
    let current = "";
    for (const word of part.split(/\s+/).filter(Boolean)) {
      const next = current ? `${current} ${word}` : word;
      if (fits(next)) {
        current = next;
        continue;
      }
      if (current) lines.push(current);
      current = "";
      for (const char of word) {
        if (current && !fits(current + char)) {
          lines.push(current);
          current = "";
        }
        current += char;
      }
    }
    lines.push(current);
  }
  return lines;
}

/** One quote design in 1080-wide units, drawn by both the PNG and the PDF. */
export function ticketLayout(t: Ticket, fonts: QuoteFonts): TicketLayout {
  const items: Item[] = [];
  const rect = (x: number, y: number, w: number, h: number, fill: string) =>
    items.push({ t: "rect", x, y, w, h, fill });
  const faceFor = (value: string, face: Face = "regular"): Face =>
    [...value].every(
      (char) =>
        /\s/.test(char) ||
        fonts[face].font.hasGlyphForCodePoint(char.codePointAt(0)!),
    )
      ? face
      : "fallback";
  const measure = (value: string, s: TextStyle) =>
    widthOf(fonts[faceFor(value, s.face)].font, value, s.size, s.track);
  const text = (x: number, y: number, value: string, style: TextStyle) =>
    items.push({
      t: "text",
      x,
      y,
      text: value,
      color: C.text,
      track: 0,
      ...style,
      face: faceFor(value, style.face),
    });
  const textEnd = (x: number, y: number, value: string, style: TextStyle) =>
    text(x - measure(value, style), y, value, style);
  /** Wrapped text from the first baseline; returns the last one. */
  const block = (
    x: number,
    y: number,
    value: string,
    width: number,
    style: TextStyle,
  ) => {
    const step = Math.round(style.size * 1.32);
    const { font } = fonts[faceFor(value, style.face)];
    const lines = wrapText(font, value, width, style.size);
    lines.forEach((line, i) => text(x, y + i * step, line, style));
    return y + (lines.length - 1) * step;
  };
  const caption = { size: 23, color: C.muted };
  /** Small caption over its value; returns the last baseline. */
  const field = (
    x: number,
    y: number,
    f: { label: string; value: string },
    width: number,
    style: TextStyle,
  ) => {
    const top = block(x, y, f.label, width, caption);
    return block(x, top + 48, f.value, width, style);
  };

  // Letterhead: who quotes, and which document it is
  items.push({ t: "logo", x: PAD, y: 64, w: LOGO.w, h: LOGO.h });
  textEnd(RIGHT, 110, t.label, {
    size: 50,
    color: C.navy,
    face: "semibold",
    track: -1,
  });
  textEnd(RIGHT, 152, `${t.folio} · ${t.date}`, { size: 27, color: C.muted });
  let y = 204;

  // Who it is for, on its own panel so it never reads as part of the concepts
  const parties = [
    t.customer && { label: "Cliente", value: t.customer },
    t.project && { label: "Obra", value: t.project },
  ].filter((party) => !!party);
  if (parties.length) {
    const gap = 48;
    const width = (INNER - gap * (parties.length - 1)) / parties.length;
    const at = items.length;
    const last = Math.max(
      ...parties.map((party, i) =>
        field(PAD + i * (width + gap), y + 56, party, width, {
          size: 28,
        }),
      ),
    );
    const h = last + 42 - y;
    items.splice(at, 0, { t: "rect", x: 0, y, w: W, h, fill: C.panel });
    y += h;
  }

  // What it covers
  const priced = t.lines.some((line) => line.amount);
  y += 62;
  text(PAD, y, "Concepto", caption);
  if (priced) textEnd(RIGHT, y, "Importe", caption);
  y += 24;
  for (const line of t.lines) {
    rect(PAD, y, INNER, 2, C.border);
    y += 58;
    const amount = { size: 34 };
    if (line.amount) textEnd(RIGHT, y, line.amount, amount);
    const room =
      INNER - (line.amount ? measure(line.amount, amount) + 40 : 0);
    y = block(PAD, y, line.label, room, { size: 34, face: "semibold" });
    for (const detail of line.details)
      y = block(PAD, y + 41, detail, room, { size: 29, color: C.muted });
    y += 32;
  }

  // The answer: how much, and until when
  y += 24;
  rect(0, y, W, 190, C.navy);
  const label = { size: 34, color: C.white, face: "semibold" as const };
  const total = { size: 70, color: C.white, face: "bold" as const, track: -2 };
  while (measure(t.total, total) + measure(t.totalLabel, label) + 40 > INNER)
    total.size -= 4;
  text(PAD, y + 92, t.totalLabel, label);
  textEnd(RIGHT, y + 92, t.total, total);
  const note = { size: 27, color: C.onDark };
  text(PAD, y + 145, t.validity, note);
  textEnd(RIGHT, y + 145, t.taxNote, note);
  y += 190;

  // Payment, and the phone to call or write to
  const phone = { size: 38, color: C.navy, face: "semibold" as const };
  const icon = t.contact?.whatsapp ? { size: 34, room: 46 } : null;
  if (t.conditions || t.contact) {
    y += 68;
    const most = t.conditions ? 400 : INNER;
    const iconW = icon?.room ?? 0;
    while (
      t.contact &&
      phone.size > 28 &&
      measure(t.contact.value, phone) + iconW >= most
    )
      phone.size -= 1;
    const contactW = t.contact
      ? Math.min(
          most,
          Math.ceil(
            Math.max(
              measure(t.contact.label, caption),
              measure(t.contact.value, phone) + iconW,
            ),
          ) + 1,
        )
      : 0;
    const top = y;
    if (t.conditions)
      y = field(
        PAD,
        top,
        t.conditions,
        INNER - (contactW ? contactW + 48 : 0),
        { size: 28 },
      );
    if (t.contact) {
      const x = t.conditions ? RIGHT - contactW : PAD;
      const first = block(x, top, t.contact.label, contactW, caption) + 48;
      if (icon)
        items.push({ t: "whatsapp", x, y: first - 30, size: icon.size });
      y = Math.max(
        y,
        block(x + iconW, first, t.contact.value, contactW - iconW, phone),
      );
    }
    y += 46;
  }

  // Terms and issuer
  const legal = [t.terms, t.issuer].filter((line) => !!line);
  if (legal.length) {
    if (t.conditions || t.contact) rect(PAD, y, INNER, 2, C.border);
    y += 14;
    for (const line of legal)
      y = block(PAD, y + 36, line!, INNER, { size: 24, color: C.muted });
  }
  y += 56;
  return { width: W, height: y, items };
}

const LOGO = { w: 196, h: 92 };
const logoPng = () =>
  readFile(path.join(process.cwd(), "public/logo-isotype.png"));

/** Text goes as outlines: the server does not need any installed font. */
function textPath(font: Font, it: Extract<Item, { t: "text" }>) {
  const k = it.size / font.unitsPerEm;
  const run = shape(font, it.text);
  let pen = it.x;
  let shapes = "";
  run.glyphs.forEach((glyph, i) => {
    const d = glyph.path.toSVG();
    if (d)
      shapes += `<path transform="translate(${pen.toFixed(2)} ${it.y}) scale(${k} ${-k})" d="${d}"/>`;
    pen += run.positions[i].xAdvance * k + it.track;
  });
  return `<g fill="${it.color}">${shapes}</g>`;
}

export function ticketSvg(
  layout: TicketLayout,
  fonts: QuoteFonts,
  logoBase64: string,
) {
  const body = layout.items
    .map((it) => {
      if (it.t === "rect")
        return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="${it.fill}"/>`;
      if (it.t === "logo")
        return `<image href="data:image/png;base64,${logoBase64}" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}"/>`;
      if (it.t === "whatsapp")
        return `<path transform="translate(${it.x} ${it.y}) scale(${it.size / 24})" fill="${C.whatsapp}" d="${WHATSAPP_PATH}"/>`;
      return textPath(fonts[it.face].font, it);
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}"><rect width="${layout.width}" height="${layout.height}" fill="${C.white}"/>${body}</svg>`;
}

export async function quotePng(doc: QuoteDocument) {
  const fonts = await quoteFonts();
  const layout = ticketLayout(quoteTicket(doc), fonts);
  const svg = ticketSvg(layout, fonts, (await logoPng()).toString("base64"));
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const pdfColor = (hex: string) =>
  rgb(
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  );

export async function quotePdf(doc: QuoteDocument) {
  const fonts = await quoteFonts();
  const layout = ticketLayout(quoteTicket(doc), fonts);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const embedded: Partial<Record<Face, PDFFont>> = {};
  const logo = await pdf.embedPng(await logoPng());
  // Same layout as the image, scaled to an A4-wide page as tall as the quote.
  const k = 595 / layout.width;
  const pageH = Math.ceil(layout.height * k);
  const page = pdf.addPage([595, pageH]);
  const Y = (y: number) => pageH - y * k;
  for (const it of layout.items) {
    if (it.t === "rect")
      page.drawRectangle({
        x: it.x * k,
        y: Y(it.y + it.h),
        width: it.w * k,
        height: it.h * k,
        color: pdfColor(it.fill),
      });
    else if (it.t === "logo")
      page.drawImage(logo, {
        x: it.x * k,
        y: Y(it.y + it.h),
        width: it.w * k,
        height: it.h * k,
      });
    else if (it.t === "whatsapp")
      page.drawSvgPath(WHATSAPP_PATH, {
        x: it.x * k,
        y: Y(it.y),
        scale: (it.size / 24) * k,
        color: pdfColor(C.whatsapp),
      });
    else {
      const font = (embedded[it.face] ??= await pdf.embedFont(
        fonts[it.face].bytes,
        { subset: true, features: FEATURES },
      ));
      // pdf-lib writes no kerning: spread it so each text keeps its drawn width.
      const drawn = widthOf(fonts[it.face].font, it.text, it.size, it.track) * k;
      const plain = font.widthOfTextAtSize(it.text, it.size * k);
      page.pushOperators(
        setCharacterSpacing((drawn - plain) / [...it.text].length),
      );
      page.drawText(it.text, {
        x: it.x * k,
        y: Y(it.y),
        size: it.size * k,
        font,
        color: pdfColor(it.color),
      });
    }
  }
  pdf.setTitle(`Cotización ${doc.folio}`);
  return pdf.save();
}
