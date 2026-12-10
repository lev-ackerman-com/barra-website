/* Cloudflare Worker: sariling emails ng Barra's (password reset + verify Gmail)
   POST /api/send-reset   { "email": "name@gmail.com" }      -> password reset email
   POST /api/send-verify  { "idToken": "<Firebase ID token>" } -> verify-Gmail email (para sa naka-login na user lang)
   POST /api/check-email  { "email": "name@gmail.com" }       -> { ok:true, taken:true|false }  (live check habang nagta-type sa Sign up)
   POST /api/delete-start   { "idToken", "password" }  -> tine-tsek ang password sa server, nagpapadala ng 6-digit code sa Gmail (Delete account)
   POST /api/delete-confirm { "idToken", "code" }      -> pag tama ang code: i-mark ang profile na deleted at buburahin ang login (Admin)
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

let tokenCache = { t: "", exp: 0 };   /* itabi ang token (1 oras) para hindi gumawa ng bago sa bawat request */
async function getAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache.t && tokenCache.exp > now + 120) return tokenCache.t;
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
  tokenCache = { t: j.access_token, exp: now + (Number(j.expires_in) || 3600) };
  return j.access_token;
}

/* ---------- Email design (iisang design, iba-iba lang ang laman) ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function emailHtml({ title, intro, button, note }, link, site) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4ece1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ece1;padding:32px 12px;">
<tr><td align="center">
  <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#fffaf3;border:1px solid #e3d3c4;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
    <tr><td style="background:#fffaf3;padding:20px 32px 16px;border-bottom:3px solid #c8321e;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;padding-right:12px;"><img src="${esc(site)}/assets/images/logo.png" alt="" width="56" height="56" style="display:block;width:56px;height:56px;border:0;"></td>
        <td style="vertical-align:middle;">
          <div style="font-size:20px;font-weight:bold;line-height:1.2;color:#2a1015;">Barra's</div>
          <div style="font-size:12px;line-height:1.4;color:#7b6562;letter-spacing:.04em;">Transportation Services</div>
        </td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:34px 32px 8px;color:#2a1015;">
      <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#2a1015;">${esc(title)}</h1>
      <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#7b6562;">${esc(intro)}</p>
      <p style="margin:0 0 26px;"><a href="${esc(link)}" style="display:inline-block;background:#c8321e;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;border-radius:999px;">${esc(button)}</a></p>
      <p style="margin:0 0 6px;font-size:13px;line-height:1.6;color:#7b6562;">Button not working? Copy and paste this link into your browser:</p>
      <p style="margin:0 0 24px;font-size:12px;line-height:1.5;word-break:break-all;"><a href="${esc(link)}" style="color:#c8321e;">${esc(link)}</a></p>
    </td></tr>
    <tr><td style="padding:0 32px 30px;">
      <div style="border-top:1px solid #e3d3c4;padding-top:18px;font-size:12px;line-height:1.6;color:#7b6562;">
        ${esc(note)}
      </div>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

const MAIL = {
  reset: {
    subject: "Reset your Barra's password",
    title: "Reset your password",
    intro: "We got a request to reset the password for your Barra's account. Press the button below to choose a new one.",
    button: "Choose a new password",
    note: "This link works once and expires in about an hour. If you did not ask for this, you can ignore this email. Your password will stay the same.",
    text: (link) => `Reset your Barra's password\n\nOpen this link to choose a new password:\n${link}\n\nThe link works once and expires in about an hour. If you did not ask for this, ignore this email.`
  },
  verify: {
    subject: "Verify your Email for Barra's",
    title: "Verify your Email",
    intro: "Welcome to Barra's! Press the button below to confirm this Email address and finish setting up your account.",
    button: "Verify Email",
    note: "If you did not create a Barra's account, you can ignore this email. No account will be activated without this step.",
    text: (link) => `Verify your Email for Barra's\n\nOpen this link to confirm your Email and finish setting up your account:\n${link}\n\nIf you did not create a Barra's account, ignore this email.`
  }
};

async function sendMail(env, kind, to, link, site) {
  const m = MAIL[kind];
  const mailer = await WorkerMailer.connect({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    startTls: true,
    credentials: { username: env.SMTP_USER, password: env.SMTP_PASS },
    authType: "plain"
  });
  try {
    await mailer.send({
      from: { name: "Barra's", email: env.SMTP_USER },
      to,
      subject: m.subject,
      text: m.text(link),
      html: emailHtml(m, link, site)
    });
  } finally {
    await mailer.close();
  }
}

/* gumawa ng oobCode (Firebase Admin, parang generatePasswordResetLink / generateEmailVerificationLink) */
async function makeCode(sa, requestType, email) {
  const token = await getAccessToken(sa);
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:sendOobCode`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ requestType, email, returnOobLink: true })
  });
  const j = await r.json();
  if (!r.ok) return { error: (j && j.error && j.error.message) || "unknown", raw: j };
  return { code: j.oobCode || new URL(j.oobLink).searchParams.get("oobCode") };
}

/* tingnan kung may account ang Gmail (Firebase Admin lookup). true / false / null (hindi matiyak) */
async function userExists(sa, email) {
  try {
    const token = await getAccessToken(sa);
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:lookup`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ email: [email] })
    });
    if (!r.ok) return null;
    const j = await r.json();
    return !!(j && j.users && j.users.length);
  } catch { return null; }
}

