// Reads a supplier invoice PDF into lines of text, then picks out the product lines.
// Used by api/invoices.js. Only BakeMark's layout is read for now; another supplier's
// invoices come back with no lines (and say so) until a reader for them is added.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function pdfLines(bytes) {
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isEvalSupported: false, disableFontFace: true }).promise;
  const out = [];
  for (let p = 1; p <= Math.min(doc.numPages, 5); p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = [];
    for (const it of content.items) {
      const t = String(it.str || "").trim();
      if (!t) continue;
      const y = Math.round(it.transform[5]), x = it.transform[4];
      let row = rows.find((r) => Math.abs(r.y - y) <= 2);
      if (!row) rows.push((row = { y, parts: [] }));
      row.parts.push({ x, t });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) out.push(r.parts.sort((a, b) => a.x - b.x).map((q) => q.t).join(" ").replace(/\s+/g, " ").trim());
  }
  return out;
}

const money = (s) => Number(String(s).replace(/,/g, ""));

// BakeMark: "60994 KINGAR FLR PASTRY RND TABLE 7.8% 50# 1 19.61 19.61"
export function readBakeMark(lines) {
  const text = lines.join("\n");
  const invoice = (text.match(/INVOICE NUMBER:\s*(\d+)/i) || [])[1] || "";
  const d = (text.match(/INVOICE DATE:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i) || []);
  const date = d[3] ? `${d[3]}-${d[1].padStart(2, "0")}-${d[2].padStart(2, "0")}` : "";
  const items = [];
  for (const l of lines) {
    const m = l.match(/^(\d{4,7})\s+(\S+)\s+(.+?)\s+(\S+)\s+(\d+(?:\.\d+)?)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})$/);
    if (!m) continue;
    items.push({ product: m[1], brand: m[2], description: m[3], size: m[4], qty: Number(m[5]), price: money(m[6]), total: money(m[7]) });
  }
  return { invoice, date, items };
}
