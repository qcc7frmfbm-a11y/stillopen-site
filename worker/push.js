// Still Open: push notifications of the web app (11.12.2026, Dan): deadline reminders for the bookmarks and new
// calls that fit the filters chosen on Alerts, on the phone or computer where they were turned on.
//
// What is where:
//   - app.js on every page (build_site.py, "Web app" block): asks the browser for a push subscription and sends it
//     here with the bookmark ids (localStorage "saved-calls") and the Alerts filters (the calendar link's query);
//     it sends the bookmarks again when they change;
//   - sw.js (the service worker): shows the notification, sets the badge on the app icon, opens the page on a tap;
//   - app-deadlines.json (build_site.py): id -> [deadline, title, kind] of the open calls, for the reminders;
//   - digest-index*.json: the open calls with word stems, for "new calls that fit" (the same matching as the emails);
//   - this module: /api/push/* and the scheduled sending (cron of wrangler.jsonc, every other 5-minute slot);
//   - subscriptions: table push_subs in the same D1 database as the email digest (binding DB).
// Keys: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (base64url: 65-byte public point, 32-byte private value), both
// added as Secrets of the Worker; VAPID_SUBJECT optional (default https://stillopen.org). Without them or the
// database every call answers "not_configured" and nothing is sent, so the module can be deployed before the keys.
//
// Stored only: the push address the browser gives (no name, no email), the bookmark ids, the filters, the time
// zone offset, which calls were already notified. Turning notifications off deletes the record; so does the push
// service answering 404/410 (the person removed the app or blocked notifications).
//
// Web Push: RFC 8030 (protocol), RFC 8291 (message encryption, aes128gcm), RFC 8292 (VAPID). Apple's service
// (web.push.apple.com) needs the same; iOS/iPadOS 16.4+ only for an app added to the Home Screen.

import { cleanPrefs, kindPrefs, kindSelect, kindsPrefsFromQuery, prefsFromQuery } from "./digest.js";

const SITE_ORIGINS = ["https://stillopen.org", "https://www.stillopen.org"];
const DAY_MS = 86400000;
const SEND_HOUR = 9;            // local time of the daily notifications
const RETRY_MS = 3600000;       // push service busy: again in an hour
const MAX_BM = 300;             // bookmark ids kept per device
const MAX_SEEN = 4000;          // call ids already reported as new
const TEST_GAP_MS = 60000;      // a test notification at most once a minute per device
const MAX_FAILS = 5;            // after 5 failed days in a row (not 404/410) the record is dropped
const ID = /^[0-9a-f]{12}$/;
// push services of the browsers; any other address is refused (the Worker posts only to these)
const PUSH_HOSTS = /^(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com|[a-z0-9-]+\.push\.apple\.com)$/i;
const KIND_WORD = { conferences: "conference", journals: "journal", schools: "school", funding: "funding" };
const INDEX_FILES = { conferences: "digest-index.json", journals: "digest-index-journals.json",
                      schools: "digest-index-schools.json", funding: "digest-index-funding.json",
                      jobs: "digest-index-jobs.json" };  // jobs: 12.12.2026

