import {
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setCharacterSpacing,
  setLineWidth,
  setStrokingColor,
  setTextRenderingMode,
  TextRenderingMode,
} from "pdf-lib";
import fontkit, { type Font } from "@pdf-lib/fontkit";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { QuoteDocument } from "./quote";
import { PRICE_NOTE, quoteTicket, type Ticket } from "./ticket";

/** Quote colors, from styles/_tokens.scss. */
const C = {
  navy: "#0e2240",
  primary: "#193f6e",
  accent: "#c02629",
  text: "#111827",
  muted: "#4b5563",
  onDark: "#cbd5e1",
  border: "#d1d5db",
  soft: "#f1f5f9",
  white: "#ffffff",
};
const W = 1080;
const PAD = 64;
const RIGHT = W - PAD;
/** The bundled font has one weight: bold text gets an outline this wide, per unit of size. */
const BOLD = 0.042;

interface TextStyle {
  size: number;
  color?: string;
  bold?: boolean;
  /** Extra space between characters. */
  track?: number;
}
type Item =
  | ({ t: "text"; x: number; y: number; text: string } & Required<TextStyle>)
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: string }
  | { t: "logo"; x: number; y: number; w: number; h: number };
export interface TicketLayout {
  width: number;
  height: number;
  items: Item[];
}

let bundledFont: Promise<{ bytes: Buffer; font: Font }> | undefined;
export function quoteFont() {
  bundledFont ??= readFile(
    path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf"),
  ).then((bytes) => ({ bytes, font: fontkit.create(bytes) }));
  return bundledFont;
}

const widthOf = (font: Font, text: string, size: number, track = 0) =>
  (font.layout(text).advanceWidth / font.unitsPerEm) * size +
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
export function ticketLayout(t: Ticket, font: Font): TicketLayout {
  const items: Item[] = [];
  const text = (x: number, y: number, value: string, style: TextStyle) => {
    if (value)
      items.push({
        t: "text",
        x,
        y,
        text: value,
        color: C.text,
        bold: false,
        track: 0,
        ...style,
      });
  };
  const textEnd = (x: number, y: number, value: string, style: TextStyle) =>
    text(x - widthOf(font, value, style.size, style.track), y, value, style);
  const rect = (x: number, y: number, w: number, h: number, fill: string) =>
    items.push({ t: "rect", x, y, w, h, fill });
  const wrap = (value: string, width: number, size: number) =>
    wrapText(font, value, width, size);
  const caption: TextStyle = {
    size: 18,
    color: C.muted,
    bold: true,
    track: 1.4,
  };

  // Letterhead
  const bandH = 184;
  rect(0, 0, W, bandH, C.navy);
  rect(0, bandH, W, 6, C.accent);
  // The file has empty margins: this puts the mark itself on the page margin.
  items.push({ t: "logo", x: PAD - 14, y: 48, w: 170, h: 88 });
  const brand = wrap(t.brand, 340, 27);
  brand.forEach((line, i) =>
    text(PAD + 186, 102 - (brand.length - 1) * 18 + i * 36, line, {
      size: 27,
      color: C.white,
      bold: true,
    }),
  );
  const title = t.label
    .split(" · ")
    .flatMap((part) => wrap(part, 440, 34));
  title.forEach((line, i) =>
    textEnd(RIGHT, 88 - (title.length - 1) * 20 + i * 40, line, {
      size: 34,
      color: C.white,
      bold: true,
      track: 2,
    }),
  );
  textEnd(RIGHT, 88 + (title.length - 1) * 20 + 40, t.folio, {
    size: 24,
    color: C.onDark,
  });
  let y = bandH + 6 + 44;

  // Who it is for, and until when. Without a customer the dates use both columns.
  const half = (W - PAD * 2 - 40) / 2;
  const columns = t.recipient.length
    ? [t.recipient, t.dates]
    : t.dates.map((date) => [date]);
  const start = y;
  columns.forEach((fields, col) => {
    const x = PAD + col * (half + 40);
    let top = start;
    for (const field of fields) {
      text(x, top + 18, field.label.toUpperCase(), caption);
      const value = wrap(field.value, half, 28);
      value.forEach((line, i) =>
        text(x, top + 54 + i * 36, line, { size: 28, bold: true }),
      );
      top += 54 + (value.length - 1) * 36 + 34;
    }
    y = Math.max(y, top);
  });
  y += 12;

  // Concepts
  const x = { concept: PAD + 20, quantity: 650, unit: 826, amount: RIGHT - 20 };
  rect(PAD, y, W - PAD * 2, 52, C.soft);
  text(x.concept, y + 33, "CONCEPTO", caption);
  textEnd(x.quantity, y + 33, "CANTIDAD", caption);
  textEnd(x.unit, y + 33, "P. UNITARIO", caption);
  textEnd(x.amount, y + 33, "IMPORTE", caption);
  y += 52;
  for (const line of t.lines) {
    const label = wrap(line.label, x.quantity - 150 - x.concept, 24);
    const detail = line.detail
      ? wrap(line.detail, x.quantity - 150 - x.concept, 20)
      : [];
    label.forEach((part, i) =>
      text(x.concept, y + 42 + i * 32, part, { size: 24, bold: true }),
    );
    textEnd(x.quantity, y + 42, line.quantity, { size: 24 });
    textEnd(x.unit, y + 42, line.unitPrice, { size: 24 });
    textEnd(x.amount, y + 42, line.amount, { size: 24, bold: true });
    y += 42 + (label.length - 1) * 32;
    for (const part of detail) {
      y += 30;
      text(x.concept, y, part, { size: 20, color: C.muted });
    }
    y += 26;
    rect(PAD, y, W - PAD * 2, 2, C.border);
    y += 2;
  }

  // Totals
  const totalLabel: TextStyle = {
    size: 22,
    color: C.white,
    bold: true,
    track: 1.4,
  };
  const totalText = t.totalLabel.toUpperCase();
  // Wide enough for the longest label next to its amount.
  const totals = Math.min(
    500,
    x.amount -
      54 -
      Math.max(
        widthOf(font, t.vatLabel, 24) + widthOf(font, t.vat, 24),
        widthOf(font, totalText, 22, totalLabel.track) +
          widthOf(font, t.total, 36),
      ),
  );
  y += 46;
  wrap(PRICE_NOTE, totals - PAD - 50, 20).forEach((line, i) =>
    text(x.concept, y + i * 28, line, { size: 20, color: C.muted }),
  );
  text(totals + 24, y, "Subtotal", { size: 24, color: C.muted });
  textEnd(x.amount, y, t.subtotal, { size: 24 });
  y += 42;
  text(totals + 24, y, t.vatLabel, { size: 24, color: C.muted });
  textEnd(x.amount, y, t.vat, { size: 24 });
  y += 28;
  rect(totals, y, RIGHT - totals, 92, C.navy);
  text(totals + 24, y + 54, totalText, totalLabel);
  textEnd(x.amount, y + 60, t.total, { size: 36, color: C.white, bold: true });
  y += 92 + 52;

  // Terms, one row each
  for (const section of t.sections) {
    rect(PAD, y, W - PAD * 2, 2, C.border);
    text(PAD, y + 42, section.label, {
      size: 22,
      color: C.primary,
      bold: true,
    });
    const body = wrap(section.text, RIGHT - 270, 22);
    body.forEach((line, i) => text(270, y + 42 + i * 32, line, { size: 22 }));
    y += 42 + (body.length - 1) * 32 + 30;
  }

  // Issuer
  const issuer = t.issuer.flatMap((line) => wrap(line, W - PAD * 2, 20));
  y += 8;
  const footH = issuer.length ? issuer.length * 30 + 52 : 0;
  rect(0, y, W, footH, C.soft);
  issuer.forEach((line, i) =>
    text(PAD, y + 46 + i * 30, line, {
      size: 20,
      color: C.muted,
      bold: i === 0,
    }),
  );
  y += footH;
  rect(0, y, W, 8, C.navy);
  return { width: W, height: y + 8, items };
}