/* ---------- POST /api/send-reset ---------- */
async function sendReset(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const origin = request.headers.get("origin");
  if (origin && origin !== site) return json({ ok: false, error: "origin" }, 403);

  let email = "";
  try { email = String((await request.json()).email || "").trim().toLowerCase(); } catch { /* wala */ }
  if (!GMAIL.test(email)) return json({ ok: false, error: "email" }, 400);

  const generic = json({ ok: true });
  const notRegistered = () => json({ ok: false, error: "not-registered" }, 404);

  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    /* walang account: sabihin nang malinaw na hindi pa registered ang Gmail (walang ipapadalang email) */
    if ((await userExists(sa, email)) === false) return notRegistered();
    const res = await makeCode(sa, "PASSWORD_RESET", email);
    if (res.error) {
      if (/NOT_FOUND/.test(res.error)) return notRegistered();
      console.error("sendOobCode", JSON.stringify(res.raw));
      return json({ ok: false, error: "server" }, 502);
    }
    const link = `${site}/?mode=resetPassword&oobCode=${encodeURIComponent(res.code)}`;
    await sendMail(env, "reset", email, link, site);
  } catch (e) {
    console.error("send-reset", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
  return generic;
}

/* ---------- POST /api/send-verify ----------
   Kailangan ng Firebase ID token ng naka-login na user. Ang email na pinapadalhan ay GALING SA TOKEN
   (hindi sa request), kaya walang makakapagpadala ng verify email sa ibang tao. */
async function sendVerify(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const origin = request.headers.get("origin");
  if (origin && origin !== site) return json({ ok: false, error: "origin" }, 403);

  let idToken = "";
  try { idToken = String((await request.json()).idToken || ""); } catch { /* wala */ }
  if (!idToken) return json({ ok: false, error: "token" }, 400);

  try {
    /* 1) alamin kung sino ang may-ari ng token (Firebase mismo ang nagva-validate) */
    const lr = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken })
    });
    const lj = await lr.json();
    const u = lj && lj.users && lj.users[0];
    if (!lr.ok || !u) return json({ ok: false, error: "token" }, 401);
    const email = String(u.email || "").toLowerCase();
    if (!GMAIL.test(email)) return json({ ok: false, error: "email" }, 400);
    if (u.emailVerified) return json({ ok: true, verified: true });

    /* 2) gumawa ng verify code at buuin ang link papunta sa MISMONG website */
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const res = await makeCode(sa, "VERIFY_EMAIL", email);
    if (res.error) {
      console.error("sendOobCode verify", JSON.stringify(res.raw));
      return json({ ok: false, error: "server" }, 502);
    }
    const link = `${site}/?mode=verifyEmail&oobCode=${encodeURIComponent(res.code)}`;

    /* 3) ipadala gamit ang Gmail SMTP */
    await sendMail(env, "verify", email, link, site);
  } catch (e) {
    console.error("send-verify", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
  return json({ ok: true });
}

/* ---------- POST /api/check-email ----------
   Sinasabi lang kung may account na ang Gmail (para sa live check sa Sign up). Walang ibang impormasyon na ibinibigay. */
const hits = new Map();   /* simpleng limit bawat IP: 40 request kada minuto (sa isang Worker instance) */
function limited(ip) {
  const now = Date.now(), h = (hits.get(ip) || []).filter((t) => now - t < 60000);
  h.push(now); hits.set(ip, h);
  if (hits.size > 500) for (const [k, v] of hits) if (!v.some((t) => now - t < 60000)) hits.delete(k);
  return h.length > 40;
}
async function checkEmail(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const origin = request.headers.get("origin");
  if (origin && origin !== site) return json({ ok: false, error: "origin" }, 403);
  if (limited(request.headers.get("cf-connecting-ip") || "x")) return json({ ok: false, error: "slow" }, 429);

  let email = "";
  try { email = String((await request.json()).email || "").trim().toLowerCase(); } catch { /* wala */ }
  if (!GMAIL.test(email)) return json({ ok: false, error: "email" }, 400);

  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const token = await getAccessToken(sa);
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:lookup`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ email: [email] })
    });
    const j = await r.json();
    if (!r.ok) { console.error("check-email", JSON.stringify(j)); return json({ ok: false, error: "server" }, 502); }
    return json({ ok: true, taken: !!(j.users && j.users.length) });
  } catch (e) {
    console.error("check-email", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

/* =====================================================================
   DELETE ACCOUNT (password + 6-digit code sa Gmail)
   POST /api/delete-start   { idToken, password? } -> tine-tsek ang password SA SERVER, saka nagpapadala ng 6-digit code
   POST /api/delete-confirm { idToken, code }      -> pag tama ang code: mark deleted + burahin ang login + notification email
   Ang code ay naka-HMAC hash (hindi plain) sa Durable Object (OtpBox), valid 10 minuto, isang beses lang magagamit,
   maximum 5 maling try (tapos lock ng 5 minuto), 1 code kada 60 segundo. Ang Durable Object ang nagbibilang kaya hindi
   mapapalusutan ng sabay-sabay na request (hindi tulad ng KV).
   ===================================================================== */
const OTP_TTL = 600000;    /* 10 minuto */
const OTP_COOL = 60000;    /* 1 code kada 60 segundo */
const OTP_TRIES = 5;       /* maximum maling try */
const OTP_LOCK = 300000;   /* lock pagkatapos ng 5 maling try */

/* isang Durable Object kada user (idFromName("del:<uid>")). Storage lang ang ginagamit sa loob (walang fetch), kaya atomic. */
export class OtpBox {
  constructor(state) { this.st = state.storage; }
  async fetch(request) {
    const b = await request.json(), now = Date.now();
    const r = (await this.st.get("r")) || null;
    const out = (o) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
    const same = (x, y) => { if (typeof x !== "string" || typeof y !== "string" || x.length !== y.length) return false; let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i); return d === 0; };

    if (b.op === "issue") {
      if (r && r.lockUntil > now) return out({ ok: false, reason: "locked", wait: Math.ceil((r.lockUntil - now) / 1000) });
      if (r && r.h && now - r.sentAt < OTP_COOL && now < r.exp)
        return out({ ok: false, reason: "wait", wait: Math.ceil((OTP_COOL - (now - r.sentAt)) / 1000), expiresIn: Math.ceil((r.exp - now) / 1000) });
      await this.st.put("r", { h: String(b.h), exp: now + OTP_TTL, tries: 0, sentAt: now, lockUntil: 0 });
      await this.st.setAlarm(now + OTP_TTL + 60000);
      return out({ ok: true });
    }
    if (b.op === "cancel") {   /* hindi naipadala ang email: huwag hayaang ma-cooldown ang user */
      if (r && !(r.lockUntil > now)) await this.st.delete("r");
      return out({ ok: true });
    }
    if (b.op === "verify") {
      if (r && r.lockUntil > now) return out({ ok: false, reason: "locked", wait: Math.ceil((r.lockUntil - now) / 1000) });
      if (!r || !r.h) return out({ ok: false, reason: "none" });
      if (now > r.exp) { await this.st.delete("r"); return out({ ok: false, reason: "expired" }); }
      if (same(r.h, String(b.h))) { await this.st.delete("r"); return out({ ok: true }); }   /* isang beses lang magagamit */
      const tries = (r.tries || 0) + 1;
      if (tries >= OTP_TRIES) {
        await this.st.put("r", { h: "", exp: 0, tries, sentAt: r.sentAt, lockUntil: now + OTP_LOCK });
        await this.st.setAlarm(now + OTP_LOCK + 60000);
        return out({ ok: false, reason: "locked", wait: Math.ceil(OTP_LOCK / 1000) });
      }
      await this.st.put("r", { ...r, tries });
      return out({ ok: false, reason: "wrong", left: OTP_TRIES - tries });
    }
    return out({ ok: false, reason: "op" });
  }
  async alarm() { await this.st.deleteAll(); }   /* linisin ang luma */
}

const otpCall = async (env, uid, body) => {
  if (!env.OTP) throw new Error("OTP Durable Object binding is missing (wrangler.jsonc)");
  const stub = env.OTP.get(env.OTP.idFromName("del:" + uid));
  const r = await stub.fetch("https://otp.internal/", { method: "POST", body: JSON.stringify(body) });
  return r.json();
};
const otpDigits = () => {   /* 6 digits, walang bias */
  const a = new Uint32Array(1);
  do { crypto.getRandomValues(a); } while (a[0] >= 4294000000);
  return String(a[0] % 1000000).padStart(6, "0");
};
async function otpHash(env, uid, code) {
  const secret = String(env.OTP_SECRET || env.FIREBASE_SERVICE_ACCOUNT || "");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(uid + ":" + code));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/* alamin kung sino ang may-ari ng ID token (Firebase mismo ang nagva-validate) + auth_time + kung may password */
async function whoIs(env, idToken) {
  const lr = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken })
  });
  const lj = await lr.json().catch(() => null);
  const u = lj && lj.users && lj.users[0];
  if (!lr.ok || !u || u.disabled) return null;
  let authTime = 0;
  try {
    const p = JSON.parse(atob(String(idToken).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (p.sub && p.sub !== u.localId) return null;
    authTime = Number(p.auth_time) || 0;
  } catch { return null; }
  return {
    uid: u.localId,
    email: String(u.email || "").toLowerCase(),
    verified: !!u.emailVerified,
    hasPw: (u.providerUserInfo || []).some((p) => p.providerId === "password"),
    authTime
  };
}

/* tama ba ang password? (Firebase ang nagsusuri, sa server, hindi sa browser) -> "ok" | "bad" | "many" | "error" */
async function checkPassword(env, email, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  if (r.ok) return "ok";
  const j = await r.json().catch(() => ({}));
  const m = (j && j.error && j.error.message) || "";
  if (/TOO_MANY_ATTEMPTS/.test(m)) return "many";
  if (/INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND/.test(m)) return "bad";
  console.error("checkPassword", m);
  return "error";
}

/* limit bawat IP (hiwalay sa check-email) */
const hits2 = new Map();
function limitedBy(ip, key, max) {
  const now = Date.now(), k = key + ":" + ip, h = (hits2.get(k) || []).filter((t) => now - t < 60000);
  h.push(now); hits2.set(k, h);
  if (hits2.size > 500) for (const [kk, v] of hits2) if (!v.some((t) => now - t < 60000)) hits2.delete(kk);
  return h.length > max;
}

/* email na may malaking code (parehong design ng ibang email) */
function shellHtml(site, title, inner, note) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4ece1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4ece1;padding:32px 12px;">
<tr><td align="center">
  <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#fffaf3;border:1px solid #e3d3c4;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
    <tr><td style="background:#fffaf3;padding:20px 32px 16px;border-bottom:3px solid #c8321e;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;padding-right:12px;"><img src="${esc(site)}/assets/images/logo.png" alt="" width="56" height="56" style="display:block;width:56px;height:56px;border:0;"></td>
        <td style="vertical-align:middle;">
          <div style="font-size:20px;font-weight:bold;line-height:1.2;color:#2a1015;">Barra's</div>
          <div style="font-size:12px;line-height:1.4;color:#7b6562;letter-spacing:.04em;">Transportation Services</div>
        </td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:34px 32px 8px;color:#2a1015;">
      <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#2a1015;">${esc(title)}</h1>
      ${inner}
    </td></tr>
    <tr><td style="padding:0 32px 30px;">
      <div style="border-top:1px solid #e3d3c4;padding-top:18px;font-size:12px;line-height:1.6;color:#7b6562;">
        ${esc(note)}
      </div>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}
const pMail = (t) => `<p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#7b6562;">${esc(t)}</p>`;

function otpMail(code, site) {
  const intro = "Someone asked to delete your Barra's account. Enter this code on the website to confirm. It works once and expires in 10 minutes.";
  const note = "If you did not ask to delete your account, do NOT share this code. Your account is safe, but someone may know your password, so please change it right away. Barra's will never ask you for this code.";
  return {
    subject: "Your Barra's code to delete your account",
    text: `Delete your Barra's account\n\n${intro}\n\nYour code: ${code}\n\n${note}`,
    html: shellHtml(site, "Confirm account deletion",
      pMail(intro) +
      `<p style="margin:0 0 26px;text-align:center;"><span style="display:inline-block;background:#f4ece1;border:1px solid #e3d3c4;border-radius:12px;padding:14px 22px 14px 32px;font-family:Consolas,Menlo,'Courier New',monospace;font-size:34px;font-weight:bold;letter-spacing:10px;color:#2a1015;">${esc(code)}</span></p>`,
      note)
  };
}
function deletedMail(email, site) {
  const when = new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
  const intro = `The Barra's account for ${email} was deleted on ${when} (Philippine time). Your past requests stay in our records so our team can still follow them up.`;
  const note = "If this was not you, please contact us through our website as soon as possible. You are always welcome to create a new account.";
  return {
    subject: "Your Barra's account was deleted",
    text: `Your Barra's account was deleted\n\n${intro}\n\n${note}`,
    html: shellHtml(site, "Your account was deleted", pMail(intro), note)
  };
}
async function smtp(env, to, m) {
  const mailer = await WorkerMailer.connect({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    startTls: true,
    credentials: { username: env.SMTP_USER, password: env.SMTP_PASS },
    authType: "plain"
  });
  try {
    await mailer.send({ from: { name: "Barra's", email: env.SMTP_USER }, to, subject: m.subject, text: m.text, html: m.html });
  } finally {
    await mailer.close();
  }
}

/* Firestore (Admin, nilalampasan ang rules): users/{uid}.deleted */
async function markDeleted(sa, token, uid, on) {
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/users/${encodeURIComponent(uid)}?updateMask.fieldPaths=deleted&updateMask.fieldPaths=deletedAt`, {
    method: "PATCH",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ fields: { deleted: { booleanValue: on }, deletedAt: on ? { timestampValue: new Date().toISOString() } : { nullValue: null } } })
  });
  if (!r.ok) console.error("markDeleted", on, r.status, await r.text().catch(() => ""));
  return r.ok;
}

const sameSite = (request, env) => {
  const site = String(env.SITE_URL || "").replace(/\/+$/, "");
  const origin = request.headers.get("origin");
  return { site, ok: !(origin && origin !== site) };
};

/* ---------- POST /api/delete-start ---------- */
async function deleteStart(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { site, ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "ds", 12)) return json({ ok: false, error: "slow" }, 429);

  let b = {};
  try { b = await request.json(); } catch { /* wala */ }
  const idToken = String((b && b.idToken) || ""), password = typeof (b && b.password) === "string" ? b.password : "";
  if (!idToken) return json({ ok: false, error: "token" }, 400);

  try {
    const w = await whoIs(env, idToken);
    if (!w) return json({ ok: false, error: "token" }, 401);
    if (!GMAIL.test(w.email)) return json({ ok: false, error: "email" }, 400);
    if (!w.verified) return json({ ok: false, error: "verify" }, 403);

    if (w.hasPw) {
      /* 1) tama ba ang password? (sa server tine-tsek, hindi mapapalusutan ng browser) */
      if (!password || password.length > 256) return json({ ok: false, error: "nopass" }, 400);
      const pc = await checkPassword(env, w.email, password);
      if (pc === "many") return json({ ok: false, error: "too-many" }, 429);
      if (pc === "bad") return json({ ok: false, error: "password" }, 401);
      if (pc !== "ok") return json({ ok: false, error: "server" }, 502);
    } else if (Date.now() / 1000 - w.authTime > 600) {
      /* Google-only na account: kailangang bagong login gamit ang Google (sa loob ng 10 minuto) */
      return json({ ok: false, error: "reauth" }, 403);
    }

    /* 2) gumawa ng code, i-hash, itabi sa Durable Object (1 kada 60s) */
    const code = otpDigits();
    const res = await otpCall(env, w.uid, { op: "issue", h: await otpHash(env, w.uid, code) });
    if (!res.ok) return json({ ok: false, error: res.reason, wait: res.wait, expiresIn: res.expiresIn }, 429);

    /* 3) ipadala sa Gmail. Kung pumalya, alisin ang code para hindi ma-cooldown ang user */
    try { await smtp(env, w.email, otpMail(code, site)); }
    catch (e) { await otpCall(env, w.uid, { op: "cancel" }).catch(() => {}); throw e; }
    return json({ ok: true, email: w.email, expiresIn: OTP_TTL / 1000, resendIn: OTP_COOL / 1000 });
  } catch (e) {
    console.error("delete-start", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

/* ---------- POST /api/delete-confirm ---------- */
async function deleteConfirm(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { site, ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "dc", 20)) return json({ ok: false, error: "slow" }, 429);

  let b = {};
  try { b = await request.json(); } catch { /* wala */ }
  const idToken = String((b && b.idToken) || ""), code = String((b && b.code) || "").trim();
  if (!idToken) return json({ ok: false, error: "token" }, 400);
  if (!/^\d{6}$/.test(code)) return json({ ok: false, error: "format" }, 400);

  try {
    const w = await whoIs(env, idToken);
    if (!w) return json({ ok: false, error: "token" }, 401);
    if (!w.verified) return json({ ok: false, error: "verify" }, 403);

    /* tama ba ang code? (kapag tama, nauubos agad ang code) */
    const v = await otpCall(env, w.uid, { op: "verify", h: await otpHash(env, w.uid, code) });
    if (!v.ok) {
      const st = v.reason === "wrong" ? 401 : v.reason === "locked" ? 429 : v.reason === "expired" ? 410 : 400;
      return json({ ok: false, error: v.reason, left: v.left, wait: v.wait }, st);
    }

    /* tama: i-mark ang profile, saka burahin ang login */
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), token = await getAccessToken(sa);
    if (!(await markDeleted(sa, token, w.uid, true))) return json({ ok: false, error: "server" }, 502);
    const dr = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:delete`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ localId: w.uid })
    });
    if (!dr.ok) {
      console.error("accounts:delete", dr.status, await dr.text().catch(() => ""));
      await markDeleted(sa, token, w.uid, false).catch(() => {});   /* ibalik para hindi maiwan sa gitna */
      return json({ ok: false, error: "server" }, 502);
    }

    /* notification (hindi hadlang kung pumalya) */
    try { await smtp(env, w.email, deletedMail(w.email, site)); } catch (e) { console.error("deleted-mail", e && e.message); }
    return json({ ok: true });
  } catch (e) {
    console.error("delete-confirm", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/send-reset") return sendReset(request, env);
    if (url.pathname === "/api/send-verify") return sendVerify(request, env);
    if (url.pathname === "/api/check-email") return checkEmail(request, env);
    if (url.pathname === "/api/delete-start") return deleteStart(request, env);
    if (url.pathname === "/api/delete-confirm") return deleteConfirm(request, env);
    return env.ASSETS.fetch(request);
  }
};