// ---------- small helpers ----------
const enc = new TextEncoder();
export function b64u(bytes) {
  let s = "";
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(s) {
  s = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const n = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
               "x-robots-tag": "noindex" },
  });
}
function originOk(request, env) {
  const origin = request.headers.get("origin") || "";
  return SITE_ORIGINS.concat(env && env.EXTRA_ORIGIN ? [env.EXTRA_ORIGIN] : []).includes(origin);
}
async function readJson(request) {
  try {
    const t = await request.text();
    if (t.length > 16000) return null;
    const v = JSON.parse(t);
    return v && typeof v === "object" ? v : null;
  } catch (e) { return null; }
}
const nowIso = deps => (deps && deps.now ? deps.now() : new Date()).toISOString();
export function pushReady(env) {
  return !!(env && env.DB && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}
function site(env) { return String((env && env.SITE_URL) || "https://stillopen.org").replace(/\/+$/, ""); }

// ---------- time: the person's day and 09:00 there ----------
export function cleanTz(v) {  // minutes east of UTC (-getTimezoneOffset()), -14 h .. +14 h
  const n = Math.round(Number(v));
  return Number.isFinite(n) && Math.abs(n) <= 840 ? n : 0;
}
export function localDay(iso, tz) { return new Date(Date.parse(iso) + tz * 60000).toISOString().slice(0, 10); }
export function nextSend(iso, tz) {  // the next SEND_HOUR:00 of the person's day after this moment
  const day = localDay(iso, tz);
  let t = Date.parse(day + "T00:00:00Z") + SEND_HOUR * 3600000 - tz * 60000;
  if (t <= Date.parse(iso)) t += DAY_MS;
  return new Date(t).toISOString();
}
export function daysTo(dl, today) { return Math.round((Date.parse(dl) - Date.parse(today)) / DAY_MS); }

// ---------- input ----------
export function cleanSub(s) {
  if (!s || typeof s !== "object" || typeof s.endpoint !== "string" || s.endpoint.length > 1000) return null;
  let u;
  try { u = new URL(s.endpoint); } catch (e) { return null; }
  if (u.protocol !== "https:" || u.port || u.username || !PUSH_HOSTS.test(u.hostname)) return null;
  const k = s.keys || {};
  let p256dh, auth;
  try { p256dh = unb64u(k.p256dh); auth = unb64u(k.auth); } catch (e) { return null; }
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length < 16 || auth.length > 32) return null;
  return { endpoint: u.href, p256dh: b64u(p256dh), auth: b64u(auth) };
}
export function cleanBm(v) {
  const out = [];
  if (!Array.isArray(v)) return out;
  for (const x of v) if (typeof x === "string" && ID.test(x) && !out.includes(x) && out.length < MAX_BM) out.push(x);
  return out;
}
// the Alerts choice comes as the query of the page's calendar link (the same as /api/digest/calendar.ics reads)
export function prefsFromQ(q) {
  if (typeof q !== "string" || q.length > 6000) return null;
  const sp = new URLSearchParams(q.replace(/^[^?]*\?/, ""));
  const p = kindsPrefsFromQuery(sp);
  if (p) return p;
  const one = prefsFromQuery(sp);  // an old link without ks: conference calls, or journals with k=journals
  return cleanPrefs(sp.get("k") === "journals" ? { kinds: ["journals"], disc: one.disc, kw: one.kw,
                                                   j: { kind: one.kind, more: one.more } } : one);
}

// ---------- VAPID (RFC 8292) and message encryption (RFC 8291) ----------
const keyCache = { at: "", key: null }, jwtCache = new Map();
async function vapidKey(env) {
  const id = env.VAPID_PRIVATE_KEY + "|" + env.VAPID_PUBLIC_KEY;
  if (keyCache.at === id && keyCache.key) return keyCache.key;
  const pub = unb64u(env.VAPID_PUBLIC_KEY);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY is not a 65-byte P-256 point");
  const key = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", d: String(env.VAPID_PRIVATE_KEY).trim(),
    x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true,
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  keyCache.at = id; keyCache.key = key;
  return key;
}
export async function vapidAuth(env, endpoint, nowMs) {
  const aud = new URL(endpoint).origin, now = Math.floor(nowMs / 1000);
  const hit = jwtCache.get(aud);
  if (hit && hit.exp - now > 3600 && hit.pub === env.VAPID_PUBLIC_KEY) return hit.header;
  const exp = now + 12 * 3600;
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud, exp,
    sub: (env.VAPID_SUBJECT || "https://stillopen.org").trim() })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidKey(env),
                                       enc.encode(head + "." + body));
  const header = `vapid t=${head}.${body}.${b64u(sig)}, k=${String(env.VAPID_PUBLIC_KEY).trim()}`;
  jwtCache.set(aud, { exp, header, pub: env.VAPID_PUBLIC_KEY });
  return header;
}
async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
// one record (the payload is under 3 KB); deps.salt / deps.serverKeys only in tests
export async function encryptPayload(p256dhB64, authB64, text, deps = {}) {
  const ua = unb64u(p256dhB64), auth = unb64u(authB64);
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const as = deps.serverKeys ||
    await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, secret, concat(enc.encode("WebPush: info\0"), ua, asPub), 32);
  const salt = deps.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plain = concat(enc.encode(text), new Uint8Array([2]));  // 2: the last (only) record
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
  const rs = 4096, head = new Uint8Array(21);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, rs);
  head[20] = asPub.length;
  return concat(head, asPub, ct);
}
// -> "ok" | "gone" (drop the record) | "retry" | "error"
export async function sendPush(env, row, payload, deps = {}) {
  const fetchImpl = deps.fetch || fetch;
  try {
    const cut = (t, n) => (String(t || "").length > n ? String(t).slice(0, n - 1) + "…" : String(t || ""));
    payload = { ...payload, title: cut(payload.title, 120), body: cut(payload.body, 400) };
    const body = await encryptPayload(row.p256dh, row.auth, JSON.stringify(payload), deps);
    const r = await fetchImpl(row.endpoint, {
      method: "POST",
      headers: { authorization: await vapidAuth(env, row.endpoint, Date.parse(nowIso(deps))),
                 "content-encoding": "aes128gcm", "content-type": "application/octet-stream",
                 ttl: String(payload.ttl || 86400), urgency: "normal" },
      body,
    });
    if (r.status >= 200 && r.status < 300) return "ok";
    if (r.status === 404 || r.status === 410) return "gone";
    if (r.status === 429 || r.status >= 500) return "retry";
    console.log("push: refused", r.status, new URL(row.endpoint).host, (await r.text()).slice(0, 200));
    return "error";
  } catch (e) {
    console.log("push: failed", String(e && e.message || e).slice(0, 200));
    return "retry";
  }
}