async function logoPng() {
  // White, for the navy letterhead.
  return sharp(
    await readFile(path.join(process.cwd(), "public/logo-isotype-white.png")),
  )
    .resize({ width: 680 })
    .png()
    .toBuffer();
}

/** Text goes as outlines: the server does not need any installed font. */
function textPath(font: Font, it: Extract<Item, { t: "text" }>) {
  const k = it.size / font.unitsPerEm;
  const run = font.layout(it.text);
  let pen = it.x;
  let shapes = "";
  run.glyphs.forEach((glyph, i) => {
    const d = glyph.path.toSVG();
    if (d)
      shapes += `<path transform="translate(${pen.toFixed(2)} ${it.y}) scale(${k} ${-k})" d="${d}"/>`;
    pen += run.positions[i].xAdvance * k + it.track;
  });
  const outline = it.bold
    ? ` stroke="${it.color}" stroke-width="${BOLD * font.unitsPerEm}"`
    : "";
  return `<g fill="${it.color}"${outline}>${shapes}</g>`;
}

export function ticketSvg(
  layout: TicketLayout,
  font: Font,
  logoBase64: string,
) {
  const body = layout.items
    .map((it) => {
      if (it.t === "rect")
        return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="${it.fill}"/>`;
      if (it.t === "logo")
        return `<image href="data:image/png;base64,${logoBase64}" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}"/>`;
      return textPath(font, it);
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}"><rect width="${layout.width}" height="${layout.height}" fill="${C.white}"/>${body}</svg>`;
}

export async function quotePng(doc: QuoteDocument) {
  const { font } = await quoteFont();
  const layout = ticketLayout(quoteTicket(doc), font);
  const svg = ticketSvg(layout, font, (await logoPng()).toString("base64"));
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const pdfColor = (hex: string) =>
  rgb(
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  );

export async function quotePdf(doc: QuoteDocument) {
  const bundled = await quoteFont();
  const layout = ticketLayout(quoteTicket(doc), bundled.font);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(bundled.bytes, { subset: true });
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
    else {
      const color = pdfColor(it.color);
      page.pushOperators(
        pushGraphicsState(),
        setCharacterSpacing(it.track * k),
        ...(it.bold
          ? [
              setTextRenderingMode(TextRenderingMode.FillAndOutline),
              setLineWidth(it.size * k * BOLD),
              setStrokingColor(color),
            ]
          : []),
      );
      page.drawText(it.text, {
        x: it.x * k,
        y: Y(it.y),
        size: it.size * k,
        font,
        color,
      });
      page.pushOperators(popGraphicsState());
    }
  }
  pdf.setTitle(`Cotización ${doc.folio}`);
  return pdf.save();
}
