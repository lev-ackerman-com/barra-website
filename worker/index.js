/* Cloudflare Worker: sariling emails ng Barra's Transportation Services (password reset + verify Gmail)
   POST /api/send-reset   { "email": "name@gmail.com" }      -> email na may 6-digit code (nasa unahan) + button na link para sa password reset
   POST /api/send-verify  { "idToken": "<Firebase ID token>" } -> email na may 6-digit code + button na link para sa verify Gmail (naka-login na user lang)
   POST /api/verify-code  { "idToken", "code" }               -> pag tama ang code: minamarkahang verified ang Gmail sa Firebase (Admin), saka uubusin ang code
   POST /api/reset-confirm { "email", "code" }                -> pag tama ang code: ibinibigay ang one-time oobCode para pumili ng bagong password
   POST /api/check-email  { "email": "name@gmail.com" }       -> { ok:true, taken:true|false }  (live check habang nagta-type sa Sign up)
   POST /api/delete-start   { "idToken", "password" }  -> tine-tsek ang password sa server, nagpapadala ng 6-digit code sa Gmail (Delete account)
   POST /api/delete-confirm { "idToken", "code" }      -> pag tama ang code: i-mark ang profile na deleted at buburahin ang login (Admin)
   1) kumuha ng Google access token gamit ang Firebase service account (Admin)
   2) gumawa ng password-reset code (Identity Toolkit, parehong ginagamit ng Firebase Admin SDK)
   3) buuin ang link papunta sa MISMONG website mo:  SITE_URL/?mode=resetPassword&oobCode=...
   4) ipadala gamit ang Gmail SMTP (sarili mong design)
   POST /api/send-request   multipart: { idToken, type, data, files[] } -> email ng Complaint / Lost and found / Feedback na may kasamang litrato o PDF (hanggang 3 file)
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

/* markahan na verified ang Gmail sa Firebase (Admin: accounts:update). Hindi na kailangan ng pangalawang oobCode, kaya wala nang
   pangalawang tawag sa sendOobCode na puwedeng pumalya pagkatapos nang magamit ang code. */
async function markVerified(sa, uid) {
  try {
    const token = await getAccessToken(sa);
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:update`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ localId: uid, emailVerified: true })
    });
    if (!r.ok) { console.error("markVerified", r.status, await r.text().catch(() => "")); return false; }
    return true;
  } catch (e) { console.error("markVerified", e && e.message); return false; }
}

/* hanapin ang account ng Gmail (Firebase Admin lookup). user object / false (wala) / null (hindi matiyak) */
async function findUser(sa, email) {
  try {
    const token = await getAccessToken(sa);
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:lookup`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ email: [email] })
    });
    if (!r.ok) return null;
    const j = await r.json();
    return (j && j.users && j.users[0]) || false;
  } catch { return null; }
}

/* ---------- Email helpers ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- Email na may CODE sa unahan + button na link (Sign up verify at Reset password) ----------
   Iisang design. Ang code ay nasa subject at sa malaking kahon; ang button ay ang link ng Firebase papunta sa website. */