// ---------- database ----------
const schemaDone = new WeakSet();
async function schema(db) {
  if (schemaDone.has(db)) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS push_subs (
      endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, bm TEXT NOT NULL DEFAULT '[]',
      remind INTEGER NOT NULL DEFAULT 1, news INTEGER NOT NULL DEFAULT 0, prefs TEXT, q TEXT,
      tz INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL, next_send TEXT NOT NULL,
      seen TEXT, reminded TEXT NOT NULL DEFAULT '[]', fails INTEGER NOT NULL DEFAULT 0, last_test TEXT)`),
    db.prepare("CREATE INDEX IF NOT EXISTS push_due ON push_subs(next_send)"),
  ]);
  schemaDone.add(db);
}

// ---------- the site's data ----------
const dataCache = {};
async function siteJson(env, file, deps) {
  const now = Date.now(), hit = dataCache[file];
  if (hit && now - hit.at < 10 * 60000 && hit.env === env) return hit.data;
  try {
    const r = deps && deps.asset ? await deps.asset(file)
      : await env.ASSETS.fetch(new Request(`${site(env)}/${file}`));
    if (!r || !r.ok) return null;
    const data = await r.json();
    dataCache[file] = { at: now, data, env };
    return data;
  } catch (e) { return null; }
}

// ---------- what a device gets today ----------
// reminders: a bookmarked call 7 days before its deadline (any day 2-7 if that day was missed) and the day before
// (or on the last day); badge: bookmarks due within 7 days. -> { items: [[id, days, title]], badge, keys }
export function reminders(bm, reminded, deadlines, today) {
  const items = [], keys = [];
  let badge = 0;
  for (const id of bm) {
    const c = deadlines[id];
    if (!c || !c[0]) continue;
    const d = daysTo(c[0], today);
    if (d < 0) continue;
    if (d <= 7) badge++;
    const key = d <= 1 ? "1:" + id : d <= 7 ? "7:" + id : null;
    if (!key || reminded.includes(key)) continue;
    if (key[0] === "7" && reminded.includes("1:" + id)) continue;
    items.push([id, d, c[1] || "A bookmarked call"]);
    keys.push(key);
  }
  items.sort((a, b) => a[1] - b[1]);
  return { items, badge, keys };
}
const inDays = d => (d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);
export function reminderNote(items, badge) {
  if (!items.length) return null;
  const [id, d, title] = items[0];
  if (items.length === 1)
    return { title: `Deadline ${inDays(d)}`, body: title, url: `/call-${id}`, tag: "so-remind", badge };
  const near = items.filter(x => x[1] <= 1).length;
  return { title: near ? `${items.length} bookmarked deadlines soon, ${near} of them ${inDays(items.find(x => x[1] <= 1)[1])}`
                       : `${items.length} bookmarked deadlines in the next 7 days`,
           body: items.slice(0, 3).map(x => `${x[2]} (${inDays(x[1])})`).join(" · "),
           url: "/bookmarks", tag: "so-remind", badge };
}
export function newsNote(fresh, badge) {
  if (!fresh.length) return null;
  if (fresh.length === 1) {
    const [id, title, k] = fresh[0];
    if (k === "jobs")  // 12.12.2026: a position is a card on /jobs
      return { title: "A new position fits your filters", body: title, url: `/jobs#j-${id}`, tag: "so-news", badge };
    return { title: `A new ${KIND_WORD[k] || ""} call fits your filters`.replace("  ", " "), body: title,
             url: `/call-${id}`, tag: "so-news", badge };
  }
  // 12.12.2026: positions open /jobs; with calls too, the list of new calls (positions have no call page)
  const calls = fresh.filter(x => x[2] !== "jobs"), nj = fresh.length - calls.length;
  if (!calls.length)
    return { title: `${nj} new positions fit your filters`, body: fresh.slice(0, 3).map(x => x[1]).join(" · "),
             url: "/jobs", tag: "so-news", badge };
  return { title: nj ? `${fresh.length} new calls and positions fit your filters` : `${fresh.length} new calls fit your filters`,
           body: fresh.slice(0, 3).map(x => x[1]).join(" · "),
           url: "/bookmarks?new=1&calls=" + calls.slice(0, 60).map(x => x[0]).join(","), tag: "so-news", badge };
}
// new calls that fit: the open calls of the chosen kinds minus those seen; seen === null: the first run after the
// filters were set, which only records what is there now
export async function freshCalls(env, prefs, seen, today, deps) {
  const fresh = [], all = [];
  for (const k of prefs.kinds || ["conferences"]) {
    const index = await siteJson(env, INDEX_FILES[k], deps);
    if (!index || !Array.isArray(index.calls)) continue;
    for (const c of kindSelect(index, kindPrefs(prefs, k), today, k)) {
      all.push(c.id);
      if (seen && !seen.includes(c.id)) fresh.push([c.id, c.t || "", k]);
    }
  }
  return { fresh, all };
}

