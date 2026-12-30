// Take an order: shops, prices and saved orders come from the Shop Book planner helper
// (its private address is kept in Vercel as PLANNER_URL). Saving adds one order, marked
// Waiting, to the "Shop Book Orders" tab of the order sheet. The bake script's
// "Shop Book Orders" job sends Waiting orders to SOS. Prices are worked out by the helper.
// New shop: an order can carry a shop that isn't in SOS yet (name, address, email, phone); the
// bake script adds it to SOS with the order. On a test copy (Vercel preview) every order is saved
// as a practice order (number SB-PRACTICE-…), which is never sent to SOS.
// Dec 24, 2026: the app asks the helper for every SOS product (all=1), so S'Mores, shortbread and any new or
// returning item show up with no code change. An item with no price anywhere gets a price typed once by
// Kevin; the helper only takes a typed price for an item it has no price for. An older helper ignores all=1.
// Dec 30, 2026 (Quick order, helper version 22): the shop may be left out, and the order then waits in the tab marked
// "Needs shop" until a shop is added (action addShop), so it never goes to SOS without one. kind "retail" uses
// Kevin's retail prices. action cancel marks a Needs shop order Cancelled (it is never erased).

async function askHelper(address, params) {
  const reply = await fetch(`${address}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}

const ID = /^SB-[A-Za-z0-9-]{6,40}$/;
const PRACTICE = process.env.VERCEL_ENV === "preview";
const oneLine = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
function cleanNewShop(n) {
  if (n === undefined || n === null) return null;
  if (typeof n !== "object") return false;
  const o = { name: oneLine(n.name, 80), street: oneLine(n.street, 100), town: oneLine(n.town, 60), state: oneLine(n.state, 30),
    zip: oneLine(n.zip, 12), email: oneLine(n.email, 100), phone: oneLine(n.phone, 30),
    contact: oneLine(n.contact, 80), website: oneLine(n.website, 150) };
  if (o.name.length < 2 || !o.street || !o.town || !o.state || !o.zip) return false;
  if (o.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email)) return false;
  if (o.website && !/^(https?:\/\/)?[^\s\/]+\.[^\s]+$/i.test(o.website)) return false;
  return o;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notSetUp: true });

  if (req.method === "POST") {
    const body = req.body || {};
    if (body.action === "addShop" || body.action === "cancel") {
      const sid = String(body.id || "");
      if (!/^SB-[A-Za-z0-9-]{6,40}$/.test(sid)) return res.status(400).json({ success: false, error: "That order couldn't be found. Nothing changed." });
      try {
        let ask;
        if (body.action === "cancel") ask = { want: "cancelOrder", id: sid };
        else {
          const s2 = typeof body.shop === "string" ? body.shop.trim() : "";
          const ns2 = cleanNewShop(body.newShop);
          if (!s2 || s2.length > 120 || ns2 === false || (ns2 && ns2.name !== oneLine(s2, 80))) {
            return res.status(400).json({ success: false, error: "Pick a shop, or give a new shop its name and full address. Nothing changed." });
          }
          ask = { want: "addShop", id: sid, shop: s2 };
          if (ns2) ask.newShop = JSON.stringify(ns2);
        }
        const out = await askHelper(helper, ask);
        return res.status(200).json(out && out.success ? out : { success: false, error: (out && out.error) || "Nothing changed." });
      } catch (e) {
        console.error("Take an order change failed:", e && e.message);
        return res.status(200).json({ success: false, error: "The order sheet couldn't be reached. Nothing changed." });
      }
    }
    const shop = typeof body.shop === "string" ? body.shop.trim() : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
    const lines = Array.isArray(body.lines) ? body.lines : [];
    const clean = lines.map((l) => {
      const line = { itemId: Number(l && l.itemId), qty: Number(l && l.qty) };
      if (l && l.price !== undefined && l.price !== null && l.price !== "") line.price = Math.round(Number(l.price) * 100) / 100;
      return line;
    }).filter((l) => Number.isInteger(l.itemId) && l.itemId > 0 && Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 5000
      && (l.price === undefined || (l.price > 0 && l.price <= 500)));
    const kind = body.kind === "retail" ? "retail" : "wholesale";
    if (!ID.test(String(body.id || "")) || shop.length > 120 || !clean.length || clean.length !== lines.length || clean.length > 60) {
      return res.status(400).json({ success: false, error: "That order can't be saved. Check the quantities and try again." });
    }
    const newShop = cleanNewShop(body.newShop);
    if (newShop === false || (newShop && newShop.name !== oneLine(shop, 80)) || (newShop && !shop)) {
      return res.status(400).json({ success: false, error: "The new shop needs its name and full address. Nothing was saved." });
    }
    const id = PRACTICE ? String(body.id).replace(/^SB-(PRACTICE-)?/, "SB-PRACTICE-") : String(body.id);
    try {
      const ask = { want: "addOrder", id, shop, note, lines: JSON.stringify(clean), all: "1", kind };
      if (newShop) ask.newShop = JSON.stringify(newShop);
      const out = await askHelper(helper, ask);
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
      const ask = { want: "shopPrices", shop, all: "1" };
      if (String((req.query || {}).new || "") === "1") ask.newShop = "1";
      const out = await askHelper(helper, ask);
      return res.status(200).json(out && out.success ? out : { success: false, error: (out && out.error) || "Prices couldn't be read right now." });
    }
    if (want === "list") {
      const out = await askHelper(helper, { want: "bookOrders" });
      return res.status(200).json(out && out.success ? { ...out, practice: PRACTICE } : { success: false, error: "Saved orders couldn't be read right now." });
    }
    return res.status(400).json({ success: false, error: "Unknown request" });
  } catch (e) {
    console.error("Take an order read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "The order sheet couldn't be reached right now." });
  }
}
