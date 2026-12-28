// Planning tab: bake nights from Bake Days, and market and event days.
// The helper script's private address is kept in Vercel as PLANNER_URL, never in this code.
// Without PLANNER_URL the tab still shows Bake Days (read only) from BAKE_DAYS_CALENDAR.
import { readBakeDays, nightsBetween } from "./week.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED = /^(Bake|No bake|Bake: [A-Za-z0-9 &'!.,()\-]{1,60})$/;

function spanOk(from, to) {
  if (!DAY.test(from || "") || !DAY.test(to || "")) return false;
  const days = (Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000;
  return days >= 0 && days <= 62;
}

async function askHelper(address, params) {
  const reply = await fetch(`${address}?${new URLSearchParams(params)}`, { redirect: "follow" });
  if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
  return reply.json();
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();

  if (req.method === "POST") {
    if (!helper) return res.status(200).json({ success: false, notSetUp: true });
    const body = req.body || {};
    const goodId = (v) => typeof v === "string" && /^[A-Za-z0-9_]+$/.test(v);
    // Dec 16 (helper version 13): batch size saved with the bake night, swapping two nights, and moving a
    // bake to any day. Until that helper version is installed, the helper answers "Unknown request" and the
    // app is told notReady, so it can say so (or keep a batch size on the device) instead of failing quietly.
    const ask = async (params, failText) => {
      try {
        const out = await askHelper(helper, params);
        if (out && out.error === "Unknown request") return { success: false, notReady: true };
        return out && out.success ? out : { success: false, error: (out && out.error) || failText };
      } catch (e) {
        console.error("Planner helper call failed:", e && e.message);
        return { success: false, error: "Bake Days couldn't be reached. Nothing was changed." };
      }
    };
    if (body.setSize !== undefined) {
      const size = Number(body.size);
      if (!goodId(body.setSize) || ![0, 32, 40, 50].includes(size)) return res.status(400).json({ success: false, error: "That batch size can't be saved." });
      return res.status(200).json(await ask({ want: "setSize", id: body.setSize, size: String(size) }, "Bake Days didn't take that batch size."));
    }
    if (body.swap !== undefined) {
      const [a, b] = Array.isArray(body.swap) ? body.swap : [];
      if (!goodId(a) || !goodId(b) || a === b) return res.status(400).json({ success: false, error: "That move can't be saved." });
      return res.status(200).json(await ask({ want: "swapNights", a, b }, "Bake Days didn't take that move."));
    }
    if (body.moveNight !== undefined) {
      const days = Number(body.days);
      if (!goodId(body.moveNight) || !Number.isInteger(days) || days === 0 || Math.abs(days) > 62) return res.status(400).json({ success: false, error: "That move can't be saved." });
      return res.status(200).json(await ask({ want: "moveNight", id: body.moveNight, days: String(days) }, "Bake Days didn't take that move."));
    }
    if (body.moveEvent !== undefined) {
      const id = body.moveEvent, days = Number(body.days);
      if (typeof id !== "string" || !/^[A-Za-z0-9_]+$/.test(id) || !Number.isInteger(days) || days === 0 || Math.abs(days) > 62) {
        return res.status(400).json({ success: false, error: "That move can't be saved." });
      }
      try {
        const out = await askHelper(helper, { want: "moveEvent", id, days: String(days) });
        return res.status(200).json(out && out.success ? out : { success: false, error: "The Events calendar didn't take that move." });
      } catch (e) {
        console.error("Planner event move failed:", e && e.message);
        return res.status(200).json({ success: false, error: "The Events calendar couldn't be reached. Nothing was changed." });
      }
    }
    const { id, title } = body;
    if (typeof id !== "string" || !/^[A-Za-z0-9_]+$/.test(id) || typeof title !== "string" || !ALLOWED.test(title.trim())) {
      return res.status(400).json({ success: false, error: "That change can't be saved." });
    }
    try {
      const out = await askHelper(helper, { want: "set", id, title: title.trim() });
      return res.status(200).json(out && out.success ? out : { success: false, error: "Bake Days didn't take that change." });
    } catch (e) {
      console.error("Planner save failed:", e && e.message);
      return res.status(200).json({ success: false, error: "Bake Days couldn't be reached. Nothing was changed." });
    }
  }

  // What needs baking: crackers on open SOS orders that aren't counted yet (a new flavor, or one that's
  // turned off and back on an order), counted by the helper from each item's SOS name. Read only.
  if (req.query && req.query.want === "items") {
    if (!helper) return res.status(200).json({ success: false, notSetUp: true });
    try {
      const out = await askHelper(helper, { want: "newItems" });
      if (!out || !out.success || !Array.isArray(out.flavors)) throw new Error((out && out.error) || "No answer");
      const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      const flavors = out.flavors.slice(0, 40).map((f) => ({
        flavor: String(f.flavor || "").slice(0, 60),
        returning: !!f.returning,
        waiting: num(f.waiting), inStock: num(f.inStock), stillToBake: num(f.stillToBake),
        packs: (Array.isArray(f.packs) ? f.packs : []).slice(0, 12).map((p) => ({
          itemId: Number(p.itemId) || 0, size: String(p.size || "").slice(0, 20), waiting: num(p.waiting), stock: num(p.stock),
        })),
      })).filter((f) => f.flavor);
      // Test copies show one made-up example, so the new box can be seen before a real new item exists.
      if (process.env.VERCEL_ENV === "preview") {
        flavors.push({ flavor: "Example flavor", example: true, returning: false, waiting: 14, inStock: 4, stillToBake: 10,
          packs: [{ itemId: 1, size: "bag", waiting: 6, stock: 4 }, { itemId: 2, size: "15 oz", waiting: 2, stock: 0 }] });
      }
      const notCounted = (Array.isArray(out.notCounted) ? out.notCounted : []).slice(0, 30).map((t) => String(t).slice(0, 160));
      // Items that aren't crackers but sit in an SOS category (like "S'Mores Sales"): a quiet line each.
      const other = (Array.isArray(out.other) ? out.other : []).slice(0, 10).map((o) => ({
        category: String((o && o.category) || "").slice(0, 60),
        items: (Array.isArray(o && o.items) ? o.items : []).slice(0, 30).map((t) => String(t).slice(0, 160)),
      })).filter((o) => o.category && o.items.length);
      return res.status(200).json({ success: true, flavors, notCounted, other, synced: String(out.synced || "") });
    } catch (e) {
      console.error("New items read failed:", e && e.message);
      return res.status(200).json({ success: false });
    }
  }

  // "Can I fill it?" (helper version 21, Dec 28): every open SOS order with its lines, and the stock of the
  // items on them. Read only. The app hands the stock out one order at a time. Until helper version 21 is in,
  // the helper answers "Unknown request": a practice copy then shows a made-up example, the live app says it's coming.
  if (req.query && req.query.want === "fill") {
    if (!helper) return res.status(200).json({ success: false, notSetUp: true });
    const example = () => res.status(200).json({ success: true, example: true, synced: "", stockSynced: "",
      orders: [
        { number: "EX-1", date: "2026-12-01 10:00", shop: "Example Shop One", lines: [{ itemId: "e1", qty: 12, item: "Example Red Crackers Retail" }, { itemId: "e2", qty: 6, item: "Example Herb Crackers Retail" }] },
        { number: "EX-2", date: "2026-12-05 09:00", shop: "Example Shop Two", lines: [{ itemId: "e1", qty: 12, item: "Example Red Crackers Retail" }] },
        { number: "EX-3", date: "2026-12-09 14:00", shop: "Example Shop Three", lines: [{ itemId: "e2", qty: 6, item: "Example Herb Crackers Retail" }, { itemId: "e3", qty: 4, item: "Example Event Treat" }] },
        { number: "EX-4", date: "2026-12-12 11:00", shop: "Example Shop Four", lines: [{ itemId: "e1", qty: 6, item: "Example Red Crackers Retail" }] },
      ],
      stock: { e1: { label: "Example Red bag", onHand: 20, category: "" }, e2: { label: "Example Herb bag", onHand: 6, category: "" }, e3: { label: "Example Event Treat", onHand: -2, category: "S'Mores Sales" } } });
    try {
      const out = await askHelper(helper, { want: "fillCheck" });
      if (out && out.error === "Unknown request") return process.env.VERCEL_ENV === "preview" ? example() : res.status(200).json({ success: false, notReady: true });
      if (!out || !out.success || !Array.isArray(out.orders)) throw new Error((out && out.error) || "No answer");
      const text = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);
      const orders = out.orders.slice(0, 150).map((o) => ({
        number: text(o.number, 40), date: text(o.date, 16), shop: text(o.shop, 80), unreadable: !!o.unreadable,
        lines: (Array.isArray(o.lines) ? o.lines : []).slice(0, 40).map((l) => ({ itemId: text(l.itemId, 12), qty: Number(l.qty) || 0, item: text(l.item, 80) })).filter((l) => l.qty > 0),
      })).filter((o) => o.number);
      const stock = {};
      Object.keys(out.stock || {}).slice(0, 400).forEach((id) => {
        const x = out.stock[id] || {};
        stock[text(id, 12)] = { label: text(x.label || x.name, 80).replace(/\s*\bBulk\s*\d+\s*oz\.?(?=\s)/i, ""), category: text(x.category, 60),
          onHand: typeof x.onHand === "number" && Number.isFinite(x.onHand) ? x.onHand : null };
      });
      return res.status(200).json({ success: true, orders, stock, synced: text(out.synced, 40), stockSynced: text(out.stockSynced, 40) });
    } catch (e) {
      console.error("Fill check read failed:", e && e.message);
      return res.status(200).json({ success: false });
    }
  }

  // Every SOS product, grouped (helper version 16), so the Planning flavor picker also offers S'Mores and any
  // new item without a code change. Read only. An older helper answers "Unknown request": the picker then
  // keeps its own list.
  if (req.query && req.query.want === "products") {
    if (!helper) return res.status(200).json({ success: false, notSetUp: true });
    try {
      const out = await askHelper(helper, { want: "products" });
      if (!out || !out.success || !Array.isArray(out.groups)) return res.status(200).json({ success: false });
      const groups = out.groups.slice(0, 120).map((g) => ({ name: String((g && g.name) || "").replace(/\s+/g, " ").trim().slice(0, 60), known: !!(g && g.known) }))
        .filter((g) => g.name && /^[A-Za-z0-9 &'!.,()\-]{1,60}$/.test(g.name));
      return res.status(200).json({ success: true, groups });
    } catch (e) {
      console.error("Products read failed:", e && e.message);
      return res.status(200).json({ success: false });
    }
  }

  // Projects tab: Kevin's project list, read only, from the "Projects" tab of the order sheet.
  if (req.query && req.query.want === "projects") {
    if (!helper) return res.status(200).json({ success: false, notSetUp: true });
    try {
      const out = await askHelper(helper, { want: "projects" });
      if (out && out.error === "Unknown request") return res.status(200).json({ success: false, notReady: true });
      if (!out || !out.success || !Array.isArray(out.projects)) throw new Error((out && out.error) || "No answer");
      const text = (v, n) => String(v === undefined || v === null ? "" : v).slice(0, n);
      const projects = out.projects.slice(0, 300).map((p) => ({
        name: text(p && p.name, 120), goal: text(p && p.goal, 600), status: text(p && p.status, 40),
        who: text(p && p.who, 40), business: text(p && p.business, 60), next: text(p && p.next, 600),
        waitingOn: text(p && p.waitingOn, 60), check: text(p && p.check, 20), last: text(p && p.last, 20),
        where: text(p && p.where, 300), closeness: text(p && p.closeness, 30), focus: text(p && p.focus, 80),
      })).filter((p) => p.name);
      return res.status(200).json({ success: true, projects });
    } catch (e) {
      console.error("Projects read failed:", e && e.message);
      return res.status(200).json({ success: false });
    }
  }

  // In Development: new flavors, packaging and other things still being tried out, read only, from the
  // "In Development" tab of the order sheet (kept apart from the Projects tab). Needs helper version 13.
  if (req.query && req.query.want === "indev") {
    if (!helper) return res.status(200).json({ success: false, notSetUp: true });
    try {
      const out = await askHelper(helper, { want: "inDev" });
      if (out && out.error === "Unknown request") return res.status(200).json({ success: false, notReady: true });
      if (!out || !out.success || !Array.isArray(out.items)) throw new Error((out && out.error) || "No answer");
      const text = (v, n) => String(v === undefined || v === null ? "" : v).slice(0, n);
      const items = out.items.slice(0, 200).map((p) => ({
        name: text(p && p.name, 120), kind: text(p && p.kind, 40), stage: text(p && p.stage, 120), next: text(p && p.next, 600),
        note: text(p && p.note, 12).replace(/[^0-9]/g, ""), last: text(p && p.last, 20), notes: text(p && p.notes, 600),
        where: text(p && p.where, 300),
      })).filter((p) => p.name);
      return res.status(200).json({ success: true, items });
    } catch (e) {
      console.error("In Development read failed:", e && e.message);
      return res.status(200).json({ success: false });
    }
  }

  const { from, to } = req.query || {};
  if (!spanOk(from, to)) return res.status(400).json({ success: false, error: "Pick up to 9 weeks at a time." });
  let helperTrouble = false;
  if (helper) {
    try {
      const out = await askHelper(helper, { want: "range", from, to });
      if (out && out.success) return res.status(200).json({ success: true, live: true, nights: out.nights || [], events: out.events || [] });
      throw new Error((out && out.error) || "No answer");
    } catch (e) {
      console.error("Planner helper read failed:", e && e.message);
      helperTrouble = true;
    }
  }
  try {
    const text = await readBakeDays();
    if (text === null) return res.status(200).json({ success: false, notSetUp: true });
    return res.status(200).json({ success: true, live: false, helperTrouble, nights: nightsBetween(text, from, to), events: [] });
  } catch (e) {
    console.error("Planner read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Your calendars couldn't be read right now." });
  }
}
