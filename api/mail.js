// Shop emails, read only, through the Shop Book planner helper (version 17). Its private address is kept in
// Vercel as PLANNER_URL and never leaves the server. The helper only reads mail: it never sends, changes or
// deletes an email, and uses no AI. Matching is by the shop email addresses SOS has (Bill / Ship Email).
//   GET /api/mail             shop emails still in the inbox where the shop wrote last (Today > To reply to)
//   GET /api/mail?shop=NAME   one shop's emails from the last 30 days (a shop's page in Shops)
//   POST /api/mail {action:'hide', id}   Kevin's "Not needed": takes one email off To reply to (helper version 18).
//                                        It is saved in the order sheet; the email itself is never changed.
// Add &fresh=1 to skip the helper's 10-minute memory. Until helper version 17 is installed, the helper answers
// "Unknown request" and the app says email reading isn't on yet.
export const config = { maxDuration: 30 };

function clean(text) {
  return String(text || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

export function shapeMail(data) {
  const mailbox = String(data.mailbox || "");
  const threads = [];
  for (const t of Array.isArray(data.threads) ? data.threads : []) {
    try {
      const id = String(t.threadId || "");
      if (!/^[A-Za-z0-9]+$/.test(id)) continue;
      threads.push({
        id,
        shop: clean(t.shop),
        from: clean(t.from),
        youWroteLast: !!t.youWroteLast,
        inInbox: !!t.inInbox,
        subject: clean(t.subject) || "(no subject)",
        snippet: clean(t.snippet),
        date: String(t.date || ""),
        count: Number(t.count) || 1,
        link: "https://mail.google.com/mail/?authuser=" + encodeURIComponent(mailbox) + "#all/" + id,
      });
    } catch (e) { /* one odd email never stops the list */ }
  }
  return { mailbox, threads, noAddresses: !!data.noAddresses };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const helper = (process.env.PLANNER_URL || "").trim();
  if (!helper) return res.status(200).json({ success: false, notReady: true });
  if (req.method === "POST") {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const id = typeof b.id === "string" ? b.id.trim() : "";
    if (b.action !== "hide" || !/^[A-Za-z0-9]{6,40}$/.test(id)) return res.status(400).json({ success: false, error: "That can't be saved." });
    try {
      const reply = await fetch(`${helper}?${new URLSearchParams({ want: "mailHide", id })}`, { redirect: "follow" });
      if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
      const out = await reply.json();
      if (out && out.success === false && /unknown request/i.test(String(out.error || ""))) return res.status(200).json({ success: false, notReady: true });
      return res.status(200).json(out && out.success ? { success: true } : { success: false, error: "That wasn't saved. Try again." });
    } catch (e) {
      console.error("Mail hide failed:", e && e.message);
      return res.status(200).json({ success: false, error: "That wasn't saved. Try again." });
    }
  }
  const shop = typeof req.query?.shop === "string" ? req.query.shop.trim().slice(0, 120) : "";
  const params = shop ? { want: "shopMail", shop } : { want: "replyMail" };
  if (req.query?.fresh === "1") params.fresh = "1";
  try {
    const reply = await fetch(`${helper}?${new URLSearchParams(params)}`, { redirect: "follow" });
    if (!reply.ok) throw new Error(`The helper answered ${reply.status}`);
    const data = await reply.json();
    if (data && data.success === false && /unknown request/i.test(String(data.error || ""))) return res.status(200).json({ success: false, notReady: true });
    if (!data || !data.success) throw new Error((data && data.error) || "No mail came back");
    return res.status(200).json({ success: true, ...shapeMail(data) });
  } catch (e) {
    console.error("Mail read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Your shop emails couldn't be read right now." });
  }
}
