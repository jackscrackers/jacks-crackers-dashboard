// Follow up marks on shops: only the ones Kevin makes himself, with a short note. Kept by the Shop Book planner
// helper (version 17) in the "Shop Follow Ups" tab of the order sheet; clearing a mark keeps the row with a
// Cleared date. Nothing is flagged on its own. Its private address is kept in Vercel as PLANNER_URL.
//   GET  /api/followups                          the shops marked now
//   POST /api/followups {shop, note}             mark a shop (or change its note)
//   POST /api/followups {shop, clear: true}      clear the mark
async function askHelper(helper, params) {
  const reply = await fetch(`${helper}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}
const unknown = (out) => out && out.success === false && /unknown request/i.test(String(out.error || ""));

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notReady: true });
  try {
    if (req.method === "POST") {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const shop = typeof b.shop === "string" ? b.shop.replace(/\s+/g, " ").trim().slice(0, 120) : "";
      if (!shop) return res.status(400).json({ success: false, error: "Pick a shop first. Nothing was saved." });
      const params = b.clear ? { want: "followUpSave", shop, clear: "1" }
        : { want: "followUpSave", shop, note: typeof b.note === "string" ? b.note.trim().slice(0, 500) : "" };
      const out = await askHelper(helper, params);
      if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
      return res.status(200).json(out && out.success ? { success: true } : { success: false, error: (out && out.error) || "That wasn't saved. Try again." });
    }
    const out = await askHelper(helper, { want: "followUps" });
    if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
    if (!out || !out.success || !Array.isArray(out.followUps)) throw new Error((out && out.error) || "No list came back");
    const list = out.followUps.map((f) => ({ shop: String(f.shop || "").trim(), note: String(f.note || ""), marked: String(f.marked || ""), updated: String(f.updated || "") })).filter((f) => f.shop);
    return res.status(200).json({ success: true, followUps: list });
  } catch (e) {
    console.error("Follow-ups failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Your follow-up list couldn't be read right now." });
  }
}