// ---------- scheduled ----------
export async function runPushCron(env, deps = {}) {
  if (!pushReady(env)) return { skipped: "not_configured" };
  const db = env.DB;
  await schema(db);
  const now = nowIso(deps), batch = Math.max(1, Math.min(20, Number(env.PUSH_BATCH) || 3));
  const due = await db.prepare("SELECT * FROM push_subs WHERE next_send <= ? ORDER BY next_send LIMIT ?")
    .bind(now, batch).all();
  const rows = (due && due.results) || [];
  if (!rows.length) return { due: 0 };
  const deadlines = (await siteJson(env, "app-deadlines.json", deps)) || {};
  const dl = deadlines.c || {};
  let sent = 0, gone = 0, retry = 0;
  for (const row of rows) {
    const today = localDay(now, row.tz || 0);
    let bm = [], reminded = [], seen = null, prefs = null;
    try { bm = cleanBm(JSON.parse(row.bm || "[]")); } catch (e) {}
    try { reminded = JSON.parse(row.reminded || "[]"); } catch (e) {}
    try { seen = row.seen == null ? null : JSON.parse(row.seen); } catch (e) { seen = null; }
    try { prefs = row.prefs ? cleanPrefs(JSON.parse(row.prefs)) : null; } catch (e) { prefs = null; }
    const r = row.remind ? reminders(bm, reminded, dl, today) : { items: [], badge: 0, keys: [] };
    if (!row.remind) r.badge = reminders(bm, [], dl, today).badge;
    const notes = [];
    const rn = reminderNote(r.items, r.badge);
    if (rn) notes.push(rn);
    let newSeen = seen;
    if (row.news && prefs) {
      const f = await freshCalls(env, prefs, seen, today, deps);
      const nn = newsNote(f.fresh, r.badge);
      if (nn) notes.push(nn);
      newSeen = (seen || []).concat(seen ? f.fresh.map(x => x[0]) : f.all).slice(-MAX_SEEN);
    }
    let status = "ok";
    for (const n of notes) {
      status = await sendPush(env, row, n, deps);
      if (status !== "ok") break;
      sent++;
    }
    if (status === "gone") {
      await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(row.endpoint).run();
      gone++;
      continue;
    }
    if (status !== "ok") {
      const fails = (row.fails || 0) + 1;
      if (status === "error" && fails >= MAX_FAILS) {
        await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(row.endpoint).run();
        gone++;
      } else {
        await db.prepare("UPDATE push_subs SET next_send = ?, fails = ? WHERE endpoint = ?")
          .bind(status === "retry" ? new Date(Date.parse(now) + RETRY_MS).toISOString() : nextSend(now, row.tz || 0),
                fails, row.endpoint).run();
        retry++;
      }
      continue;
    }
    // keep only the reminder keys of calls still bookmarked
    const keep = reminded.concat(r.keys).filter(k => bm.includes(k.slice(2)));
    await db.prepare("UPDATE push_subs SET next_send = ?, reminded = ?, seen = ?, fails = 0 WHERE endpoint = ?")
      .bind(nextSend(now, row.tz || 0), JSON.stringify(keep),
            newSeen == null ? null : JSON.stringify(newSeen), row.endpoint).run();
  }
  return { due: rows.length, sent, gone, retry };
}