const LINKMAIL = {
  verify: {
    title: "Verify your Email",
    intro: "Welcome to Barra's Transportation Services! Enter this code on the website to verify your Email address. It works once and expires in 10 minutes.",
    sub: "Prefer one tap? Press the button instead:",
    button: "Verify Email",
    note: "If you did not create a Barra's Transportation Services account, you can ignore this email. Nothing will be activated without this step. We will never ask you for this code.",
    subject: (c) => `${c} is your Barra's verification code`
  },
  reset: {
    title: "Reset your password",
    intro: "We got a request to reset the password for your Barra's Transportation Services account. Enter this code on the website to continue. It works once and expires in 10 minutes.",
    sub: "Prefer one tap? Press the button instead:",
    button: "Choose a new password",
    note: "If you did not ask for this, you can ignore this email and your password will stay the same. Do NOT share this code. We will never ask you for it.",
    subject: (c) => `${c} is your Barra's password reset code`
  }
};
function linkMail(kind, code, link, site) {
  const m = LINKMAIL[kind];
  const inner =
    pMail(m.intro) +
    `<p style="margin:0 0 26px;text-align:center;"><span style="display:inline-block;background:#f4ece1;border:1px solid #e3d3c4;border-radius:12px;padding:14px 22px 14px 32px;font-family:Consolas,Menlo,'Courier New',monospace;font-size:34px;font-weight:bold;letter-spacing:10px;color:#2a1015;">${esc(code)}</span></p>` +
    `<p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:#7b6562;text-align:center;">${esc(m.sub)}</p>` +
    `<p style="margin:0 0 22px;text-align:center;"><a href="${esc(link)}" style="display:inline-block;background:#c8321e;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;border-radius:999px;">${esc(m.button)}</a></p>` +
    `<p style="margin:0 0 6px;font-size:12px;line-height:1.6;color:#7b6562;">Button not working? Copy and paste this link into your browser:</p>` +
    `<p style="margin:0 0 24px;font-size:12px;line-height:1.5;word-break:break-all;"><a href="${esc(link)}" style="color:#c8321e;">${esc(link)}</a></p>`;
  return {
    subject: m.subject(code),
    text: `${m.title}\n\nYour code: ${code}\n\n${m.intro}\n\n${m.sub} ${link}\n\n${m.note}`,
    html: shellHtml(site, m.title, inner, m.note)
  };
}

/* mga sagot kapag mali ang code (pareho sa Delete) */
function otpFail(v) {
  const st = v.reason === "wrong" ? 401 : v.reason === "locked" ? 429 : v.reason === "expired" ? 410 : 400;
  return json({ ok: false, error: v.reason, left: v.left, wait: v.wait }, st);
}

/* gumawa ng code, itabi (hash) sa Durable Object, gumawa ng link, at ipadala. Kapag pumalya ang pagpapadala, alisin ang code.
   return: { res: Response } kung may problema, o { sent:true } / { already:true,... } */
async function issueAndSend(env, sa, ns, kind, uid, email, site) {
  const code = otpDigits();
  const iss = await otpCall(env, uid, { op: "issue", h: await otpHash(env, uid, code, ns) }, ns);
  if (!iss.ok) {
    if (iss.reason === "wait") return { already: true, expiresIn: iss.expiresIn, resendIn: iss.wait };   /* may code na kakapadala lang: huwag nang magpadala ulit */
    return { res: json({ ok: false, error: iss.reason, wait: iss.wait }, 429) };
  }
  try {
    const rt = kind === "reset" ? "PASSWORD_RESET" : "VERIFY_EMAIL";
    const made = await makeCode(sa, rt, email);
    if (made.error) { console.error("sendOobCode", kind, JSON.stringify(made.raw)); throw new Error("oob"); }
    const link = `${site}/?mode=${kind === "reset" ? "resetPassword" : "verifyEmail"}&oobCode=${encodeURIComponent(made.code)}`;
    await smtp(env, email, linkMail(kind, code, link, site));
  } catch (e) {
    await otpCall(env, uid, { op: "cancel" }, ns).catch(() => {});
    throw e;
  }
  return { sent: true, expiresIn: OTP_TTL / 1000, resendIn: OTP_COOL / 1000 };
}

