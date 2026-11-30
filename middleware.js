// Passcode sign-in for the whole app.
// The passcode is kept in Vercel as APP_PASSCODE, never in this code.
// A device that types it once is remembered for about six months.
// Changing APP_PASSCODE in Vercel signs every device out.
import { next } from "@vercel/functions";

export const config = {
  // Everything except the Home Screen icons goes through the passcode check.
  matcher: ["/((?!icon\\.svg|apple-touch-icon\\.png|favicon\\.ico).*)"],
};

const COOKIE = "jc_pass";
const SIX_MONTHS = 60 * 60 * 24 * 182;

async function tokenFor(passcode) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(passcode), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("jc-shop-book-v1")));
  let text = "";
  for (const b of sig) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(header, name) {
  for (const part of (header || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

function page(message, status) {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Jack's Crackers">
<link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>Jack's Crackers</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Mulish:wght@400;700&family=Patrick+Hand+SC&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{min-height:100svh;display:flex;align-items:center;justify-content:center;background:#2d6a3f;font-family:Mulish,system-ui,sans-serif;color:#262626;padding:24px}
.card{background:#faf9f6;border-radius:16px;padding:28px 22px;width:100%;max-width:360px;text-align:center}
h1{font-family:'Patrick Hand SC',cursive;font-size:30px;color:#203329;margin-bottom:6px}
p{font-size:16px;color:#565656;margin-bottom:18px}
.msg{color:#993C1D;font-weight:700}
input{width:100%;font-size:18px;padding:14px;border:2px solid #d8d4c8;border-radius:10px;margin-bottom:14px;font-family:inherit}
button{width:100%;font-size:18px;font-weight:700;padding:14px;border:0;border-radius:10px;background:#e8be35;color:#262626;font-family:inherit}
</style></head><body><form class="card" method="POST" action="/signin">
<h1>Jack's Crackers</h1>
${message ? `<p class="msg">${message}</p>` : `<p>Type your passcode once on this device.</p>`}
<input type="password" name="passcode" autocomplete="current-password" aria-label="Passcode" placeholder="Passcode" required autofocus>
<button type="submit">Open the app</button>
</form></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export default async function middleware(request) {
  const passcode = process.env.APP_PASSCODE || "";
  const url = new URL(request.url);

  // No passcode saved in Vercel: keep the app closed rather than open to anyone.
  if (!passcode) {
    if (url.pathname.startsWith("/api/")) return Response.json({ success: false, error: "The app's passcode isn't set up yet." }, { status: 503 });
    return new Response("The app's passcode isn't set up yet.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  const expected = await tokenFor(passcode);

  if (url.pathname === "/signin" && request.method === "POST") {
    let typed = "";
    try { typed = String((await request.formData()).get("passcode") || ""); } catch (e) {}
    if (typed && sameText(await tokenFor(typed), expected)) {
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/",
          "Set-Cookie": `${COOKIE}=${expected}; Max-Age=${SIX_MONTHS}; Path=/; HttpOnly; Secure; SameSite=Lax`,
          "Cache-Control": "no-store",
        },
      });
    }
    // Slow down wrong tries.
    await new Promise((r) => setTimeout(r, 1500));
    return page("That passcode didn't match. Please try again.", 401);
  }

  if (sameText(readCookie(request.headers.get("cookie"), COOKIE), expected)) return next();

  if (url.pathname.startsWith("/api/")) return Response.json({ success: false, error: "Please type your passcode again." }, { status: 401 });
  return page("", 401);
}
