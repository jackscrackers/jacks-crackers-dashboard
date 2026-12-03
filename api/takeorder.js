// Take an order: shops, prices and saved orders come from the Shop Book planner helper
// (its private address is kept in Vercel as PLANNER_URL). Saving adds one order, marked
// Waiting, to the "Shop Book Orders" tab of the order sheet. The bake script's
// "Shop Book Orders" job sends Waiting orders to SOS. Prices are worked out by the helper.

async function askHelper(address, params) {
  const reply = await fetch(`${address}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}

const ID = /^SB-[A-Za-z0-9-]{6,40}$/;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notSetUp: true });

  if (req.method === "POST") {
    const body = req.body || {};
    const shop = typeof body.shop === "string" ? body.shop.trim() : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
    const lines = Array.isArray(body.lines) ? body.lines : [];
    const clean = lines.map((l) => ({ itemId: Number(l && l.itemId), qty: Number(l && l.qty) }))
      .filter((l) => Number.isInteger(l.itemId) && l.itemId > 0 && Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 5000);
    if (!ID.test(String(body.id || "")) || !shop || shop.length > 120 || !clean.length || clean.length !== lines.length || clean.length > 60) {
      return res.status(400).json({ success: false, error: "That order can't be saved. Check the quantities and try again." });
    }
    try {
      const out = await askHelper(helper, { want: "addOrder", id: body.id, shop, note, lines: JSON.stringify(clean) });
      return res.status(200).json(out && out.success ? out : { success: false, error: (out && out.error) || "The order wasn't saved." });
    } catch (e) {
      console.error("Take an order save failed:", e && e.message);
      return res.status(200).json({ success: false, error: "The order sheet couldn't be reached. Nothing was saved." });
    }
  }

  const want = String((req.query || {}).want || "");
  try {
    if (want === "shops") {
      const out = await askHelper(helper, { want: "orderShops" });
      return res.status(200).json(out && out.success ? out : { success: false, error: "Your shops couldn't be read right now." });
    }
    if (want === "prices") {
      const shop = String((req.query || {}).shop || "").trim();
      if (!shop || shop.length > 120) return res.status(400).json({ success: false, error: "Pick a shop first." });
      const out = await askHelper(helper, { want: "shopPrices", shop });
      return res.status(200).json(out && out.success ? out : { success: false, error: (out && out.error) || "Prices couldn't be read right now." });
    }
    if (want === "list") {
      const out = await askHelper(helper, { want: "bookOrders" });
      return res.status(200).json(out && out.success ? out : { success: false, error: "Saved orders couldn't be read right now." });
    }
    return res.status(400).json({ success: false, error: "Unknown request" });
  } catch (e) {
    console.error("Take an order read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "The order sheet couldn't be reached right now." });
  }
}
