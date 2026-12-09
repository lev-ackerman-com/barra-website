/* Cloudflare Worker: sariling emails ng Barra's (password reset + verify Gmail)
   POST /api/send-reset   { "email": "name@gmail.com" }      -> password reset email
   POST /api/send-verify  { "idToken": "<Firebase ID token>" } -> verify-Gmail email (para sa naka-login na user lang)
   POST /api/check-email  { "email": "name@gmail.com" }       -> { ok:true, taken:true|false }  (live check habang nagta-type sa Sign up)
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/send-reset") return sendReset(request, env);
    if (url.pathname === "/api/send-verify") return sendVerify(request, env);
    if (url.pathname === "/api/check-email") return checkEmail(request, env);
    return env.ASSETS.fetch(request);
  }
};