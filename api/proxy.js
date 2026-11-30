export const config = { api: { bodyParser: false } };

// The script's address is kept private in Vercel as SCRIPT_URL.
// The old public address below is only a backup for the live app until it is retired.
// Test copies have no backup, so a test copy that loads data proves SCRIPT_URL works.
const BACKUP_GAS_URL = "https://script.google.com/macros/s/AKfycbzy58OU7c0PIq8QI4tNRAbo06_tUJ8d7EsL8bUS8WB6pj0VhE6Kp7uz_fy3Byv6Pn4P/exec";
const GAS_URL = process.env.SCRIPT_URL || (process.env.VERCEL_ENV === "production" ? BACKUP_GAS_URL : "");

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") { res.status(200).end(); return; }

  // Test-copy check, for finding out why data won't load. Never shows the address itself.
  // Open /api/proxy?check=1 on a test copy. Removed before this goes live.
  if (req.method === "GET" && req.query.check === "1" && process.env.VERCEL_ENV !== "production") {
    const raw = process.env.SCRIPT_URL || "";
    const u = raw.trim();
    const report = {
      privateAddressSaved: Boolean(u),
      addressHasSpacesOrQuotes: raw !== u || /["']/.test(u),
      addressLooksRight: /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u),
      addressEnding: u.slice(-6),
    };
    if (u) {
      try {
        const first = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "getOrders" }), redirect: "manual" });
        report.firstReply = first.status;
        const loc = first.headers.get("location") || "";
        const host = loc ? new URL(loc).hostname : "";
        report.sentOnTo = host || "nowhere";
        if (host.endsWith("googleusercontent.com")) {
          const text = await (await fetch(loc)).text();
          try { const j = JSON.parse(text); report.scriptAnswered = j.success ? "yes, with data" : "yes, with an error: " + String(j.error || "").slice(0, 120); }
          catch { report.scriptAnswered = "no, it sent a web page instead of data"; }
        } else if (host) {
          report.scriptAnswered = "no, it sent us to a sign-in or other page";
        } else {
          report.scriptAnswered = "no, it gave no data";
        }
      } catch (e) { report.scriptAnswered = "could not reach it: " + e.message; }
    }
    return res.status(200).json(report);
  }

  if (!GAS_URL) {
    return res.status(500).json({ success: false, error: "SCRIPT_URL is not set for this copy of the app" });
  }

  try {
    if (req.method === "GET") {
      const params = new URLSearchParams(req.query);
      const gasRes = await fetch(`${GAS_URL}?${params}`, { redirect: "follow" });
      const data = await gasRes.json();
      return res.status(200).json(data);
    }

    // Read raw POST body
    const rawBody = await new Promise((resolve, reject) => {
      let body = "";
      req.on("data", chunk => { body += chunk.toString(); });
      req.on("end", () => resolve(body));
      req.on("error", reject);
    });

    // Step 1: POST to GAS without following redirect.
    // GAS processes the body on this request, then returns 302.
    const firstRes = await fetch(GAS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody,
      redirect: "manual",
    });

    // Step 2: GET the Location URL — the redirect endpoint only accepts GET.
    // This retrieves the JSON response GAS already prepared in step 1.
    const location = firstRes.headers.get("location");
    if (!location) {
      return res.status(500).json({ success: false, error: "No redirect location from GAS" });
    }

    const finalRes = await fetch(location, { method: "GET" });
    const data = await finalRes.json();
    return res.status(200).json(data);

  } catch (e) {
    return res.status(500).json({ success: false, error: e.message });
  }
}
