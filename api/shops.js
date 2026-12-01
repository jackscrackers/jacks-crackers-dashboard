// Wholesale shops and their orders, read from the order sheet by the read-only
// "Shops reader" Google script. Its private address is kept in Vercel as SHOPS_URL.

function clean(text) {
  return String(text || "")
    .replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, " ").trim();
}

// "Red Wine Cracker:Red Wine Crackers Retail" -> "Red Wine Crackers"
export function itemName(raw) {
  let t = clean(raw);
  if (t.includes(":")) t = t.slice(t.lastIndexOf(":") + 1).trim();
  return t.replace(/\s+(Retail|Wholesale)$/i, "").trim() || clean(raw);
}

export function groupShops(orders) {
  const shops = new Map();
  for (const o of orders) {
    const name = clean(o.shop);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!shops.has(key)) shops.set(key, { name, town: "", state: "", orders: [] });
    const s = shops.get(key);
    s.orders.push({
      number: clean(o.number),
      date: String(o.date || "").slice(0, 10),
      total: Number(o.total) || 0,
      items: (o.items || []).map((i) => ({ name: itemName(i.item), qty: Number(i.qty) || 0 })).filter((i) => i.qty > 0),
    });
  }
  const list = [];
  for (const s of shops.values()) {
    s.orders.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const withTown = orders.filter((o) => clean(o.shop).toLowerCase() === s.name.toLowerCase() && clean(o.town))
      .sort((a, b) => (String(a.date) < String(b.date) ? 1 : -1))[0];
    if (withTown) { s.town = clean(withTown.town); s.state = clean(withTown.state); }
    const counts = new Map();
    for (const o of s.orders) for (const i of o.items) counts.set(i.name, (counts.get(i.name) || 0) + i.qty);
    s.topItems = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, qty]) => ({ name, qty }));
    s.orderCount = s.orders.length;
    s.totalSpent = Math.round(s.orders.reduce((t, o) => t + o.total, 0) * 100) / 100;
    s.lastOrder = s.orders[0]?.date || "";
    s.firstOrder = s.orders[s.orders.length - 1]?.date || "";
    list.push(s);
  }
  list.sort((a, b) => (a.lastOrder < b.lastOrder ? 1 : a.lastOrder > b.lastOrder ? -1 : 0));
  return list;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const address = (process.env.SHOPS_URL || "").trim();
  if (!address) return res.status(200).json({ success: false, notSetUp: true });
  try {
    const reply = await fetch(address, { redirect: "follow" });
    const data = await reply.json();
    if (!data.success || !Array.isArray(data.orders)) throw new Error(data.error || "No orders came back");
    return res.status(200).json({ success: true, shops: groupShops(data.orders) });
  } catch (e) {
    console.error("Shops read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Your shops couldn't be read right now." });
  }
}
