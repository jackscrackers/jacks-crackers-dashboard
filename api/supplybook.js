// Supply counts (Kitchen > Count). Read and saved by the Shop Book planner helper (version 14):
// "supplyBook" gives back saved counts and deliveries ("Supply Counts" tab), invoice matches
// ("Supply Invoice Matches" tab) and what each recorded bake took out ("Production Jobs" tab).
// Nothing here writes to SOS. Until the helper has these answers, the app says so and keeps
// counts on the device (practice copy only).
async function askHelper(helper, params) {
  const reply = await fetch(`${helper}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}
async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const raw = await new Promise((resolve, reject) => { let b = ""; req.on("data", (c) => { b += c; }); req.on("end", () => resolve(b)); req.on("error", reject); });
  try { return JSON.parse(raw || "{}"); } catch (e) { return {}; }
}
const unknown = (out) => out && out.success === false && /unknown request/i.test(String(out.error || ""));

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  const practice = process.env.VERCEL_ENV !== "production";
  if (!helper) return res.status(200).json({ success: false, notReady: true, practice });
  try {
    if (req.method === "POST") {
      const b = await readBody(req);
      let out;
      if (b.action === "match") {
        out = await askHelper(helper, { want: "matchSave", supplier: String(b.supplier || ""), product: String(b.product || ""),
          description: String(b.description || ""), item: String(b.item || ""), per: String(b.per ?? "") });
      } else {
        const kind = ["Count", "Received", "Skip"].includes(b.kind) ? b.kind : "";
        const lines = Array.isArray(b.lines) ? b.lines.map((l) => ({ id: String(l.id), amount: Number(l.amount) })) : [];
        out = await askHelper(helper, { want: "countSave", kind, lines: JSON.stringify(lines), ref: String(b.ref || ""), note: String(b.note || "") });
      }
      if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
      return res.status(200).json(out && out.success ? { success: true, already: !!out.already } : { success: false, error: (out && out.error) || "That wasn't saved. Try again." });
    }
    const out = await askHelper(helper, { want: "supplyBook" });
    if (unknown(out)) return res.status(200).json({ success: false, notReady: true, practice });
    if (!out || !out.success) return res.status(200).json({ success: false, error: (out && out.error) || "Counts couldn't be read." });
    return res.status(200).json(out);
  } catch (e) {
    return res.status(200).json({ success: false, error: "Counts couldn't be read right now. Try again in a minute." });
  }
}
