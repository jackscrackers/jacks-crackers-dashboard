// BakeMark invoices for Kitchen > Count. The Shop Book planner helper (version 14) reads the invoice
// emails from BakeMark's invoice-only sender (eProcessing-NoReply@bakemark.com, last 90 days) and hands
// over the PDF; this reads each PDF's product lines. Read only: nothing is added anywhere until Kevin
// taps "Add to counts" in the app.
import { pdfLines, readBakeMark } from "./_lib/invoice-text.js";

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notReady: true });
  let out;
  try {
    const reply = await fetch(`${helper}?want=invoices`, { redirect: "follow" });
    out = await reply.json();
  } catch (e) {
    return res.status(200).json({ success: false, error: "Your BakeMark invoices couldn't be read right now." });
  }
  if (out && out.success === false && /unknown request/i.test(String(out.error || ""))) return res.status(200).json({ success: false, notReady: true });
  if (!out || !out.success) return res.status(200).json({ success: false, error: (out && out.error) || "Your BakeMark invoices couldn't be read right now." });
  const invoices = [];
  for (const inv of out.invoices || []) {
    try {
      const read = readBakeMark(await pdfLines(Buffer.from(String(inv.pdf || ""), "base64")));
      if (!read.invoice) continue;
      invoices.push({ supplier: "BakeMark", ref: `BakeMark ${read.invoice}`, invoice: read.invoice, date: read.date || inv.date, items: read.items });
    } catch (e) {
      invoices.push({ supplier: "BakeMark", ref: "", invoice: "", date: inv.date, items: [], unread: true });
    }
  }
  const seen = new Set();
  const list = invoices.filter((i) => !i.ref || (!seen.has(i.ref) && seen.add(i.ref)));
  list.sort((a, b) => (a.date < b.date ? 1 : -1));
  return res.status(200).json({ success: true, invoices: list });
}
