import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as fontkit from "fontkit";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { formatPaise } from "./money.ts";
import type { InvoiceItem } from "./types.ts";

export interface PdfInvoice {
  shop: { name: string; phone: string; gstin: string | null; address: string | null };
  number: string;
  createdAt: Date;
  customerName: string;
  customerPhone: string;
  items: InvoiceItem[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  publicUrl: string;
}

const require = createRequire(import.meta.url);
const font = (script: string, weight: number) =>
  fontkit.create(readFileSync(require.resolve(`@fontsource/noto-sans/files/noto-sans-${script}-${weight}-normal.woff`)));
// Parsed once per process: parsing per document is most of the cost of a PDF.
const FONTS = Object.fromEntries(
  ["latin", "latin-ext", "devanagari"].flatMap((s) => [400, 700].map((w) => [`${s}-${w}`, font(s, w)])),
);

/** Built-in PDF fonts have no rupee sign or Hindi, and Noto ships one file per script. */
function scriptOf(char: string, previous: string): string {
  if (/[\u0900-\u097F]/.test(char)) return "devanagari";
  if (/[\u200c\u200d]/.test(char)) return previous;
  if (/[\u0100-\u02AF\u1E00-\u1EFF\u20A0-\u20CF]/.test(char)) return "latin-ext";
  return "latin";
}

function splitByScript(text: string): { script: string; text: string }[] {
  const runs: { script: string; text: string }[] = [];
  for (const char of text) {
    const last = runs.at(-1);
    const script = scriptOf(char, last?.script ?? "latin");
    if (last?.script === script) last.text += char;
    else runs.push({ script, text: char });
  }
  return runs;
}

const LEFT = 40;
const RIGHT = 555;
const BOTTOM = 780;

export async function renderInvoicePdf(inv: PdfInvoice): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Invoice ${inv.number}`, Author: inv.shop.name } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  // pdfkit accepts a parsed font here; its type definitions only list raw sources.
  for (const [name, parsed] of Object.entries(FONTS)) doc.registerFont(name, parsed as unknown as Buffer);

  type Style = { size?: number; bold?: boolean; color?: string; align?: "left" | "right" };
  const useFont = (script: string, s: Style) => doc.font(`${script}-${s.bold ? 700 : 400}`).fontSize(s.size ?? 10);
  const widthOf = (text: string, s: Style) =>
    splitByScript(text).reduce((w, r) => w + useFont(r.script, s).widthOfString(r.text), 0);

  const line = (text: string, x: number, y: number, s: Style = {}) => {
    let cursor = s.align === "right" ? x - widthOf(text, s) : x;
    for (const run of splitByScript(text)) {
      useFont(run.script, s).fillColor(s.color ?? "#111827");
      doc.text(run.text, cursor, y, { lineBreak: false, baseline: "alphabetic" });
      cursor += doc.widthOfString(run.text);
    }
  };
  const wrap = (text: string, width: number, s: Style): string[] => {
    const lines: string[] = [];
    let current = "";
    for (const word of text.split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (widthOf(candidate, s) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      current = "";
      // A single word wider than the column is broken by character.
      for (const char of word) {
        if (current && widthOf(current + char, s) > width) {
          lines.push(current);
          current = "";
        }
        current += char;
      }
    }
    return current ? [...lines, current] : lines;
  };
  const paragraph = (text: string, x: number, y: number, width: number, s: Style, step: number) => {
    for (const l of wrap(text, width, s)) {
      line(l, x, y, s);
      y += step;
    }
    return y;
  };
  const rule = (y: number) => doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.7).strokeColor("#d1d5db").stroke();

  const muted = { size: 9, color: "#6b7280" };
  let y = paragraph(inv.shop.name, LEFT, 62, 320, { size: 18, bold: true }, 23);
  if (inv.shop.address) y = paragraph(inv.shop.address, LEFT, y, 300, muted, 13);
  line(`Phone: ${inv.shop.phone}`, LEFT, y, muted);
  if (inv.shop.gstin) line(`GSTIN: ${inv.shop.gstin}`, LEFT, (y += 13), muted);

  line(inv.shop.gstin ? "TAX INVOICE" : "INVOICE", RIGHT, 60, { size: 12, bold: true, align: "right" });
  line(inv.number, RIGHT, 77, { align: "right" });
  const date = inv.createdAt.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  line(date, RIGHT, 92, { ...muted, align: "right" });

  y += 18;
  rule(y);
  line("Bill to", LEFT, (y += 18), muted);
  y = paragraph(inv.customerName, LEFT, y + 15, 400, { size: 11, bold: true }, 15);
  line(inv.customerPhone, LEFT, y, muted);
  y += 28;

  const columns = { qty: 340, price: 440, amount: RIGHT };
  const tableHead = () => {
    line("Item", LEFT, y, muted);
    line("Qty", columns.qty, y, { ...muted, align: "right" });
    line("Price", columns.price, y, { ...muted, align: "right" });
    line("Amount", columns.amount, y, { ...muted, align: "right" });
    rule(y + 7);
    y += 23;
  };
  const newPage = () => {
    doc.addPage();
    y = 60;
  };
  tableHead();
  for (const item of inv.items) {
    const lines = wrap(item.name, 240, {});
    if (y + lines.length * 14 > BOTTOM) {
      newPage();
      tableHead();
    }
    line(String(item.qty), columns.qty, y, { align: "right" });
    line(formatPaise(item.pricePaise), columns.price, y, { align: "right" });
    line(formatPaise(item.amountPaise), columns.amount, y, { align: "right" });
    for (const l of lines) {
      line(l, LEFT, y);
      y += 14;
    }
    y += 5;
  }

  if (y + 150 > BOTTOM) newPage();
  rule(y - 6);
  y += 14;
  const { modules } = QRCode.create(inv.publicUrl, {});
  const cell = 80 / modules.size;
  for (let i = 0; i < modules.data.length; i++) {
    if (modules.data[i]) doc.rect(LEFT + (i % modules.size) * cell, y + Math.floor(i / modules.size) * cell, cell, cell);
  }
  doc.fill("#000000");
  doc.link(LEFT, y, 80, 80, inv.publicUrl);
  line("Scan to view and pay online", LEFT, y + 95, muted);
  if (inv.taxPaise > 0) {
    line("Subtotal", 360, y + 6, muted);
    line(formatPaise(inv.subtotalPaise), RIGHT, y + 6, { align: "right" });
    line(`GST (${inv.items[0]?.taxRatePercent}%)`, 360, y + 24, muted);
    line(formatPaise(inv.taxPaise), RIGHT, y + 24, { align: "right" });
    y += 40;
  }
  line("Total", 360, y + 12, { size: 13, bold: true });
  line(formatPaise(inv.totalPaise), RIGHT, y + 12, { size: 13, bold: true, align: "right" });

  doc.end();
  return finished;
}
