// Passcode sign-in for the whole app.
// The 6-digit passcode is kept in Vercel as APP_PASSCODE, never in this code.
// A device that types it once is remembered for about six months.
// Changing APP_PASSCODE (or SCRIPT_URL) in Vercel signs every device out.
// Wrong tries: 5 from one place, or 20 in all, pause new sign-ins for 15 minutes.
// Devices already signed in keep working during a pause.
import { next, ipAddress } from "@vercel/functions";

export const config = {
  // Everything except the Home Screen icons goes through the passcode check.
  matcher: ["/((?!icon\\.svg|apple-touch-icon\\.png|favicon\\.ico).*)"],
};

const COOKIE = "jc_pass";
const SIX_MONTHS = 60 * 60 * 24 * 182;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FROM_ONE_PLACE = 5;
const MAX_IN_ALL = 20;

// Wrong-try counts kept by this server copy.
const wrongByPlace = new Map();
let wrongInAll = [];

function recent(list, now) { return list.filter((t) => now - t < WINDOW_MS); }
function isPaused(place, now) {
  wrongInAll = recent(wrongInAll, now);
  const mine = recent(wrongByPlace.get(place) || [], now);
  wrongByPlace.set(place, mine);
  return mine.length >= MAX_FROM_ONE_PLACE || wrongInAll.length >= MAX_IN_ALL;
}
function noteWrong(place, now) {
  wrongInAll.push(now);
  wrongByPlace.set(place, [...(wrongByPlace.get(place) || []), now]);
  if (wrongByPlace.size > 5000) wrongByPlace.clear();
}

// The device token mixes in the private script address, which is secret,
// so nobody can make a token by guessing the 6 digits.
async function tokenFor(passcode, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret + "|" + passcode), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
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
${message ? `<p class="msg">${message}</p>` : `<p>Type your 6-digit passcode once on this device.</p>`}
<input type="password" name="passcode" inputmode="numeric" pattern="[0-9]*" autocomplete="current-password" aria-label="Passcode" placeholder="6-digit passcode" required autofocus>
<button type="submit">Open the app</button>
</form></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export default async function middleware(request) {
  // Test copies only: the Bake Days check needs no passcode and shows no names. Removed before going live.
  { const u = new URL(request.url); if (u.pathname === "/api/week" && u.searchParams.get("check") === "1" && process.env.VERCEL_ENV === "preview") return next(); }

  const passcode = (process.env.APP_PASSCODE || "").trim();
  const secret = (process.env.SCRIPT_URL || "").trim();
  const url = new URL(request.url);

  // No passcode saved in Vercel: keep the app closed rather than open to anyone.
  if (!passcode || !secret) {
    if (url.pathname.startsWith("/api/")) return Response.json({ success: false, error: "The app's passcode isn't set up yet." }, { status: 503 });
    return new Response("The app's passcode isn't set up yet.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  const expected = await tokenFor(passcode, secret);

  if (url.pathname === "/signin" && request.method === "POST") {
    const now = Date.now();
    const place = ipAddress(request) || request.headers.get("x-forwarded-for") || "unknown";
    if (isPaused(place, now)) return page("Too many wrong tries. Please wait 15 minutes, then try again.", 429);
    let typed = "";
    try { typed = String((await request.formData()).get("passcode") || "").trim(); } catch (e) {}
    if (typed && sameText(await tokenFor(typed, secret), expected)) {
      wrongByPlace.delete(place);
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/",
          "Set-Cookie": `${COOKIE}=${expected}; Max-Age=${SIX_MONTHS}; Path=/; HttpOnly; Secure; SameSite=Lax`,
          "Cache-Control": "no-store",
        },
      });
    }
    // Count and slow down wrong tries.
    noteWrong(place, now);
    await new Promise((r) => setTimeout(r, 1500));
    return page("That passcode didn't match. Please try again.", 401);
  }

  if (sameText(readCookie(request.headers.get("cookie"), COOKIE), expected)) return next();

  if (url.pathname.startsWith("/api/")) return Response.json({ success: false, error: "Please type your passcode again." }, { status: 401 });
  return page("", 401);
}
