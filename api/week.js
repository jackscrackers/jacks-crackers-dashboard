// This week's bake nights, read from the Bake Days calendar.
// The calendar's private address is kept in Vercel as BAKE_DAYS_CALENDAR, never in this code.
// The calendar reader is loaded when first needed, so a loading problem shows up as a message.
let ICAL = null;
async function calendarReader() {
  if (!ICAL) { const m = await import("ical.js"); ICAL = m.default || m; }
  return ICAL;
}

const ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60 * 1000;

function nyParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return { key: `${get("year")}-${get("month")}-${get("day")}`, weekday: get("weekday") };
}

function nyTime(date) {
  return new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(date);
}

function dayLabel(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
    .format(new Date(Date.UTC(y, m - 1, d, 12)));
}

// "Bake — White Wine" or "Bake: White Wine" gives the flavor; a plain "Bake" has no flavor yet.
function flavorFrom(title) {
  const t = (title || "").trim();
  const m = t.match(/^bake\b\s*[—–:\-]*\s*(.*)$/i);
  if (m) return m[1].trim() || null;
  return t || null;
}

// Monday to Sunday of the current week, in Keene time.
function thisWeek(now) {
  const order = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const today = nyParts(now);
  const back = order.indexOf(today.weekday);
  const keys = [];
  for (let i = 0; i < 7; i++) keys.push(nyParts(new Date(now.getTime() + (i - back) * DAY_MS)).key);
  return { today: today.key, keys };
}

export function bakeWeek(icsText, now = new Date(), reader = ICAL) {
  const ICAL = reader;
  const root = new ICAL.Component(ICAL.parse(icsText));
  for (const tz of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(tz);

  const { today, keys } = thisWeek(now);
  const wanted = new Set(keys);
  const from = ICAL.Time.fromJSDate(new Date(now.getTime() - 9 * DAY_MS), true);
  const until = ICAL.Time.fromJSDate(new Date(now.getTime() + 9 * DAY_MS), true);

  const masters = new Map();
  const exceptions = [];
  for (const vevent of root.getAllSubcomponents("vevent")) {
    const event = new ICAL.Event(vevent);
    if (event.isRecurrenceException()) exceptions.push(event);
    else masters.set(event.uid, event);
  }
  for (const ex of exceptions) {
    const master = masters.get(ex.uid);
    if (master) master.relateException(ex);
  }

  const nights = [];
  const add = (item, start, end) => {
    if ((item.component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED") return;
    let key, startText = null, endText = null;
    if (start.isDate) {
      key = `${start.year}-${String(start.month).padStart(2, "0")}-${String(start.day).padStart(2, "0")}`;
    } else {
      const s = start.toJSDate();
      key = nyParts(s).key;
      startText = nyTime(s);
      if (end) endText = nyTime(end.toJSDate());
    }
    if (!wanted.has(key)) return;
    nights.push({ date: key, title: item.summary || "", flavor: flavorFrom(item.summary), start: startText, end: endText, sort: start.toUnixTime() });
  };

  for (const event of masters.values()) {
    if (!event.isRecurring()) {
      if (event.startDate.compare(until) < 0 && event.startDate.compare(from) >= 0) add(event, event.startDate, event.endDate);
      continue;
    }
    const it = event.iterator();
    let next, guard = 0;
    while ((next = it.next()) && guard++ < 5000) {
      if (next.compare(until) > 0) break;
      const d = event.getOccurrenceDetails(next);
      if (d.startDate.compare(from) < 0 || d.startDate.compare(until) > 0) continue;
      add(d.item, d.startDate, d.endDate);
    }
  }

  nights.sort((a, b) => a.sort - b.sort);
  const days = keys.map((key) => ({
    date: key,
    label: dayLabel(key),
    isToday: key === today,
    nights: nights.filter((n) => n.date === key).map(({ sort, ...n }) => n),
  }));
  return { today, days };
}

// Test-copy check (never on the live app): says whether the Bake Days address works,
// without showing the address or any event names. Removed before this goes live.
async function check(address) {
  const report = { saved: Boolean(address) };
  try { await calendarReader(); report.readerLoads = true; } catch (e) { report.readerLoads = false; report.readerProblem = String(e.message).slice(0, 200); }
  if (!address) return report;
  let u = null;
  try { u = new URL(address); } catch (e) {}
  report.looksLikeAWebAddress = Boolean(u);
  if (!u) return report;
  report.googleCalendar = u.hostname === "calendar.google.com";
  report.kind = /\/private-[^/]+\/basic\.ics$/.test(u.pathname) ? "private address" : /\/public\/basic\.ics$/.test(u.pathname) ? "public address" : u.pathname.endsWith(".ics") ? "other calendar file" : "not a calendar file";
  try {
    const reply = await fetch(address);
    report.calendarAnswered = reply.status;
    const text = await reply.text();
    report.isCalendarFile = text.startsWith("BEGIN:VCALENDAR");
    if (report.isCalendarFile) {
      try { await calendarReader(); report.readerLoaded = true; } catch (e) { report.readerLoaded = false; report.readerProblem = String(e.message).slice(0, 200); return report; }
      const week = bakeWeek(text);
      report.bakeNightsThisWeek = week.days.reduce((t, d) => t + d.nights.length, 0);
    }
  } catch (e) { report.problem = e.message; }
  return report;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const address = (process.env.BAKE_DAYS_CALENDAR || "").trim();
  if (req.query.check === "1" && process.env.VERCEL_ENV !== "production") return res.status(200).json(await check(address));
  if (!address) return res.status(200).json({ success: false, notSetUp: true });
  try {
    const reply = await fetch(address);
    if (!reply.ok) throw new Error(`The calendar answered ${reply.status}`);
    await calendarReader();
    const week = bakeWeek(await reply.text());
    return res.status(200).json({ success: true, ...week });
  } catch (e) {
    console.error("Bake Days read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Bake Days couldn't be read right now." });
  }
}
