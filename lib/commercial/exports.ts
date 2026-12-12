import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { QuoteDocument } from "./quote";
import { quoteTicket, type Ticket } from "./ticket";
const xml = (s: string) =>
  s.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
export function wrapText(text: string, maxChars = 90): string[] {
  return text.split("\n").flatMap((part) => {
    if (!part) return [""];
    const lines: string[] = [];
    let current = "";
    for (const word of part.split(/\s+/)) {
      if (current.length + word.length + 1 > maxChars && current) {
        lines.push(current);
        current = "";
      }
      for (let offset = 0; offset < word.length; offset += maxChars) {
        const chunk = word.slice(offset, offset + maxChars);
        if (offset > 0 && current) {
          lines.push(current);
          current = "";
        }
        current += (current ? " " : "") + chunk;
      }
    }
    if (current) lines.push(current);
    return lines;
  });
}

/** Ticket colors, from styles/_tokens.scss. */
const C = {
  navy: "#0e2240",
  primary: "#193f6e",
  accent: "#c02629",
  text: "#111827",
  muted: "#4b5563",
  border: "#d1d5db",
  soft: "#f9fafb",
  white: "#ffffff",
};
const W = 1080;
const PAD = 64;
type Item =
  | {
      t: "text";
      x: number;
      y: number;
      text: string;
      size: number;
      color: string;
      bold?: boolean;
      end?: boolean;
    }
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: string }
  | { t: "rule"; y: number; dashed?: boolean }
  | { t: "logo"; x: number; y: number; w: number; h: number };
export interface TicketLayout {
  width: number;
  height: number;
  items: Item[];
}
/** Characters that fit in `width` at `size`, for a sans font. */
const fit = (width: number, size: number) =>
  Math.max(8, Math.floor(width / (size * 0.53)));

/** One ticket design in 1080-wide units, drawn by both the PNG and the PDF. */
export function ticketLayout(t: Ticket): TicketLayout {
  const items: Item[] = [];
  const text = (
    x: number,
    y: number,
    value: string,
    size: number,
    color = C.text,
    extra: { bold?: boolean; end?: boolean } = {},
  ) => items.push({ t: "text", x, y, text: value, size, color, ...extra });
  const right = W - PAD;
  items.push({ t: "logo", x: PAD, y: 30, w: 300, h: 90 });
  text(right, 70, t.date, 26, C.text, { end: true });
  text(right, 106, t.validity, 24, C.accent, { end: true, bold: true });
  text(PAD, 170, t.label, 32, C.primary, { bold: true });
  text(PAD, 210, t.folio, 26, C.muted);
  let y = 240;
  items.push({ t: "rule", y, dashed: true });
  y += 50;
  text(PAD, y, "DETALLES DEL PRODUCTO", 22, C.muted, { bold: true });
  y += 20;
  const colW = (W - PAD * 2 - 32) / 2;
  for (let i = 0; i < t.specs.length; i += 2) {
    const pair = t.specs
      .slice(i, i + 2)
      .map((spec) => ({ spec, lines: wrapText(spec.value, fit(colW, 28)) }));
    pair.forEach(({ spec, lines }, col) => {
      const x = PAD + col * (colW + 32);
      text(x, y + 32, spec.label.toUpperCase(), 20, C.muted);
      lines.forEach((line, j) =>
        text(x, y + 68 + j * 32, line, 28, C.text, { bold: true }),
      );
    });
    y += 64 + Math.max(...pair.map((p) => p.lines.length)) * 32 + 8;
  }
  y += 24;
  items.push({ t: "rule", y });
  y += 16;
  for (const line of t.lines) {
    const label = wrapText(line.label, fit(W - PAD * 2 - 260, 26));
    label.forEach((part, j) => text(PAD, y + 36 + j * 32, part, 26));
    text(right, y + 36, line.amount, 26, C.text, { end: true, bold: true });
    y += 36 + (label.length - 1) * 32 + 32;
    text(PAD, y, line.detail, 22, C.muted);
    y += 24;
  }
  items.push({ t: "rule", y });
  y += 44;
  text(PAD, y, "Subtotal (sin IVA)", 26, C.muted);
  text(right, y, t.subtotal, 26, C.text, { end: true });
  y += 44;
  text(PAD, y, t.vatLabel, 26, C.muted);
  text(right, y, t.vat, 26, C.text, { end: true });
  y += 32;
  items.push({ t: "rect", x: 0, y, w: W, h: 110, fill: C.navy });
  text(PAD, y + 68, t.totalLabel.toUpperCase(), 28, C.white, { bold: true });
  text(right, y + 72, t.total, 44, C.white, { end: true, bold: true });
  y += 110 + 24;
  for (const note of t.notes)
    for (const line of wrapText(note, fit(W - PAD * 2, 22))) {
      y += 32;
      text(PAD, y, line, 22, C.muted);
    }
  y += 32;
  items.push({ t: "rule", y, dashed: true });
  for (const line of t.issuer.flatMap((l) => wrapText(l, fit(W - PAD * 2, 22)))) {
    y += 34;
    text(PAD, y, line, 22, C.muted);
  }
  return { width: W, height: y + 48, items };
}

