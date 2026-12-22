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
import { quoteTicket, type Ticket } from "./ticket";

/** Quote colors, from styles/_tokens.scss. */
const C = {
  navy: "#0e2240",
  accent: "#c02629",
  text: "#111827",
  muted: "#4b5563",
  onDark: "#cbd5e1",
  border: "#d1d5db",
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
  const inner = W - PAD * 2;
  let y = 0;
  const divider = () => rect(PAD, y, inner, 2, C.border);

  // Letterhead: who quotes, and which document it is
  const bandH = 160;
  rect(0, 0, W, bandH, C.navy);
  rect(0, bandH, W, 6, C.accent);
  // The file has empty margins: this puts the mark itself on the page margin.
  items.push({ t: "logo", x: PAD - 14, y: 36, w: 170, h: 88 });
  const brand = wrap(t.brand, 340, 26);
  brand.forEach((line, i) =>
    text(PAD + 186, 89 - (brand.length - 1) * 17 + i * 34, line, {
      size: 26,
      color: C.white,
      bold: true,
    }),
  );
  const title = t.label.split(" · ").flatMap((part) => wrap(part, 440, 28));
  title.forEach((line, i) =>
    textEnd(RIGHT, 74 - (title.length - 1) * 17 + i * 34, line, {
      size: 28,
      color: C.white,
      bold: true,
      track: 2,
    }),
  );
  textEnd(RIGHT, 74 + (title.length - 1) * 17 + 36, `${t.folio} · ${t.date}`, {
    size: 22,
    color: C.onDark,
  });
  y = bandH + 6;

  // Who it is for
  if (t.customer || t.project) {
    y += 24;
    for (const line of wrap(t.customer ?? "", inner, 30)) {
      if (!line) continue;
      y += 40;
      text(PAD, y, line, { size: 30 });
    }
    for (const line of wrap(t.project ?? "", inner, 24)) {
      if (!line) continue;
      y += 36;
      text(PAD, y, line, { size: 24, color: C.muted });
    }
  }

  // The answer: how much, and until when
  y += 78;
  text(PAD, y, t.totalLabel, { size: 26, color: C.muted });
  y += 100;
  const [amount, currency] = t.total.split(" ");
  text(PAD, y, amount, { size: 100, color: C.navy, bold: true });
  text(PAD + widthOf(font, amount, 100) + 20, y, currency, {
    size: 30,
    color: C.muted,
  });
  y += 56;
  text(PAD, y, t.validity, { size: 26 });
  y += 60;
  divider();

  // What it covers
  y += 14;
  for (const line of t.lines) {
    y += 50;
    if (line.amount) textEnd(RIGHT, y, line.amount, { size: 28 });
    const room =
      inner - (line.amount ? widthOf(font, line.amount, 28) + 40 : 0);
    wrap(line.label, room, 28).forEach((part, i) => {
      if (i) y += 36;
      text(PAD, y, part, { size: 28, bold: true });
    });
    if (line.detail)
      for (const part of wrap(line.detail, room, 24)) {
        y += 36;
        text(PAD, y, part, { size: 24, color: C.muted });
      }
    y += 10;
  }
  if (t.accept || t.conditions) {
    y += 48;
    divider();
  }

  const small = (value: string, size: number) => {
    for (const line of wrap(value, inner, size)) {
      y += Math.round(size * 1.5);
      text(PAD, y, line, { size, color: C.muted });
    }
  };

  // What to do next
  if (t.accept) {
    y += 20;
    for (const line of wrap(t.accept.title, inner, 30)) {
      y += 42;
      text(PAD, y, line, { size: 30, color: C.navy, bold: true });
    }
    y += 4;
    small(t.accept.terms, 22);
  }
  if (t.conditions) {
    y += t.accept ? 4 : 20;
    small(t.conditions, 22);
  }

  // Issuer
  if (t.issuer.length) {
    y += 44;
    for (const line of t.issuer) small(line, 20);
  }
  y += 48;
  return { width: W, height: y, items };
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