/* ---------- POST /api/send-reset ---------- */
async function sendReset(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { site, ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "sr", 12)) return json({ ok: false, error: "slow" }, 429);

  let email = "";
  try { email = String((await request.json()).email || "").trim().toLowerCase(); } catch { /* wala */ }
  if (!GMAIL.test(email)) return json({ ok: false, error: "email" }, 400);

  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const u = await findUser(sa, email);
    /* walang account: sabihin nang malinaw na hindi pa registered ang Gmail (walang ipapadalang email) */
    if (u === false) return json({ ok: false, error: "not-registered" }, 404);
    if (!u) return json({ ok: false, error: "server" }, 502);
    const r = await issueAndSend(env, sa, "rst", "reset", u.localId, email, site);
    if (r.res) return r.res;
    return json({ ok: true, already: !!r.already, expiresIn: r.expiresIn, resendIn: r.resendIn });
  } catch (e) {
    console.error("send-reset", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

/* ---------- POST /api/send-verify ----------
   Kailangan ng Firebase ID token ng naka-login na user. Ang email na pinapadalhan ay GALING SA TOKEN
   (hindi sa request), kaya walang makakapagpadala ng verify email sa ibang tao. */
async function sendVerify(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { site, ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "sv", 12)) return json({ ok: false, error: "slow" }, 429);

  let idToken = "";
  try { idToken = String((await request.json()).idToken || ""); } catch { /* wala */ }
  if (!idToken) return json({ ok: false, error: "token" }, 400);

  try {
    const w = await whoIs(env, idToken);   /* Firebase mismo ang nagva-validate ng token */
    if (!w) return json({ ok: false, error: "token" }, 401);
    if (!GMAIL.test(w.email)) return json({ ok: false, error: "email" }, 400);
    if (w.verified) return json({ ok: true, verified: true });
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const r = await issueAndSend(env, sa, "ver", "verify", w.uid, w.email, site);
    if (r.res) return r.res;
    return json({ ok: true, already: !!r.already, expiresIn: r.expiresIn, resendIn: r.resendIn });
  } catch (e) {
    console.error("send-verify", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

/* ---------- POST /api/verify-code ----------
   Tama ang 6-digit code -> ibibigay ang one-time oobCode; ang browser ang magva-validate nito sa Firebase (applyActionCode). */
async function verifyCode(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "vc", 20)) return json({ ok: false, error: "slow" }, 429);

  let b = {};
  try { b = await request.json(); } catch { /* wala */ }
  const idToken = String((b && b.idToken) || ""), code = String((b && b.code) || "").trim();
  if (!idToken) return json({ ok: false, error: "token" }, 400);
  if (!/^\d{6}$/.test(code)) return json({ ok: false, error: "format" }, 400);

  try {
    const w = await whoIs(env, idToken);
    if (!w) return json({ ok: false, error: "token" }, 401);
    if (w.verified) return json({ ok: true, verified: true });
    /* 1) tama ba ang code? (hindi pa ito inuubos) */
    const v = await otpCall(env, w.uid, { op: "verify", keep: true, h: await otpHash(env, w.uid, code, "ver") }, "ver");
    if (!v.ok) return otpFail(v);
    /* 2) i-verify ang Gmail sa Firebase. Kapag pumalya, nananatiling valid ang code kaya puwedeng ulitin ng user */
    if (!(await markVerified(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), w.uid))) return json({ ok: false, error: "server" }, 502);
    /* 3) tapos na: ubusin ang code (isang beses lang magagamit) */
    await otpCall(env, w.uid, { op: "cancel" }, "ver").catch(() => {});
    return json({ ok: true, verified: true });
  } catch (e) {
    console.error("verify-code", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

/* ---------- POST /api/reset-confirm ----------
   Tama ang 6-digit code -> ibibigay ang one-time oobCode para pumili ng bagong password (confirmPasswordReset sa browser). */
async function resetConfirm(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "rc", 20)) return json({ ok: false, error: "slow" }, 429);

  let b = {};
  try { b = await request.json(); } catch { /* wala */ }
  const email = String((b && b.email) || "").trim().toLowerCase(), code = String((b && b.code) || "").trim();
  if (!GMAIL.test(email)) return json({ ok: false, error: "email" }, 400);
  if (!/^\d{6}$/.test(code)) return json({ ok: false, error: "format" }, 400);

  try {
    const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
    const u = await findUser(sa, email);
    if (u === false) return json({ ok: false, error: "none" }, 400);
    if (!u) return json({ ok: false, error: "server" }, 502);
    const v = await otpCall(env, u.localId, { op: "verify", h: await otpHash(env, u.localId, code, "rst") }, "rst");
    if (!v.ok) return otpFail(v);
    const made = await makeCode(sa, "PASSWORD_RESET", email);
    if (made.error) { console.error("reset-confirm oob", JSON.stringify(made.raw)); return json({ ok: false, error: "server" }, 502); }
    return json({ ok: true, oobCode: made.code });
  } catch (e) {
    console.error("reset-confirm", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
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

/* isang Durable Object kada user kada gamit (idFromName("del:<uid>"), "ver:<uid>", "rst:<uid>"). Storage lang ang ginagamit sa loob (walang fetch), kaya atomic. */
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
      if (same(r.h, String(b.h))) { if (!b.keep) await this.st.delete("r"); return out({ ok: true }); }   /* isang beses lang magagamit (kapag keep, ubusin pagkatapos gamit ang op "cancel") */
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

const otpCall = async (env, uid, body, ns = "del") => {
  if (!env.OTP) throw new Error("OTP Durable Object binding is missing (wrangler.jsonc)");
  const stub = env.OTP.get(env.OTP.idFromName(ns + ":" + uid));
  const r = await stub.fetch("https://otp.internal/", { method: "POST", body: JSON.stringify(body) });
  return r.json();
};
const otpDigits = () => {   /* 6 digits, walang bias */
  const a = new Uint32Array(1);
  do { crypto.getRandomValues(a); } while (a[0] >= 4294000000);
  return String(a[0] % 1000000).padStart(6, "0");
};
async function otpHash(env, uid, code, ns = "del") {
  const secret = String(env.OTP_SECRET || env.FIREBASE_SERVICE_ACCOUNT || "");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode((ns === "del" ? "" : ns + ":") + uid + ":" + code));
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
    name: String(u.displayName || ""),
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
  const intro = "Someone asked to delete your Barra's Transportation Services account. Enter this code on the website to confirm. It works once and expires in 10 minutes.";
  const note = "If you did not ask to delete your account, do NOT share this code. Your account is safe, but someone may know your password, so please change it right away. Barra's Transportation Services will never ask you for this code.";
  return {
    subject: "Your Barra's code to delete your account",
    text: `Delete your Barra's Transportation Services account\n\n${intro}\n\nYour code: ${code}\n\n${note}`,
    html: shellHtml(site, "Confirm account deletion",
      pMail(intro) +
      `<p style="margin:0 0 26px;text-align:center;"><span style="display:inline-block;background:#f4ece1;border:1px solid #e3d3c4;border-radius:12px;padding:14px 22px 14px 32px;font-family:Consolas,Menlo,'Courier New',monospace;font-size:34px;font-weight:bold;letter-spacing:10px;color:#2a1015;">${esc(code)}</span></p>`,
      note)
  };
}
function deletedMail(email, site) {
  const when = new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
  const intro = `The Barra's Transportation Services account for ${email} was deleted on ${when} (Philippine time). Your past requests stay in our records so our team can still follow them up.`;
  const note = "If this was not you, please contact us through our website as soon as possible. You are always welcome to create a new account.";
  return {
    subject: "Your Barra's account was deleted",
    text: `Your Barra's Transportation Services account was deleted\n\n${intro}\n\n${note}`,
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
    await mailer.send({
      from: { name: "Barra's Transportation Services", email: env.SMTP_USER }, to, subject: m.subject, text: m.text, html: m.html,
      ...(m.reply ? { reply: m.reply } : {}),
      ...(m.attachments && m.attachments.length ? { attachments: m.attachments } : {})
    });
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

/* =====================================================================
   REQUEST NA MAY ATTACHMENTS (Complaint, Lost and found, Feedback)
   POST /api/send-request   multipart/form-data:  idToken, type, data (JSON ng mga sagot sa form), files (0 hanggang 3)
   - kailangang naka-login at verified Gmail ang nagpapadala (Firebase mismo ang nagva-validate ng token)
   - hanggang 3 file, 5 MB bawat isa, 6 MB lahat. JPG, PNG, WebP at PDF lang.
   - sinusuri ang AKTWAL na laman ng file (magic bytes), hindi ang extension o ang sinasabing type ng browser
   - ang email ay ipinapadala sa REQUEST_TO (wrangler.jsonc) gamit ang parehong Gmail SMTP ng OTP. Walang itinatabi na file kahit saan.
   ===================================================================== */
const RQ_MAX_FILES = 3;
const RQ_MAX_FILE = 5 * 1024 * 1024;
const RQ_MAX_TOTAL = 6 * 1024 * 1024;   /* 128 MB lang ang memory ng Worker: bawat 1 MB ng file ay ~10 MB na memory sa pagbuo ng email */
const RQ = {
  complaint: { subject: "New complaint", need: ["details"], keys: ["bus", "route", "when", "category", "details", "name", "email", "phone"] },
  lost: { subject: "Lost item report", need: ["item", "details"], keys: ["item", "bus", "date", "details", "name", "phone", "email"] },
  feedback: { subject: "New feedback", need: ["message"], keys: ["rating", "bus", "message"] }
};
const RQ_LABEL = { name: "Name", email: "Email", phone: "Phone", date: "Date", route: "Route", details: "Details", bus: "Bus number", when: "Date and time of incident", item: "Item", rating: "Rating (stars)", message: "Feedback", category: "Category" };
const MAIL_OK = /^[^\s@<>"',;:\\()[\]]{1,64}@[^\s@<>"',;:\\()[\]]{1,190}\.[^\s@<>"',;:\\()[\]]{2,}$/;

/* anong klase talaga ang file? (null kung hindi JPG, PNG, WebP o PDF) */
function sniffFile(b) {
  const at = (i, s) => { for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; };
  if (b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && at(1, "PNG\r\n\x1a\n")) return { mime: "image/png", ext: "png" };
  if (at(0, "RIFF") && at(8, "WEBP")) return { mime: "image/webp", ext: "webp" };
  if (at(0, "%PDF-")) return { mime: "application/pdf", ext: "pdf" };
  return null;
}
/* base64 (mabilis na paraan kung meron ang runtime, kung wala ay paunti-unting btoa) */
function toB64(u8) {
  if (typeof u8.toBase64 === "function") return u8.toBase64();
  let out = "";
  for (let i = 0; i < u8.length; i += 0x6000) out += String.fromCharCode.apply(null, u8.subarray(i, i + 0x6000));
  return btoa(out);
}
/* ligtas na pangalan ng file (ASCII lang, walang quote o espasyo) at ang extension ay galing sa aktwal na laman */
function safeFileName(n, ext, i) {
  const base = String(n || "").replace(/\.[^.]*$/, "").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "").slice(0, 50);
  return (base || "attachment-" + (i + 1)) + "." + ext;
}
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

function cleanRequestFields(type, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const k of RQ[type].keys) {
    if (raw[k] === undefined || raw[k] === null) continue;
    const v = String(raw[k]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
    if (v) out[k] = v.slice(0, k === "details" || k === "message" ? 1500 : 200);
  }
  return RQ[type].need.every((k) => out[k]) ? out : null;
}

function requestMail(type, f, w, files, site) {
  const rows = Object.entries(f).filter(([k]) => RQ_LABEL[k]);
  const who = (w.name ? w.name + " " : "") + "<" + w.email + ">";
  const tr = (l, v) => `<tr><td style="padding:8px 14px 8px 0;vertical-align:top;font-size:13px;line-height:1.5;color:#7b6562;white-space:nowrap;">${esc(l)}</td><td style="padding:8px 0;vertical-align:top;font-size:14px;line-height:1.5;color:#2a1015;white-space:pre-wrap;word-break:break-word;">${esc(v)}</td></tr>`;
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border-top:1px solid #e3d3c4;">` +
    rows.map(([k, v]) => tr(RQ_LABEL[k], k === "rating" ? v + " / 5" : v)).join("") +
    tr("Account", who) + `</table>`;
  const att = files.length
    ? `<p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#2a1015;">${files.length} attachment${files.length > 1 ? "s" : ""}</p>` +
      `<ul style="margin:0 0 22px;padding-left:18px;font-size:13px;line-height:1.7;color:#7b6562;">` + files.map((a) => `<li>${esc(a.filename)} (${esc(kb(a.size))})</li>`).join("") + `</ul>`
    : "";
  const note = "Sent from the Barra's website by a verified account. Press Reply to answer the customer directly.";
  const text = RQ[type].subject + "\n\n" + rows.map(([k, v]) => RQ_LABEL[k] + ": " + v).join("\n") + "\nAccount: " + who +
    (files.length ? "\n\nAttachments:\n" + files.map((a) => "- " + a.filename + " (" + kb(a.size) + ")").join("\n") : "") + "\n\n" + note;
  return { text, html: shellHtml(site, RQ[type].subject, table + att, note) };
}

async function sendRequest(request, env) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const { site, ok } = sameSite(request, env);
  if (!ok) return json({ ok: false, error: "origin" }, 403);
  if (limitedBy(request.headers.get("cf-connecting-ip") || "x", "rq", 8)) return json({ ok: false, error: "slow" }, 429);

  /* huwag nang basahin ang katawan kung sobrang laki na agad */
  const len = Number(request.headers.get("content-length") || 0);
  if (!len) return json({ ok: false, error: "size" }, 411);
  if (len > RQ_MAX_TOTAL + 256 * 1024) return json({ ok: false, error: "size" }, 413);
  if (!/^multipart\/form-data/i.test(request.headers.get("content-type") || "")) return json({ ok: false, error: "format" }, 400);

  let form;
  try { form = await request.formData(); } catch { return json({ ok: false, error: "format" }, 400); }
  const idToken = String(form.get("idToken") || ""), type = String(form.get("type") || "");
  if (!idToken) return json({ ok: false, error: "token" }, 400);
  if (!Object.prototype.hasOwnProperty.call(RQ, type)) return json({ ok: false, error: "type" }, 400);

  try {
    const w = await whoIs(env, idToken);
    if (!w) return json({ ok: false, error: "token" }, 401);
    if (!GMAIL.test(w.email)) return json({ ok: false, error: "email" }, 400);
    if (!w.verified) return json({ ok: false, error: "verify" }, 403);
    if (limitedBy(w.uid, "rqu", 5)) return json({ ok: false, error: "slow" }, 429);

    let raw = null;
    const dataStr = String(form.get("data") || "");
    if (dataStr.length <= 20000) { try { raw = JSON.parse(dataStr); } catch { /* wala */ } }
    const f = cleanRequestFields(type, raw);
    if (!f) return json({ ok: false, error: "fields" }, 400);

    const picked = form.getAll("files").filter((x) => x && typeof x !== "string" && typeof x.arrayBuffer === "function" && x.size > 0);
    if (picked.length > RQ_MAX_FILES) return json({ ok: false, error: "files-count" }, 400);
    let total = 0;
    for (const x of picked) {
      if (x.size > RQ_MAX_FILE) return json({ ok: false, error: "file-size" }, 413);
      total += x.size;
    }
    if (total > RQ_MAX_TOTAL) return json({ ok: false, error: "total-size" }, 413);

    const files = [];
    for (let i = 0; i < picked.length; i++) {
      const bytes = new Uint8Array(await picked[i].arrayBuffer());
      const kind = sniffFile(bytes);
      if (!kind) return json({ ok: false, error: "file-type" }, 400);
      files.push({ filename: safeFileName(picked[i].name, kind.ext, i), mimeType: kind.mime, size: bytes.length, content: toB64(bytes) });
    }

    const mail = requestMail(type, f, w, files, site);
    const bus = (f.bus || "").replace(/\s+/g, " ").slice(0, 30);
    const subject = RQ[type].subject + (bus ? " · Bus " + bus : "") + (files.length ? ` · ${files.length} attachment${files.length > 1 ? "s" : ""}` : "");
    const replyTo = f.email && MAIL_OK.test(f.email) ? f.email : w.email;
    await smtp(env, env.REQUEST_TO || env.SMTP_USER, { subject, text: mail.text, html: mail.html, reply: { email: replyTo }, attachments: files.map(({ filename, mimeType, content }) => ({ filename, mimeType, content })) });
    return json({ ok: true, files: files.map((a) => a.filename) });
  } catch (e) {
    console.error("send-request", e && e.message);
    return json({ ok: false, error: "server" }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/send-reset") return sendReset(request, env);
    if (url.pathname === "/api/send-verify") return sendVerify(request, env);
    if (url.pathname === "/api/verify-code") return verifyCode(request, env);
    if (url.pathname === "/api/reset-confirm") return resetConfirm(request, env);
    if (url.pathname === "/api/check-email") return checkEmail(request, env);
    if (url.pathname === "/api/delete-start") return deleteStart(request, env);
    if (url.pathname === "/api/delete-confirm") return deleteConfirm(request, env);
    if (url.pathname === "/api/send-request") return sendRequest(request, env);
    return env.ASSETS.fetch(request);
  }
};