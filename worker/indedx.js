/* Cloudflare Worker: sariling password-reset email ng Barra's
   POST /api/send-reset   { "email": "name@gmail.com" }
   1) kumuha ng Google access token gamit ang Firebase service account (Admin)
   2) gumawa ng password-reset code (Identity Toolkit, parehong ginagamit ng Firebase Admin SDK)
   3) buuin ang link papunta sa MISMONG website mo:  SITE_URL/?mode=resetPassword&oobCode=...
   4) ipadala gamit ang Gmail SMTP (sarili mong design)
   Lahat ng iba pang request ay napupunta sa website (assets). */
import { WorkerMailer } from "worker-mailer";

const GMAIL = /^[a-z0-9]([a-z0-9]|\.(?!\.)){4,28}[a-z0-9]@gmail\.com$/i;
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/* ---------- Google service-account token (RS256 JWT via WebCrypto) ---------- */
const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uText = (s) => b64u(new TextEncoder().encode(s));

async function getAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64uText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64uText(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + claim));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: head + "." + claim + "." + b64u(sig)
    })
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("token: " + JSON.stringify(j));
  return j.access_token;
}

/* ---------- Email design ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function resetHtml(link, site) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4ece1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ece1;padding:32px 12px;">
<tr><td align="center">
  <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#fffaf3;border:1px solid #e3d3c4;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
    <tr><td style="background:#3a171e;padding:26px 32px;">
      <img src="${esc(site)}/assets/images/logo-white.png" alt="Barra's" height="36" style="display:block;height:36px;border:0;">
    </td></tr>
    <tr><td style="padding:34px 32px 8px;color:#2a1015;">
      <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#2a1015;">Reset your password</h1>
      <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#7b6562;">We got a request to reset the password for your Barra's account. Press the button below to choose a new one.</p>
      <p style="margin:0 0 26px;"><a href="${esc(link)}" style="display:inline-block;background:#c8321e;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;border-radius:999px;">Choose a new password</a></p>
      <p style="margin:0 0 6px;font-size:13px;line-height:1.6;color:#7b6562;">Button not working? Copy and paste this link into your browser:</p>
      <p style="margin:0 0 24px;font-size:12px;line-height:1.5;word-break:break-all;"><a href="${esc(link)}" style="color:#c8321e;">${esc(link)}</a></p>
    </td></tr>
    <tr><td style="padding:0 32px 30px;">
      <div style="border-top:1px solid #e3d3c4;padding-top:18px;font-size:12px;line-height:1.6;color:#7b6562;">
        This link works once and expires in about an hour. If you did not ask for this, you can ignore this email. Your password will stay the same.
      </div>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

const resetText = (link) =>
  `Reset your Barra's password\n\nOpen this link to choose a new password:\n${link}\n\nThe link works once and expires in about an hour. If you did not ask for this, ignore this email.`;

/* ---------- handler ---------- */
async function sendReset(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const origin = request.headers.get("origin");
  if (origin && origin !== site) return json({ ok: false, error: "origin" }, 403);

  let email = "";
  try { email = String((await request.json()).email || "").trim().toLowerCase(); } catch { /* wala */ }
  if (!GMAIL.test(email)) return json({ ok: false, error: "email" }, 400);

  /* Parehong sagot kahit walang account (para hindi malaman kung may account o wala) */
  const generic = json({ ok: true });

  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = await getAccessToken(sa);
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:sendOobCode`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ requestType: "PASSWORD_RESET", email, returnOobLink: true })
    });
    const j = await r.json();
    if (!r.ok) {
      const m = (j && j.error && j.error.message) || "";
      if (/EMAIL_NOT_FOUND|USER_NOT_FOUND/.test(m)) return generic;   /* walang account: walang ipapadala */
      console.error("sendOobCode", JSON.stringify(j));
      return json({ ok: false, error: "server" }, 502);
    }
    const code = j.oobCode || new URL(j.oobLink).searchParams.get("oobCode");
    const link = `${site}/?mode=resetPassword&oobCode=${encodeURIComponent(code)}`;

    const mailer = await WorkerMailer.connect({
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      startTls: true,
      credentials: { username: env.SMTP_USER, password: env.SMTP_PASS },
      authType: "plain"
    });
    await mailer.send({
      from: { name: "Barra's", email: env.SMTP_USER },
      to: email,
      subject: "Reset your Barra's password",
      text: resetText(link),
      html: resetHtml(link, site)
    });
    await mailer.close();
  } catch (e) {
    console.error("send-reset", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
  return generic;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/send-reset") return sendReset(request, env);
    return env.ASSETS.fetch(request);
  }
};