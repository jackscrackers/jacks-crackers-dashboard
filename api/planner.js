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
