// Recent orders with SOS's own open or closed, open ones first, read by the Shop Book planner helper
// from the "SOS API Sync" tab of the order sheet. Read only. If the helper can't
// answer, the app falls back to the old order list.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notSetUp: true });
  try {
    const reply = await fetch(`${helper}?${new URLSearchParams({ want: "orders", count: "20" })}`, { redirect: "follow" });
    if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
    const out = await reply.json();
    if (!out || !out.success || !Array.isArray(out.orders)) {
      return res.status(200).json({ success: false, error: "Open or closed couldn't be read from SOS just now." });
    }
    // Every open order first, then the latest 20 closed ones (the helper sends them in that order).
    const orders = out.orders.slice(0, 120).map((o) => ({
      id: String(o.id || ""),
      customer: String(o.customer || ""),
      date: String(o.date || "").slice(0, 10),
      status: o.status === "Closed" ? "Closed" : "Open",
    })).sort((a, b) => (a.status === b.status ? 0 : a.status === "Open" ? -1 : 1));
    return res.status(200).json({ success: true, fromSos: true, synced: String(out.synced || ""), orders });
  } catch (e) {
    console.error("Orders from SOS failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Open or closed couldn't be read from SOS just now." });
  }
}