async function logoPng() {
  return sharp(
    await readFile(path.join(process.cwd(), "public/logo-horizontal.png")),
  )
    .png()
    .toBuffer();
}

export function ticketSvg(layout: TicketLayout, logoBase64: string) {
  const body = layout.items
    .map((it) => {
      if (it.t === "rect")
        return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="${it.fill}"/>`;
      if (it.t === "rule")
        return `<line x1="${PAD}" y1="${it.y}" x2="${W - PAD}" y2="${it.y}" stroke="${C.border}" stroke-width="2"${it.dashed ? ' stroke-dasharray="10 8"' : ""}/>`;
      if (it.t === "logo")
        return `<image href="data:image/png;base64,${logoBase64}" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}"/>`;
      return `<text x="${it.x}" y="${it.y}" font-size="${it.size}" fill="${it.color}"${it.bold ? ' font-weight="700"' : ""}${it.end ? ' text-anchor="end"' : ""}>${xml(it.text)}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" font-family="Arial, sans-serif"><rect width="${layout.width}" height="${layout.height}" fill="${C.white}"/>${body}</svg>`;
}

export async function quotePng(doc: QuoteDocument) {
  const layout = ticketLayout(quoteTicket(doc));
  const svg = ticketSvg(layout, (await logoPng()).toString("base64"));
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const pdfColor = (hex: string) =>
  rgb(
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  );

export async function quotePdf(doc: QuoteDocument) {
  const layout = ticketLayout(quoteTicket(doc));
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(
    await readFile(
      path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf"),
    ),
    { subset: true },
  );
  const logo = await pdf.embedPng(await logoPng());
  // Same layout as the image, scaled to an A4-wide page as tall as the ticket.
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
    else if (it.t === "rule")
      page.drawLine({
        start: { x: PAD * k, y: Y(it.y) },
        end: { x: (W - PAD) * k, y: Y(it.y) },
        thickness: 1,
        color: pdfColor(C.border),
        dashArray: it.dashed ? [5, 4] : undefined,
      });
    else if (it.t === "logo")
      page.drawImage(logo, {
        x: it.x * k,
        y: Y(it.y + it.h),
        width: it.w * k,
        height: it.h * k,
      });
    else {
      const size = it.size * k;
      const width = font.widthOfTextAtSize(it.text, size);
      page.drawText(it.text, {
        x: it.end ? it.x * k - width : it.x * k,
        y: Y(it.y),
        size,
        font,
        color: pdfColor(it.color),
      });
    }
  }
  pdf.setTitle(`${doc.folio} revisión ${doc.revision}`);
  return pdf.save();
}