// ---------- /api/push/* ----------
export async function handlePush(request, env, deps = {}) {
  const path = new URL(request.url).pathname;
  if (path === "/api/push/key") {
    if (request.method !== "GET") return json({ ok: false, error: "method" }, 405);
    return pushReady(env) ? json({ ok: true, key: String(env.VAPID_PUBLIC_KEY).trim() })
                          : json({ ok: false, error: "not_configured" }, 503);
  }
  if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
  if (!originOk(request, env)) return json({ ok: false, error: "origin" }, 403);
  if (!pushReady(env)) return json({ ok: false, error: "not_configured" }, 503);
  const body = await readJson(request);
  if (!body) return json({ ok: false, error: "bad_request" }, 400);
  const db = env.DB;
  await schema(db);
  const now = nowIso(deps);
  if (path === "/api/push/save") {
    const sub = cleanSub(body.sub);
    if (!sub) return json({ ok: false, error: "bad_subscription" }, 400);
    const old = await db.prepare("SELECT q, news, remind, next_send FROM push_subs WHERE endpoint = ?")
      .bind(sub.endpoint).first();
    const bm = cleanBm(body.bm), tz = cleanTz(body.tz);
    // a field left out keeps its saved value (the bookmarks sync sends only bm)
    const remind = "remind" in body ? (body.remind ? 1 : 0) : old ? old.remind : 1;
    let news = "news" in body ? (body.news ? 1 : 0) : old ? old.news : 0;
    let q = "q" in body ? (typeof body.q === "string" ? body.q.slice(0, 6000) : null) : old ? old.q : null;
    const prefs = q != null ? prefsFromQ(q) : null;
    if (news && !prefs) news = 0;
    // new filters (or news turned on): the next run records what fits now and tells only what comes later
    const reseed = !old || ("q" in body && body.q !== old.q) || (news && !old.news);
    const next = !old || reseed ? now : old.next_send;
    await db.prepare(`INSERT INTO push_subs (endpoint, p256dh, auth, bm, remind, news, prefs, q, tz, created, updated,
        next_send, seen, reminded) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, NULL, '[]')
      ON CONFLICT(endpoint) DO UPDATE SET p256dh = ?2, auth = ?3, bm = ?4, remind = ?5, news = ?6,
        prefs = ?7, q = ?8, tz = ?9, updated = ?10, next_send = ?11,
        seen = CASE WHEN ?12 THEN NULL ELSE seen END, fails = 0`)
      .bind(sub.endpoint, sub.p256dh, sub.auth, JSON.stringify(bm), remind, news,
            prefs ? JSON.stringify(prefs) : null, q, tz, now, next, reseed ? 1 : 0).run();
    return json({ ok: true, news: !!news, kinds: prefs ? prefs.kinds : [] });
  }
  if (path === "/api/push/remove") {
    const sub = cleanSub(body.sub);
    if (!sub) return json({ ok: false, error: "bad_subscription" }, 400);
    await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(sub.endpoint).run();
    return json({ ok: true });
  }
  if (path === "/api/push/test") {
    const sub = cleanSub(body.sub);
    if (!sub) return json({ ok: false, error: "bad_subscription" }, 400);
    const row = await db.prepare("SELECT * FROM push_subs WHERE endpoint = ?").bind(sub.endpoint).first();
    if (!row) return json({ ok: false, error: "not_found" }, 404);
    if (row.last_test && Date.parse(now) - Date.parse(row.last_test) < TEST_GAP_MS)
      return json({ ok: false, error: "too_soon" }, 429);
    await db.prepare("UPDATE push_subs SET last_test = ? WHERE endpoint = ?").bind(now, sub.endpoint).run();
    let badge = 0;
    try {
      const d = (await siteJson(env, "app-deadlines.json", deps)) || {};
      badge = reminders(cleanBm(JSON.parse(row.bm || "[]")), [], d.c || {}, localDay(now, row.tz || 0)).badge;
    } catch (e) {}
    const st = await sendPush(env, row, { title: "Still Open notifications are on",
      body: row.news ? "You will hear about deadlines of your bookmarks and new calls that fit your filters."
                     : "You will hear about the deadlines of your bookmarks: 7 days and 1 day before.",
      url: "/bookmarks", tag: "so-test", badge, ttl: 600 }, deps);
    if (st === "gone") await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(sub.endpoint).run();
    return json({ ok: st === "ok", error: st === "ok" ? undefined : st }, st === "ok" ? 200 : 502);
  }
  return json({ ok: false, error: "not_found" }, 404);
}
