// Shop notes, people and prospects, kept by the Shop Book planner helper (version 17) in the "Shop Notes",
// "Shop People" and "Shop Prospects" tabs of the order sheet. Nothing here writes to SOS. The contacts SOS
// already has for a shop are read only. Its private address is kept in Vercel as PLANNER_URL.
//   GET  /api/crm?shop=NAME          notes (newest first), SOS contacts and added people for one shop
//   GET  /api/crm?want=prospects     the prospects list, each with its notes
//   POST /api/crm {action:'note', kind:'Shop'|'Prospect', who, note}
//   POST /api/crm {action:'person', shop, name, phone, role}   /   {action:'personRemove', id}
//   POST /api/crm {action:'prospect', name, town}              /   {action:'prospectMove', id, shop}
// Follow up marks (only the ones Kevin makes himself, in the "Shop Follow Ups" tab) live here too, because the
// app's plan allows 12 server files:
//   GET  /api/crm?want=contacts      who Kevin talks to at each shop (helper version 18): { 'shop name lower': 'Name' }
//   GET  /api/crm?want=followups     /   POST /api/crm {action:'followUp', shop, note}  or  {action:'followUp', shop, clear:true}
async function askHelper(helper, params) {
  const reply = await fetch(`${helper}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}
const unknown = (out) => out && out.success === false && /unknown request/i.test(String(out.error || ""));
const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notReady: true });
  try {
    let params;
    if (req.method === "POST") {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      if (b.action === "note") params = { want: "noteAdd", kind: b.kind === "Prospect" ? "Prospect" : "Shop", who: line(b.who, 120), note: typeof b.note === "string" ? b.note.trim().slice(0, 1000) : "" };
      else if (b.action === "person") params = { want: "personSave", shop: line(b.shop, 120), name: line(b.name, 80), phone: line(b.phone, 40), role: line(b.role, 80) };
      else if (b.action === "personRemove") params = { want: "personRemove", id: line(b.id, 40) };
      else if (b.action === "prospect") params = { want: "prospectSave", name: line(b.name, 100), town: line(b.town, 60) };
      else if (b.action === "followUp") {
        const shop = line(b.shop, 120);
        if (!shop) return res.status(400).json({ success: false, error: "Pick a shop first. Nothing was saved." });
        params = b.clear ? { want: "followUpSave", shop, clear: "1" } : { want: "followUpSave", shop, note: typeof b.note === "string" ? b.note.trim().slice(0, 500) : "" };
      }
      else if (b.action === "prospectMove") params = { want: "prospectMove", id: line(b.id, 40), shop: line(b.shop, 120) };
      else return res.status(400).json({ success: false, error: "That can't be saved." });
      const out = await askHelper(helper, params);
      if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
      return res.status(200).json(out && out.success ? { success: true, id: out.id || "", already: !!out.already } : { success: false, error: (out && out.error) || "That wasn't saved. Try again." });
    }
    if (req.query?.want === "contacts") {
      const out = await askHelper(helper, { want: "shopContacts" });
      if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
      if (!out || !out.success || !out.contacts || typeof out.contacts !== "object") throw new Error((out && out.error) || "No contacts came back");
      const contacts = {};
      for (const [k, v] of Object.entries(out.contacts)) { const name = line(String(v || ""), 80); if (name) contacts[String(k).toLowerCase().slice(0, 120)] = name; }
      return res.status(200).json({ success: true, contacts });
    }
    if (req.query?.want === "followups") {
      const out = await askHelper(helper, { want: "followUps" });
      if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
      if (!out || !out.success || !Array.isArray(out.followUps)) throw new Error((out && out.error) || "No list came back");
      return res.status(200).json({ success: true, followUps: out.followUps.map((f) => ({ shop: String(f.shop || "").trim(), note: String(f.note || ""), marked: String(f.marked || ""), updated: String(f.updated || "") })).filter((f) => f.shop) });
    }
    const shop = line(req.query?.shop, 120);
    params = req.query?.want === "prospects" ? { want: "prospects" } : shop ? { want: "shopInfo", shop } : null;
    if (!params) return res.status(400).json({ success: false, error: "Pick a shop first." });
    const out = await askHelper(helper, params);
    if (unknown(out)) return res.status(200).json({ success: false, notReady: true });
    if (!out || !out.success) throw new Error((out && out.error) || "Nothing came back");
    return res.status(200).json(out);
  } catch (e) {
    console.error("Shop notes failed:", e && e.message);
    return res.status(200).json({ success: false, error: "That couldn't be read right now. Try again in a minute." });
  }
}
