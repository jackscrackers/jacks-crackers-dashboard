// Reads shop emails waiting on Kevin's reply through the "Shops reader" Google script
// (version 2). The script only reads mail. Its private address is kept in Vercel as
// SHOPS_URL and never leaves the server.

function clean(text) {
  return String(text || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

export function shapeMail(data) {
  const mailbox = String(data.mailbox || "");
  return {
    mailbox,
    threads: (data.threads || []).map((t) => ({
      shop: clean(t.shop),
      from: clean(t.from),
      subject: clean(t.subject),
      snippet: clean(t.snippet),
      date: String(t.date || ""),
      link: "https://mail.google.com/mail/?authuser=" + encodeURIComponent(mailbox) + "#all/" + encodeURIComponent(String(t.threadId || "")),
    })),
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const address = (process.env.SHOPS_URL || "").trim();
  if (!address) return res.status(200).json({ success: false, notSetUp: true });
  try {
    const reply = await fetch(address + (address.includes("?") ? "&" : "?") + "want=mail", { redirect: "follow" });
    const data = await reply.json();
    // The first version of Shops reader answers with orders only: email reading isn't set up yet.
    if (!Array.isArray(data.threads) && Array.isArray(data.orders)) return res.status(200).json({ success: false, notSetUp: true });
    if (!data.success || !Array.isArray(data.threads)) throw new Error(data.error || "No mail came back");
    return res.status(200).json({ success: true, ...shapeMail(data) });
  } catch (e) {
    console.error("Mail read failed:", e && e.message);
    return res.status(200).json({ success: false, error: "Your shop emails couldn't be read right now." });
  }
}
