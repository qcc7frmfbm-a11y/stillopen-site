// Still Open: the "Email digest" mailing: every week, two weeks or month (the subscriber's choice),
// an email with open calls matching the subscriber's choice (topics, keywords, format, type, region).
//
// What is where:
//   - the alerts.html page (build_site.py): the choice, live count, captcha, changes and unsubscribing;
//     also the deadline calendar with the same filters (/api/digest/calendar.ics: the choice is in the URL,
//     nothing is stored; it works without the database and Resend too);
//   - digest-index.json (build_site.py): open calls with precomputed word stems (field w);
//   - digest-index-journals.json (build_site.py, 07.12.2026): the same for the journal and book calls, read by
//     the calendar with ?k=journals (alerts-journals.html);
//   - digest-index-schools.json (build_site.py, 09.12.2026): the same for the schools;
//   - since 09.12.2026 (Dan) one subscription takes several kinds (prefs.kinds: conferences, journals, schools;
//     funding later): topics and keywords are shared, every kind has its filters (conferences at the top level as
//     before, journals in prefs.j, schools in prefs.s), and the email has a section for each kind. A choice saved
//     before has no kinds: it is the conference calls, as it always was;
//   - this module: /api/digest/* and scheduled digests (cron, wrangler.jsonc);
//   - subscriptions: in the Cloudflare D1 database (binding DB), tables are created automatically;
//   - emails: through Resend (secret RESEND_API_KEY).
// Without the database or the key everything answers "not_configured" and sends nothing, so the module
// can be deployed in advance.
//
// Stored only: the address, the choice (keywords, not an abstract: the page parses the abstract in the
// person's browser), dates, and which calls have already been emailed. Unsubscribing deletes the whole record.
//
// Double opt-in: an email with a link to a confirmation page; the page itself sends the POST.
// This way, programs that open links in emails in advance do not confirm a subscription (the same for
// unsubscribing by the link in the email text). Mail programs unsubscribe through the
// List-Unsubscribe-Post header in one click (RFC 8058).
//
// The free Cloudflare limit is 10 ms of CPU per invocation: matching for one subscriber against the
// precomputed index takes 1.5-2 ms (measured 02.12 on 154 calls), so one invocation handles one
// subscriber (DIGEST_BATCH), invoked every 5 minutes. The free Resend limit is 100 emails a day:
// DIGEST_DAILY_LIMIT (90, including confirmation emails).

const SITE_ORIGINS = ["https://stillopen.org", "https://www.stillopen.org"];
const DAY_MS = 86400000;
const CONFIRM_TTL_DAYS = 7;          // an unconfirmed subscription and its confirmation link live for a week
const RESEND_GAP_MS = 5 * 60000;     // a confirmation email to the same address at most once every 5 minutes
const FIRST_DELAY_MS = 10 * 60000;   // the first digest is sent 10 minutes after confirmation
const RETRY_MS = 3600000;            // not sent: retry in an hour
const MAX_SENT_IDS = 800;
const FMT = ["In person", "Hybrid", "Online"];
const KINDS = ["Conference", "Workshop", "Symposium"];
const MORE = { travel: "Travel support offered", free: "No registration fee",
               junior: "Only for students / early-career" };
// journal and book calls (07.12.2026): the type of call and access, as the filters of /journals
const JKINDS = ["Special issue", "Topical collection", "Regular issue", "Edited volume", "New journal"];
const JMORE = { oa: "Open access", nofee: "No publication fee" };
const INDEX_FILES = { conferences: "digest-index.json", journals: "digest-index-journals.json",
                      schools: "digest-index-schools.json", funding: "digest-index-funding.json",
                      jobs: "digest-index-jobs.json" };  // jobs: 12.12.2026 (jobs.py writes it)
// the kinds an email can have (09.12.2026), in the order of its sections; funding comes with its page
const KIND_KEYS = ["conferences", "journals", "schools", "funding", "jobs"];  // funding: 10.12.2026, jobs: 12.12.2026
const KIND_NAME = { conferences: "Conference calls", journals: "Journal and book calls", schools: "Schools",
                    funding: "Funding", jobs: "Jobs" };
const SMORE = { travel: "Scholarships or travel support", free: "No fee", junior: "Only for students / early-career" };
// funding calls (10.12.2026): the filters of /funding (build_site.py FUNDING_STAGES, FUNDING_KINDS_PL)
const FSTAGE = { undergraduate: "Undergraduates", masters: "Master’s students", phd_student: "PhD students",
                 early_postdoc: "Early postdocs", early_career: "Early-career researchers",
                 mid_career: "Mid-career researchers", senior: "Senior researchers" };
const FKIND = { research_grant: "Research grants", fellowship: "Fellowships", scholarship: "Scholarships",
                travel_grant: "Travel grants", residency: "Residencies" };
// jobs (12.12.2026): the filters of /jobs (jobs.py): kind of position, region or country, contract
const JBLV = { p: "PhD positions", d: "Postdocs", f: "Lecturers and professors",
               s: "Researchers, curators and archivists" };
const JBCT = { permanent: "Permanent or tenure track", fixed: "Fixed term" };
const JOB_FOOT = "Positions on Still Open are collected automatically from job boards and from the news of "
  + "universities and societies. Always check the details in the employer’s ad.";
// how often (06.12): prefs.every; subscriptions made before have none and get an email every two weeks
const EVERY = { week: 7, "2weeks": 14, month: 30 };  // no "day": the Resend limit (06.12)
const EVERY_TEXT = { week: "every week", "2weeks": "every two weeks", month: "every month" };
const own = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
const everyOf = p => (p && own(EVERY, p.every) ? p.every : "2weeks");
const everyMs = p => EVERY[everyOf(p)] * DAY_MS;

function config(env) {
  const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
  return {
    site: String((env && env.SITE_URL) || "https://stillopen.org").replace(/\/+$/, ""),
    from: (env && env.DIGEST_FROM) || "Still Open <digest@stillopen.org>",
    replyTo: (env && env.DIGEST_REPLY_TO) || "contact@stillopen.org",
    days: num(env && env.DIGEST_DAYS, 14),
    batch: num(env && env.DIGEST_BATCH, 1),
    dailyLimit: num(env && env.DIGEST_DAILY_LIMIT, 90),
    maxNew: 25, maxSoon: 15,
  };
}
export function digestReady(env) { return !!(env && env.DB && env.RESEND_API_KEY); }

// <digest-match> the same code here and in build_site.py (DIGEST_MATCH_JS): the subscription page
// shows exactly what will later arrive by email. The dictionary of call word stems (vocab, post in the index)
// is precomputed by build_site.py (dg_terms) in the same way. No backslashes: the block is inserted into
// a Python template string.
var DG_STOP = new Set(("a an and are as at be by for from in into is it of on or the to with without " +
  "about between within across their its our your this that these those new").split(" "));
var DG_SUFFIX = ["isations", "isation", "ations", "ation", "ising", "ised", "ises", "ings", "ing", "ness",
  "ments", "ment", "ists", "ist", "ism", "ies", "ied", "ers", "ed", "es", "s"];
var DG_KIND_NONE = "Not stated";
function dgFold(s) {
  var t = String(s || "").normalize("NFD").toLowerCase(), out = "";
  for (var i = 0; i < t.length; i++) {
    var c = t.charCodeAt(i);
    if (c >= 768 && c <= 879) continue;  // diacritics (U+0300 to U+036F)
    out += (c >= 97 && c <= 122) || (c >= 48 && c <= 57) ? t[i] : " ";
  }
  return out.split(" ").filter(Boolean).join(" ");
}
function dgStem(w) {
  w = w.split("z").join("s");  // -ize / -ise
  for (var i = 0; i < DG_SUFFIX.length; i++) {
    var x = DG_SUFFIX[i];
    if (w.length - x.length >= 4 && w.slice(w.length - x.length) === x) return w.slice(0, w.length - x.length);
  }
  return w;
}
function dgTerms(text) {
  return dgFold(text).split(" ").filter(function (w) { return w && !DG_STOP.has(w); }).map(dgStem);
}
// dictionary of stems (index.vocab, alphabetical) and for each stem the call numbers (index.post):
// the key is found by bisection, calls are not iterated (the Worker's 10 ms limit)
function dgFind(A, k) {  // first index where A[i] >= k
  var lo = 0, hi = A.length;
  while (lo < hi) { var mid = (lo + hi) >> 1; if (A[mid] < k) lo = mid + 1; else hi = mid; }
  return lo;
}
// numbers of calls with the word w: the same stem, or one stem is the start of the other (at least 4 letters and
// at least half of the other: "migr" and "migrant" yes, "demo" and "democracy" no)
function dgWordCalls(index, w) {
  var V = index.vocab || [], P = index.post || [], hit = new Set(), j, add = function (n) { hit.add(n); };
  for (j = dgFind(V, w); j < V.length && V[j].slice(0, w.length) === w; j++)
    if (V[j].length === w.length || (w.length >= 4 && w.length * 2 >= V[j].length)) P[j].forEach(add);
  for (var L = Math.max(4, Math.ceil(w.length / 2)); L < w.length; L++) {
    var p = w.slice(0, L);
    j = dgFind(V, p);
    if (j < V.length && V[j] === p) P[j].forEach(add);
  }
  return hit;
}
// numbers of calls that contain all words of at least one keyword
function dgKwCalls(index, kw) {
  var out = new Set();
  kw.forEach(function (k) {
    var acc = null;
    for (var x = 0; x < k.length && (acc === null || acc.size); x++) {
      var hit = dgWordCalls(index, k[x]);
      acc = acc === null ? hit : new Set(Array.from(acc).filter(function (n) { return hit.has(n); }));
    }
    if (acc) acc.forEach(function (n) { out.add(n); });
  });
  return out;
}
// subscriber's choice -> what the check needs (once per subscriber)
function dgCompile(p, index) {
  p = p || {};
  var area = {};  // OECD area -> its fields
  (index.groups || []).forEach(function (g) { if (g.name) area[g.name] = g.fields || []; });
  var kw = (p.kw || []).map(dgTerms).filter(function (k) { return k.length; });
  // a whole area is ticked (by its name): all its fields match
  var disc = new Set();
  (p.disc || []).forEach(function (d) { disc.add(d); (area[d] || []).forEach(function (f) { disc.add(f); }); });
  return { fmt: p.fmt || [], kind: p.kind || [], region: p.region || [], more: p.more || [],
           disc: disc, area: area, kw: kw.length ? dgKwCalls(index, kw) : null };
}
// is submission open (like status() on the site pages)
function dgOpen(c, today) {
  var end = c.ee || c.es;
  if (end && end < today) return false;
  if (c.dl) return c.dl >= today;
  return !(c.es && c.es < today);
}
// call (number i in index.calls) matches: in each group any of the ticked items (an empty
// group does not restrict), "More": all ticked items; keywords: at least one, with all its words
function dgPass(c, q, i) {
  if (q.fmt.length && c.f && q.fmt.indexOf(c.f) < 0) return false;  // no format: passes, as on the site
  if (q.kind.length && q.kind.indexOf(c.k || DG_KIND_NONE) < 0) return false;
  if (q.region.length && q.region.indexOf(c.r) < 0) return false;
  for (var x = 0; x < q.more.length; x++) if ((c.m || []).indexOf(q.more[x]) < 0) return false;
  if (q.disc.size) {
    var ok = (c.d || []).some(function (d) {
      if (q.disc.has(d)) return true;
      // the call has a whole area: matches if at least one of its fields is ticked
      return (q.area[d] || []).some(function (f) { return q.disc.has(f); });
    });
    if (!ok) return false;
  }
  if (q.kw && !q.kw.has(i)) return false;
  return true;
}
function dgSelect(index, prefs, today) {
  var q = dgCompile(prefs, index);
  return (index.calls || []).filter(function (c, i) { return dgOpen(c, today) && dgPass(c, q, i); });
}
// </digest-match>

export { dgFold, dgStem, dgTerms, dgFind, dgWordCalls, dgKwCalls, dgCompile, dgOpen, dgPass, dgSelect };

// funding calls (10.12.2026, Dan): a call that does not say is never left out by a filter, the topics included;
// the same rules as fundOk and kPass in alerts.html (build_site.py fa_block) and the filters of /funding
export function fundOk(c, f) {
  f = f || {};
  const none = a => !a || !a.length, meet = (want, have) => have.some(x => want.indexOf(x) >= 0);
  const cs = c.cs || [], h = c.h || [], n = c.n || [], nat = (f.nat || [])[0];
  if (!none(f.stage) && cs.length && cs.indexOf("any") < 0 && !meet(f.stage, cs)) return false;
  if (!none(f.kind) && c.k && f.kind.indexOf(c.k) < 0) return false;
  if (!none(f.host) && h.length && !meet(f.host, h)) return false;
  if (nat && n.length && n[0] !== "all" && n.indexOf(nat) < 0) return false;
  return true;
}
// jobs (12.12.2026): the filters of /jobs; what the ad does not say is left out once a choice is made (as on
// /jobs). A region and a country are one choice: a position in any of them fits. The same code is in alerts.html
// (jobs.py ALERTS_JOBS_JS)
export function jobOk(c, f) {
  f = f || {};
  const has = a => !!(a && a.length);
  if (has(f.lv) && !(c.lv || []).some(x => f.lv.indexOf(x) >= 0)) return false;
  if ((has(f.reg) || has(f.cty)) && !((has(f.reg) && f.reg.indexOf(c.r) >= 0) ||
                                      (has(f.cty) && f.cty.indexOf(c.c) >= 0))) return false;
  if (has(f.ct) && f.ct.indexOf(c.ct) < 0) return false;
  return true;
}
// follow (11.12.2026, Dan): only the calls of some organisers (org) or of some conferences by name (fol). A name is
// compared without years, edition numbers, ordinals and "annual", so next year's edition comes too: every word of
// a line must be in the call's title. An organiser line is a part of the organiser's name, whole words (journals:
// the journal and publisher, funding: the funder). Lines of both lists together: a call that fits any of them. The
// other filters still apply. The same code is in alerts.html (build_site.py FOLLOW_JS).
const FOL_SKIP = /^(19|20)[0-9][0-9]$|^[0-9]+$|^[0-9]+(st|nd|rd|th|e|er|re|eme|ere|o|a)$|^(annual|biennial|biannual|edition|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)$/;
const FOL_ROMAN = /^(?=[ivxlcdm]{2,7}$)m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;
export function nameWords(s) { return dgFold(s).split(" ").filter(w => w && !FOL_SKIP.test(w) && !FOL_ROMAN.test(w)); }
// 11.12.2026 (Dan 21:25): nobody types the full name: "ECPR" finds "European Consortium for Political Research"
// and back. An acronym = the first letters of the words of one part of the name (parts: between commas, brackets,
// "·", "/"), without of / for / and / the and their French, German, Italian and Spanish kin; 3 letters or more
const FOL_STOP = new Set("of for and the in on at to de des du la le les et fur und der die das di del della dei y e a an".split(" "));
export function acronym(s) {
  const w = dgFold(s).split(" ").filter(x => x && !FOL_STOP.has(x));
  const a = w.length >= 2 ? w.map(x => x[0]).join("") : "";
  return a.length >= 3 ? a : "";
}
export function orgAcronyms(o) {
  return new Set(String(o || "").split(/[,;()\[\]\/|\u00b7]| [-\u2013] /).map(acronym).filter(Boolean));
}
export function followCompile(p) {
  const org = ((p && p.org) || []).map(s => ({ f: dgFold(s), a: acronym(s) })).filter(x => x.f.length >= 2);
  const fol = ((p && p.fol) || []).map(nameWords).filter(w => w.length);
  return org.length || fol.length ? { org, fol } : null;
}
const folMemo = new WeakMap();  // call -> folded organiser and title words, while the index stays cached
export function followOk(c, fq, k) {
  if (!fq) return true;
  if (fq.org.length) {
    let m = folMemo.get(c);
    if (!m) folMemo.set(c, m = {});
    if (!m.o) {
      const raw = c.o != null ? c.o : k === "journals" || k === "funding" ? c.ww : "";
      m.o = " " + dgFold(raw) + " ";
      m.a = orgAcronyms(raw);
    }
    const o = m.o, A = m.a;
    // the words of the line in the name, the line is the acronym of the name, or the name has the line's acronym
    if (fq.org.some(x => o.indexOf(" " + x.f + " ") >= 0 || A.has(x.f) || (x.a && o.indexOf(" " + x.a + " ") >= 0)))
      return true;
  }
  if (fq.fol.length) {
    let m = folMemo.get(c);
    if (!m) folMemo.set(c, m = {});
    const t = m.t || (m.t = new Set(nameWords(c.t)));
    if (fq.fol.some(ws => ws.every(w => t.has(w)))) return true;
  }
  return false;
}
// the open calls of one kind that fit the choice of that kind (kindPrefs)
export function kindSelect(index, prefs, today, k) {
  const fq = followCompile(prefs);  // organisers and conferences (11.12.2026)
  if (k === "jobs") return dgSelect(index, prefs, today).filter(c => jobOk(c, prefs.jb) && followOk(c, fq, k));
  if (k !== "funding") return dgSelect(index, prefs, today).filter(c => followOk(c, fq, k));
  const q = dgCompile(prefs, index), q0 = { ...q, disc: new Set() };
  return (index.calls || []).filter((c, i) => dgOpen(c, today) && dgPass(c, (c.d || []).length ? q : q0, i) &&
                                             fundOk(c, prefs.f) && followOk(c, fq, k));
}

// ---------- responses ----------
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
    if (t.length > 12000) return null;
    const v = JSON.parse(t);
    return v && typeof v === "object" ? v : null;
  } catch (e) { return null; }
}
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
function newToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);  // no localeCompare: see buildDigest
const nowIso = deps => (deps && deps.now ? deps.now() : new Date()).toISOString();
const plusMs = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();
const dayOf = iso => iso.slice(0, 10);

// ---------- input validation ----------
export function cleanEmail(s) {
  s = String(s || "").trim().toLowerCase();
  if (s.length > 254 || !/^[^\s@<>,;:"()[\]]+@[^\s@<>,;:"()[\]]+\.[a-z0-9-]{2,}$/.test(s)) return null;
  return s;
}
function strList(v, max, maxLen) {
  const out = [];
  if (!Array.isArray(v)) return out;
  for (const x of v) {
    if (typeof x !== "string") continue;
    const s = x.replace(/\s+/g, " ").trim().slice(0, maxLen);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
export function cleanPrefs(p) {
  p = p && typeof p === "object" ? p : {};
  const kinds = strList(p.kinds, 5, 20).filter(k => KIND_KEYS.includes(k));
  const j = p.j && typeof p.j === "object" ? p.j : {}, sc = p.s && typeof p.s === "object" ? p.s : {};
  const fd = p.f && typeof p.f === "object" ? p.f : {};  // funding (10.12.2026)
  const jb = p.jb && typeof p.jb === "object" ? p.jb : {};  // jobs (12.12.2026)
  return {
    disc: strList(p.disc, 80, 80),
    fmt: strList(p.fmt, 3, 20).filter(x => FMT.includes(x)),
    kind: strList(p.kind, 3, 20).filter(x => KINDS.includes(x)),
    region: strList(p.region, 10, 40),
    more: strList(p.more, 3, 10).filter(x => own(MORE, x)),
    kw: strList(p.kw, 20, 60),
    every: everyOf(p),
    // 11.12.2026: only these organisers (part of the name) or these conferences (by name, any edition)
    org: strList(p.org, 10, 120), fol: strList(p.fol, 30, 160),
    // 09.12.2026: the kinds to send (none given: the conference calls, as every choice saved before) and the
    // filters of the journal calls (j) and of the schools (s); the conference filters stay at the top level
    kinds: kinds.length ? KIND_KEYS.filter(k => kinds.includes(k)) : ["conferences"],
    j: { kind: strList(j.kind, 5, 30).filter(x => JKINDS.includes(x)),
         more: strList(j.more, 2, 10).filter(x => own(JMORE, x)) },
    s: { fmt: strList(sc.fmt, 3, 20).filter(x => FMT.includes(x)),
         region: strList(sc.region, 10, 40),
         more: strList(sc.more, 3, 10).filter(x => own(SMORE, x)) },
    f: { stage: strList(fd.stage, 8, 20).filter(x => own(FSTAGE, x)),
         kind: strList(fd.kind, 5, 20).filter(x => own(FKIND, x)),
         host: strList(fd.host, 30, 60), nat: strList(fd.nat, 1, 60) },
    jb: { lv: strList(jb.lv, 4, 2).filter(x => own(JBLV, x)), reg: strList(jb.reg, 10, 40),
          cty: strList(jb.cty, 80, 60), ct: strList(jb.ct, 2, 12).filter(x => own(JBCT, x)) },
  };
}
// the choice for one kind, in the shape the matching code takes (dgSelect): shared topics and keywords and the
// filters of that kind
export function kindPrefs(p, k) {
  const base = { disc: p.disc, kw: p.kw, every: p.every, org: p.org || [], fol: p.fol || [] };
  if (k === "journals") return { ...base, fmt: [], kind: p.j.kind, region: [], more: p.j.more };
  if (k === "schools") return { ...base, fmt: p.s.fmt, kind: [], region: p.s.region, more: p.s.more };
  if (k === "jobs") return { ...base, fmt: [], kind: [], region: [], more: [],
                             jb: p.jb || { lv: [], reg: [], cty: [], ct: [] } };  // 12.12.2026
  if (k === "funding") return { ...base, fmt: [], kind: [], region: [], more: [],
                                f: p.f || { stage: [], kind: [], host: [], nat: [] } };
  return { ...base, fmt: p.fmt, kind: p.kind, region: p.region, more: p.more };
}
// the choice for journal calls: no format or region; the type and access of journal calls
export function cleanJPrefs(p) {
  p = p && typeof p === "object" ? p : {};
  return {
    disc: strList(p.disc, 80, 80),
    fmt: [],
    kind: strList(p.kind, 5, 30).filter(x => JKINDS.includes(x)),
    region: [],
    more: strList(p.more, 2, 10).filter(x => own(JMORE, x)),
    kw: strList(p.kw, 20, 60),
    every: everyOf(p),
    org: strList(p.org, 10, 120), fol: strList(p.fol, 30, 160),  // 11.12.2026
  };
}
function maskEmail(e) {
  const [u, d] = String(e).split("@");
  return (u.length <= 2 ? u[0] + "*" : u[0] + "*".repeat(Math.min(u.length - 2, 6)) + u[u.length - 1]) + "@" + d;
}

async function verifyTurnstile(secret, token, ip, fetchImpl) {
  try {
    const form = new URLSearchParams({ secret, response: String(token || "") });
    if (ip) form.set("remoteip", ip);
    const r = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify",
                              { method: "POST", body: form });
    const d = await r.json();
    return !!(d && d.success);
  } catch (e) { return false; }
}

// ---------- database ----------
const schemaDone = new WeakSet();
async function schema(db) {
  if (schemaDone.has(db)) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS digest_subs (
      token TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, prefs TEXT NOT NULL, pending_prefs TEXT,
      status TEXT NOT NULL, confirm TEXT, confirm_sent TEXT, created TEXT NOT NULL, confirmed TEXT,
      last_sent TEXT, next_send TEXT, sent_ids TEXT)`),
    db.prepare("CREATE INDEX IF NOT EXISTS digest_due ON digest_subs(status, next_send)"),
    db.prepare("CREATE INDEX IF NOT EXISTS digest_confirm ON digest_subs(confirm)"),
    db.prepare("CREATE TABLE IF NOT EXISTS digest_sendlog (day TEXT PRIMARY KEY, n INTEGER NOT NULL)"),
  ]);
  schemaDone.add(db);
}
async function canSend(db, now, cfg) {
  const r = await db.prepare("SELECT n FROM digest_sendlog WHERE day = ?").bind(dayOf(now)).first();
  return !r || r.n < cfg.dailyLimit;
}
async function countSent(db, now) {
  await db.prepare("INSERT INTO digest_sendlog (day, n) VALUES (?, 1) " +
                   "ON CONFLICT(day) DO UPDATE SET n = n + 1").bind(dayOf(now)).run();
}

// ---------- emails ----------
async function sendMail(env, cfg, msg, deps) {
  const f = (deps && deps.fetchImpl) || fetch;
  try {
    const r = await f("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: cfg.from, to: [msg.to], reply_to: cfg.replyTo, subject: msg.subject,
                             html: msg.html, text: msg.text, headers: msg.headers || {} }),
    });
    return r.ok;
  } catch (e) { return false; }
}
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return y && m && d ? `${d} ${MON[m - 1]} ${y}` : String(iso || "");
}
function prefsLines(p) {
  const out = [];
  const kinds = p.kinds || ["conferences"], only = kinds.length === 1 && kinds[0] === "conferences";
  if (!only) out.push(["Send", kinds.map(k => KIND_NAME[k]).join(", ")]);
  if (p.disc.length) out.push(["Topics", p.disc.map(x => x.split(" (")[0]).join(", ")]);
  if (p.kw.length) out.push(["Keywords", p.kw.join(", ")]);
  if ((p.org || []).length) out.push(["Only from", p.org.join(", ")]);  // 11.12.2026
  if ((p.fol || []).length) out.push(["Only these", p.fol.join("; ")]);
  // the filters of each kind; with the conference calls alone, as before 09.12 (no name of the kind)
  const pre = k => (only ? "" : { conferences: "Conferences: ", journals: "Journals: ", schools: "Schools: ",
                                  funding: "Funding: ", jobs: "Jobs: " }[k]);
  if (kinds.includes("conferences")) {
    if (p.fmt.length) out.push([pre("conferences") + "Format", p.fmt.join(", ")]);
    if (p.kind.length) out.push([pre("conferences") + "Type", p.kind.join(", ")]);
    if (p.region.length) out.push([pre("conferences") + "Region", p.region.join(", ")]);
    if (p.more.length) out.push([pre("conferences") + "Also", p.more.map(k => MORE[k]).join(", ")]);
  }
  if (kinds.includes("journals") && p.j) {
    if (p.j.kind.length) out.push([pre("journals") + "Type", p.j.kind.join(", ")]);
    if (p.j.more.length) out.push([pre("journals") + "Access", p.j.more.map(k => JMORE[k]).join(", ")]);
  }
  if (kinds.includes("schools") && p.s) {
    if (p.s.fmt.length) out.push([pre("schools") + "Format", p.s.fmt.join(", ")]);
    if (p.s.region.length) out.push([pre("schools") + "Region", p.s.region.join(", ")]);
    if (p.s.more.length) out.push([pre("schools") + "Also", p.s.more.map(k => SMORE[k]).join(", ")]);
  }
  if (kinds.includes("funding") && p.f) {
    if (p.f.nat.length) out.push([pre("funding") + "Citizenship", p.f.nat.join(", ")]);
    if (p.f.stage.length) out.push([pre("funding") + "Career stage", p.f.stage.map(k => FSTAGE[k]).join(", ")]);
    if (p.f.kind.length) out.push([pre("funding") + "Kind of money", p.f.kind.map(k => FKIND[k]).join(", ")]);
    if (p.f.host.length) out.push([pre("funding") + "Host country", p.f.host.join(", ")]);
  }
  if (kinds.includes("jobs") && p.jb) {  // 12.12.2026
    if (p.jb.lv.length) out.push([pre("jobs") + "Kind of position", p.jb.lv.map(k => JBLV[k]).join(", ")]);
    if (p.jb.reg.length || p.jb.cty.length) out.push([pre("jobs") + "Where", p.jb.reg.concat(p.jb.cty).join(", ")]);
    if (p.jb.ct.length) out.push([pre("jobs") + "Contract", p.jb.ct.map(k => JBCT[k]).join(", ")]);
  }
  if (out.length === (only ? 0 : 1)) out.push(["Choices", only ? "All open calls" : "All open calls of these kinds"]);
  const often = EVERY_TEXT[everyOf(p)];
  out.push(["How often", often[0].toUpperCase() + often.slice(1)]);
  return out;
}
// Email layout (05.12): the logo and the name above a white card, a quiet line under it. Tables, not divs:
// Outlook for Windows lays out only tables. The logo is a PNG from the site (mail programs do not show
// SVG); the name next to it is text, so with images turned off the email still says who it is from.
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const WRAP = (cfg, body) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light"></head>
<body style="margin:0;padding:0;background:#f5f5f7">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f5f5f7"><tr><td align="center" style="padding:28px 12px 32px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px">
<tr><td style="padding:0 4px 16px"><a href="${esc(cfg.site)}" style="text-decoration:none;color:#1d1d1f"><img src="${esc(cfg.site)}/email-logo.png" width="32" height="32" alt="" style="display:inline-block;vertical-align:middle;border:0;outline:none"><span style="display:inline-block;vertical-align:middle;margin-left:10px;font:700 21px/32px ${FONT};letter-spacing:-0.01em;color:#1d1d1f">Still Open</span></a></td></tr>
<tr><td style="background:#ffffff;border-radius:18px;padding:26px 24px 22px;font:15px/1.55 ${FONT};color:#1d1d1f">${body}</td></tr>
<tr><td style="padding:14px 4px 0;font:12px/1.5 ${FONT};color:#6e6e73">Open calls for papers across disciplines, collected daily. <a href="${esc(cfg.site)}" style="color:#6e6e73">stillopen.org</a></td></tr>
</table></td></tr></table></body></html>`;
const H1 = t => `<h1 style="margin:0 0 12px;font:700 22px/1.25 ${FONT};letter-spacing:-0.01em;color:#1d1d1f">${esc(t)}</h1>`;
const BTN = (href, label) => `<p style="margin:22px 0 18px"><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#0066cc;color:#ffffff;text-decoration:none;font-weight:600">${esc(label)}</a></p>`;

export function confirmEmail(cfg, to, prefs, code, change) {
  const link = `${cfg.site}/alerts?confirm=${code}`;
  const lines = prefsLines(prefs);
  const intro = change
    ? "Someone, hopefully you, asked to change the choices for your Still Open email digest to these:"
    : "Someone, hopefully you, asked to get new calls for papers from Still Open by email, with these choices:";
  const ignore = change
    ? "If it wasn’t you, ignore this email: your digest stays as it was."
    : "If it wasn’t you, ignore this email: without confirmation we delete the address within a week.";
  const label = change ? "Confirm the changes" : "Confirm my subscription";
  return {
    to,
    subject: change ? "Confirm the changes to your Still Open digest" : "Confirm your Still Open email digest",
    html: WRAP(cfg, `${H1(change ? "Confirm the changes" : "Confirm your email digest")}<p style="margin:0 0 16px">${esc(intro)}</p>` +
      `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;width:100%;background:#f5f5f7;border-radius:12px"><tr><td style="padding:12px 16px">` +
      `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse">${lines.map(([k, v]) =>
      `<tr><td style="padding:3px 16px 3px 0;color:#6e6e73;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:3px 0">${esc(v)}</td></tr>`).join("")}</table></td></tr></table>
${BTN(link, label)}<p style="margin:0;color:#6e6e73;font-size:13px">${esc(ignore)}</p>`),
    text: `${intro}\n\n${lines.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${label}: ${link}\n\n${ignore}\n`,
  };
}

function siteFilterUrl(cfg, p, kind = "conferences") {
  // 09.12: the journal page reads no filters from its address; the schools page reads them as Open calls does
  if (kind === "journals") return `${cfg.site}/journals`;
  if (kind === "funding") return `${cfg.site}/funding`;  // 10.12.2026: the page reads no filters from its address
  if (kind === "jobs") {  // 12.12.2026: /jobs ticks its boxes from these (jobs.py)
    const q = new URLSearchParams(), jb = p.jb || {};
    for (const v of jb.lv || []) q.append("lv", v);
    for (const v of jb.reg || []) q.append("reg", v);
    for (const v of jb.cty || []) q.append("cty", v);
    for (const v of jb.ct || []) q.append("ct", v === "permanent" ? "p" : "f");
    for (const v of p.disc || []) q.append("disc", v);
    const s = q.toString();
    return `${cfg.site}/jobs${s ? "?" + s : ""}`;
  }
  const q = new URLSearchParams();
  for (const [k, list] of [["kind", p.kind], ["fmt", p.fmt], ["disc", p.disc], ["region", p.region], ["more", p.more]])
    for (const v of list) q.append(k, v);
  const s = q.toString();
  return `${cfg.site}/${kind === "schools" ? "schools" : ""}${s ? "?" + s : ""}`;
}
// the address of an item: a call page, or a position's card on /jobs (12.12.2026)
const itemUrl = (cfg, c, kind) => (kind === "jobs" || c._k === "jobs" ? `${cfg.site}/jobs#j-${c.id}`
                                                                       : `${cfg.site}/call-${c.id}`);
function googleCal(cfg, c, kind = "conferences") {
  const d = c.dl.replace(/-/g, "");
  const next = new Date(Date.parse(c.dl + "T00:00:00Z") + DAY_MS).toISOString().slice(0, 10).replace(/-/g, "");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE" +
    `&text=${encodeURIComponent("Deadline: " + c.t)}&dates=${d}/${next}` +
    `&details=${encodeURIComponent(itemUrl(cfg, c, kind))}`;
}
function itemHtml(cfg, c, kind = "conferences") {
  const meta = [c.dl ? `Deadline ${shortDate(c.dl)}` : c.any ? "Applications any time" : "Deadline not given",
                c.ww].filter(Boolean).join(" · ");
  // the journal and funding calls have no calendar file of their own (09.12, 10.12): Google only
  const cal = c.dl ? `<br><span style="font-size:13px;color:#6e6e73">Add the deadline to your calendar: ` +
    (kind === "journals" || kind === "funding" || kind === "jobs" ? "" :
     `<a href="${esc(`${cfg.site}/calendar/call-${c.id}.ics`)}" style="color:#0066cc;white-space:nowrap">Apple / Outlook</a> · `) +
    `<a href="${esc(googleCal(cfg, c, kind))}" style="color:#0066cc">Google</a></span>` : "";
  return `<li style="margin:0;padding:12px 0;border-top:1px solid #e5e5ea"><a href="${esc(itemUrl(cfg, c, kind))}" style="color:#0066cc;font-weight:600;text-decoration:none">${esc(c.t)}</a><br>` +
    `<span style="color:#3a3a3c">${esc(meta)}</span>${cal}</li>`;
}
const itemText = (cfg, c, kind) => `- ${c.t}\n  ${[c.dl ? `Deadline ${shortDate(c.dl)}` : c.any ? "Applications any time" : "Deadline not given", c.ww].filter(Boolean).join(" · ")}\n  ${itemUrl(cfg, c, kind)}`;

export function buildDigest(index, prefs, sentIds, today, cfg, k = "conferences") {
  const sel = kindSelect(index, prefs, today, k);  // funding: its own filters (10.12.2026)
  const seen = new Set(sentIds || []);
  const horizon = new Date(Date.parse(today + "T00:00:00Z") + everyMs(prefs)).toISOString().slice(0, 10);
  // plain string comparison: the first localeCompare in a new process takes about 8 ms (collation rules),
  // and the free Cloudflare limit is 10 ms per invocation
  const byDl = (a, b) => cmp(a.dl || "9999", b.dl || "9999") || cmp(a.t, b.t);
  const fresh = sel.filter(c => !seen.has(c.id)).sort(byDl);
  const soon = sel.filter(c => seen.has(c.id) && c.dl && c.dl <= horizon).sort(byDl);
  return { fresh, soon, total: sel.length };
}
// 09.12: every kind of the choice from its index; a kind whose index did not load is left out of this email
export function buildDigestKinds(indexes, prefs, sentIds, today, cfg) {
  const parts = [];
  for (const k of prefs.kinds || ["conferences"]) {
    if (!indexes[k]) continue;
    const kp = kindPrefs(prefs, k);
    parts.push({ k, prefs: kp, ...buildDigest(indexes[k], kp, sentIds, today, cfg, k) });
  }
  // fresh and soon: all the calls of the email, for the cron (sent ids, "nothing to send")
  return { parts, fresh: parts.flatMap(x => x.fresh), soon: parts.flatMap(x => x.soon) };
}
export function digestEmail(cfg, row, prefs, d) {
  const manage = `${cfg.site}/alerts?t=${row.token}`;
  const unsub = `${cfg.site}/alerts?unsub=${row.token}`;
  // 09.12: d.parts, a section for each kind (buildDigestKinds); a digest of one index (buildDigest) is one part
  const parts = d.parts || [{ k: "conferences", prefs, fresh: d.fresh, soon: d.soon }];
  const nf = parts.reduce((n, x) => n + x.fresh.length, 0), ns = parts.reduce((n, x) => n + x.soon.length, 0);
  const jobsOnly = parts.every(x => x.k === "jobs");  // 12.12.2026: positions, not calls
  const subject = nf
    ? `Still Open: ${nf} ${jobsOnly ? "new position" : "new call"}${nf === 1 ? "" : "s"} for you`
    : `Still Open: ${ns} deadline${ns === 1 ? "" : "s"} coming up`;
  const since = row.last_sent ? `since ${shortDate(row.last_sent.slice(0, 10))}` : "that match your choices";
  const many = parts.filter(x => x.fresh.length || x.soon.length).length > 1;
  const head = (t) => `<h2 style="margin:24px 0 4px;font:700 17px/1.3 ${FONT};color:#1d1d1f">${esc(t)}</h2>`;
  const sub = (t) => `<h3 style="margin:16px 0 4px;font:600 15px/1.3 ${FONT};color:#3a3a3c">${esc(t)}</h3>`;
  let html = H1(subject.replace(/^Still Open: /, "").replace(/^./, ch => ch.toUpperCase())), text = "";
  for (const x of parts) {
    if (!x.fresh.length && !x.soon.length) continue;
    // several kinds: the name of the kind above its calls, and fewer calls of each, so the email stays short
    const maxNew = many ? 15 : cfg.maxNew, maxSoon = many ? 10 : cfg.maxSoon;
    const fresh = x.fresh.slice(0, maxNew), soon = x.soon.slice(0, maxSoon);
    const more = x.fresh.length - fresh.length;
    const all = siteFilterUrl(cfg, x.prefs || prefs, x.k);
    const h2 = many ? sub : head;
    if (many) { html += head(KIND_NAME[x.k]); text += `${KIND_NAME[x.k].toUpperCase()}\n\n`; }
    if (fresh.length) {
      const nh = many ? (row.last_sent ? `New ${since}` : "New") : `${jobsOnly ? "New positions" : "New calls"} ${since}`;
      html += h2(nh) + `<ul style="list-style:none;padding:0;margin:0">${fresh.map(c => itemHtml(cfg, c, x.k)).join("")}</ul>`;
      text += `${nh.toUpperCase()}\n\n${fresh.map(c => itemText(cfg, c, x.k)).join("\n\n")}\n\n`;
      if (more > 0) {
        html += `<p>And ${more} more: <a href="${esc(all)}" style="color:#0066cc">see them on Still Open</a>.</p>`;
        text += `And ${more} more: ${all}\n\n`;
      }
    }
    if (soon.length) {
      html += h2("Deadlines before your next email") + `<ul style="list-style:none;padding:0;margin:0">${soon.map(c => itemHtml(cfg, c, x.k)).join("")}</ul>`;
      text += `DEADLINES BEFORE YOUR NEXT EMAIL\n\n${soon.map(c => itemText(cfg, c, x.k)).join("\n\n")}\n\n`;
    }
  }
  const foot = jobsOnly ? JOB_FOOT : parts.every(x => x.k === "funding")  // 10.12.2026
    ? "Funding calls on Still Open are collected automatically and screened for signs of fake or predatory " +
      "offers. Always check the rules on the funder’s website."
    : `Calls on Still Open are collected automatically and screened for predatory ` +
    `${parts.some(x => x.k === "journals") ? "publishers and organizers" : "conferences"}. ` +
    `Always check the details on the organizer’s website.`;
  html += `<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #e5e5ea;color:#6e6e73;font-size:13px">${esc(foot)}<br>` +
    `You get this email ${EVERY_TEXT[everyOf(prefs)]} from stillopen.org. ` +
    `<a href="${esc(manage)}" style="color:#6e6e73">Change your choices</a> · ` +
    `<a href="${esc(unsub)}" style="color:#6e6e73">Unsubscribe</a></p>`;
  text += `${foot}\nChange your choices: ${manage}\nUnsubscribe: ${unsub}\n`;
  return {
    to: row.email, subject, html: WRAP(cfg, html), text,
    headers: { "List-Unsubscribe": `<${cfg.site}/api/digest/unsubscribe?t=${row.token}>`,
               "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

// ---------- call index (digest-index.json from the static site) ----------
const indexCache = {};  // by file: conference and journal calls (07.12.2026)
async function loadIndex(env, cfg, deps, kind = "conferences") {
  const now = Date.now(), file = INDEX_FILES[kind] || INDEX_FILES.conferences, hit = indexCache[file];
  if (hit && now - hit.at < 10 * 60000 && hit.env === env) return hit.data;
  try {
    const r = await env.ASSETS.fetch(new Request(`${cfg.site}/${file}`));
    if (!r.ok) return null;
    const data = await r.json();
    if (!data || !Array.isArray(data.calls)) return null;
    indexCache[file] = { at: now, data, env };
    return data;
  } catch (e) { return null; }
}

// ---------- deadline calendar with filters (subscription webcal://.../api/digest/calendar.ics?...) ----------
export function kindFromQuery(sp) { return sp.get("k") === "journals" ? "journals" : "conferences"; }
export function prefsFromQuery(sp) {
  const g = k => sp.getAll(k);
  const p = { disc: g("disc"), fmt: g("fmt"), kind: g("kind"), region: g("region"), more: g("more"), kw: g("kw"),
              org: g("org"), fol: g("fol") };
  return kindFromQuery(sp) === "journals" ? cleanJPrefs(p) : cleanPrefs(p);
}
// 09.12: a calendar of several kinds: ks (conferences, journals, schools), the shared topics and keywords, the
// conference filters as before, jkind / jmore for the journal calls, sfmt / sregion / smore for the schools.
// An address without ks is read as before (k=journals or the conference calls), so subscribed calendars keep working
export function kindsPrefsFromQuery(sp) {
  if (!sp.has("ks")) return null;
  const g = k => sp.getAll(k);
  return cleanPrefs({ kinds: g("ks").flatMap(x => x.split(",")), disc: g("disc"), kw: g("kw"), org: g("org"), fol: g("fol"),
                      fmt: g("fmt"), kind: g("kind"), region: g("region"), more: g("more"),
                      j: { kind: g("jkind"), more: g("jmore") },
                      s: { fmt: g("sfmt"), region: g("sregion"), more: g("smore") },
                      f: { stage: g("fstage"), kind: g("fkind"), host: g("fhost"), nat: g("fnat") },
                      jb: { lv: g("jblv"), reg: g("jbreg"), cty: g("jbcty"), ct: g("jbct") } });  // jobs: 12.12.2026
}
function icsText(s) {
  return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}
function icsFold(line) {  // lines longer than 75 bytes are folded with a space (RFC 5545)
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = "", n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}
export function calendarIcs(cfg, calls, now, kind = "conferences") {
  const j = kind === "journals", mixed = kind === "mixed";
  const stamp = now.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const ymd = iso => iso.replace(/-/g, "");
  const next = iso => new Date(Date.parse(iso + "T00:00:00Z") + DAY_MS).toISOString().slice(0, 10);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Still Open//Deadlines with filters//EN",
                 "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Still Open – " + (j ? "journal deadlines" : "deadlines"),
                 "X-WR-CALDESC:" + icsText(j ? "Deadlines of open journal and book calls that match your filters "
                                              + "on stillopen.org"
                                            : mixed ? "Deadlines of open calls of your chosen kinds that match your "
                                                      + "filters on stillopen.org"
                                            : "Deadlines of open calls that match your filters on stillopen.org"),
                 "X-WR-TIMEZONE:UTC", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H"];
  for (const c of calls) {
    if (!c.dl) continue;
    const link = itemUrl(cfg, c, kind);
    const desc = [`${c._k === "jobs" || kind === "jobs" ? "Application" : "Submission"} deadline: ${c.t}`, c.ww, link,
                  j || (mixed && c._k === "journals") ? "Always check the details on the journal's website."
                    : mixed && c._k === "funding" ? "Always check the rules on the funder's website."
                    : mixed && c._k === "jobs" ? "Always check the details in the employer's ad."
                    : "Always check the details on the organizer's website."]
      .filter(Boolean).join("\n");
    lines.push("BEGIN:VEVENT", `UID:deadline-${c.id}@still-open`, `DTSTAMP:${stamp}`,
               `DTSTART;VALUE=DATE:${ymd(c.dl)}`, `DTEND;VALUE=DATE:${ymd(next(c.dl))}`,
               "SUMMARY:" + icsText("Deadline: " + c.t), "DESCRIPTION:" + icsText(desc),
               "URL:" + link, "TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}
async function calendar(request, env, cfg, deps) {
  if (request.method !== "GET" && request.method !== "HEAD") return json({ ok: false, error: "method" }, 405);
  const sp = new URL(request.url).searchParams, now = nowIso(deps);
  const kp = kindsPrefsFromQuery(sp);
  let kind = kindFromQuery(sp), calls;
  if (kp) {  // 09.12: several kinds in one calendar
    kind = kp.kinds.length === 1 ? kp.kinds[0] : "mixed";
    calls = [];
    for (const k of kp.kinds) {
      const index = await loadIndex(env, cfg, deps, k);
      if (!index) return new Response("Calendar is not available right now", { status: 503 });
      for (const c of kindSelect(index, kindPrefs(kp, k), dayOf(now), k)) calls.push({ ...c, _k: k });
    }
    const seen = new Set();
    calls = calls.filter(c => c.dl && !seen.has(c.id) && seen.add(c.id)).sort((a, b) => cmp(a.dl, b.dl));
    if (kind === "schools" || kind === "funding" || kind === "jobs") kind = "mixed";  // their wording is the mixed one
  } else {
    const index = await loadIndex(env, cfg, deps, kind);
    if (!index) return new Response("Calendar is not available right now", { status: 503 });
    calls = kindSelect(index, prefsFromQuery(sp), dayOf(now), kind)  // + organisers and conferences (11.12)
      .filter(c => c.dl).sort((a, b) => cmp(a.dl, b.dl));
  }
  const file = kind === "journals" ? "still-open-journal-deadlines.ics" : "still-open-deadlines.ics";
  return new Response(calendarIcs(cfg, calls, now, kind), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "public, max-age=3600",
               "content-disposition": `inline; filename="${file}"`, "x-robots-tag": "noindex" },
  });
}

// the next email after the choice (or how often) changed: counted from the last email (or from the
// confirmation, if none was sent yet), never in the past; the first email, 10 minutes after
// confirmation, keeps its time
function rescheduled(row, prefs, now) {
  const first = row.confirmed ? plusMs(row.confirmed, FIRST_DELAY_MS) : null;
  if (!row.last_sent && row.next_send && first && row.next_send <= first) return row.next_send;
  const t = plusMs(row.last_sent || row.confirmed || now, everyMs(prefs));
  return t < now ? now : t;
}

// ---------- /api/digest/* handlers ----------
export async function handleDigest(request, env, deps = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const cfg = config(env);
  const f = deps.fetchImpl || fetch;
  // kinds: the calendars this Worker serves; alerts-journals.html shows its calendar only with "journals"
  if (path === "/api/digest/status")
    return json({ ok: true, ready: digestReady(env), days: cfg.days, kinds: Object.keys(INDEX_FILES),
                  email_kinds: KIND_KEYS });  // 09.12: the page offers the kinds only to a Worker that sends them
  if (path === "/api/digest/calendar.ics") return calendar(request, env, cfg, deps);
  if (!digestReady(env)) return json({ ok: false, error: "not_configured" }, 503);
  const db = env.DB;
  await schema(db);
  const now = nowIso(deps);

  if (path === "/api/digest/subscribe") {
    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
    if (!originOk(request, env)) return json({ ok: false, error: "origin" }, 403);
    const body = await readJson(request);
    if (!body) return json({ ok: false, error: "bad_request" }, 400);
    const email = cleanEmail(body.email);
    if (!email) return json({ ok: false, error: "email" }, 400);
    const prefs = cleanPrefs(body.prefs);
    if (env.TURNSTILE_SECRET) {
      const ok = await verifyTurnstile(env.TURNSTILE_SECRET, body.token,
                                       request.headers.get("cf-connecting-ip"), f);
      if (!ok) return json({ ok: false, error: "captcha" }, 403);
    }
    const row = await db.prepare("SELECT * FROM digest_subs WHERE email = ?").bind(email).first();
    const recent = !!(row && row.confirm && row.confirm_sent &&
                      Date.parse(now) - Date.parse(row.confirm_sent) < RESEND_GAP_MS);
    const change = !!(row && row.status === "active");
    const code = recent ? row.confirm : newToken();
    if (!row) {
      await db.prepare("INSERT INTO digest_subs (token, email, prefs, status, confirm, created) " +
                       "VALUES (?, ?, ?, 'pending', ?, ?)")
        .bind(newToken(), email, JSON.stringify(prefs), code, now).run();
    } else if (change) {
      await db.prepare("UPDATE digest_subs SET pending_prefs = ?, confirm = ? WHERE email = ?")
        .bind(JSON.stringify(prefs), code, email).run();
    } else {
      await db.prepare("UPDATE digest_subs SET prefs = ?, confirm = ? WHERE email = ?")
        .bind(JSON.stringify(prefs), code, email).run();
    }
    // the page says what happened (06.12): a new address, one waiting for confirmation, one already
    // subscribed. There is one record per address (email UNIQUE), so subscribing again never duplicates
    const state = change ? "active" : row ? "pending" : "new";
    // a confirmation email has just been sent: do not send a new one; its link will apply the new choice
    if (recent) return json({ ok: true, state, again: true });
    if (!(await canSend(db, now, cfg))) return json({ ok: false, error: "busy" }, 429);
    const sent = await sendMail(env, cfg, confirmEmail(cfg, email, prefs, code, change), deps);
    if (!sent) return json({ ok: false, error: "send" }, 502);
    await countSent(db, now);
    await db.prepare("UPDATE digest_subs SET confirm_sent = ? WHERE email = ?").bind(now, email).run();
    return json({ ok: true, state });
  }

  if (path === "/api/digest/confirm") {
    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
    if (!originOk(request, env)) return json({ ok: false, error: "origin" }, 403);
    const body = await readJson(request);
    const code = body && String(body.c || "");
    if (!code || !TOKEN_RE.test(code)) return json({ ok: false, error: "invalid" }, 400);
    const row = await db.prepare("SELECT * FROM digest_subs WHERE confirm = ?").bind(code).first();
    if (!row || !row.confirm_sent ||
        Date.parse(now) - Date.parse(row.confirm_sent) > CONFIRM_TTL_DAYS * DAY_MS)
      return json({ ok: false, error: "invalid" }, 404);
    if (row.status === "pending") {
      await db.prepare("UPDATE digest_subs SET status = 'active', confirm = NULL, confirmed = ?, " +
                       "next_send = ?, sent_ids = '[]' WHERE token = ?")
        .bind(now, plusMs(now, FIRST_DELAY_MS), row.token).run();
      let p0 = {};
      try { p0 = JSON.parse(row.prefs); } catch (e) { p0 = {}; }
      return json({ ok: true, state: "confirmed", t: row.token, every: everyOf(p0) });
    }
    let p1 = null;
    try { p1 = row.pending_prefs ? cleanPrefs(JSON.parse(row.pending_prefs)) : null; } catch (e) { p1 = null; }
    if (p1) {
      await db.prepare("UPDATE digest_subs SET prefs = ?, pending_prefs = NULL, confirm = NULL, next_send = ? " +
                       "WHERE token = ?").bind(JSON.stringify(p1), rescheduled(row, p1, now), row.token).run();
    } else {
      await db.prepare("UPDATE digest_subs SET pending_prefs = NULL, confirm = NULL WHERE token = ?")
        .bind(row.token).run();
    }
    return json({ ok: true, state: "updated", t: row.token });
  }

  if (path === "/api/digest/prefs") {
    if (request.method === "GET") {
      const t = url.searchParams.get("t") || "";
      if (!TOKEN_RE.test(t)) return json({ ok: false, error: "invalid" }, 400);
      const row = await db.prepare("SELECT * FROM digest_subs WHERE token = ? AND status = 'active'").bind(t).first();
      if (!row) return json({ ok: false, error: "invalid" }, 404);
      return json({ ok: true, email: maskEmail(row.email), prefs: JSON.parse(row.prefs),
                    next: row.next_send, days: cfg.days });
    }
    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
    if (!originOk(request, env)) return json({ ok: false, error: "origin" }, 403);
    const body = await readJson(request);
    const t = body && String(body.t || "");
    if (!t || !TOKEN_RE.test(t)) return json({ ok: false, error: "invalid" }, 400);
    const row = await db.prepare("SELECT * FROM digest_subs WHERE token = ? AND status = 'active'").bind(t).first();
    if (!row) return json({ ok: false, error: "invalid" }, 404);
    const p = cleanPrefs(body.prefs);
    const next = rescheduled(row, p, now);
    await db.prepare("UPDATE digest_subs SET prefs = ?, next_send = ? WHERE token = ?")
      .bind(JSON.stringify(p), next, t).run();
    return json({ ok: true, next });
  }

  if (path === "/api/digest/unsubscribe") {
    // a link from the email text (GET) goes to the page, which unsubscribes itself (POST); programs that
    // open links in advance therefore unsubscribe no one
    const qt = url.searchParams.get("t") || "";
    if (request.method === "GET")
      return Response.redirect(`${cfg.site}/alerts?unsub=${TOKEN_RE.test(qt) ? qt : ""}`, 303);
    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
    let t = qt;
    const type = request.headers.get("content-type") || "";
    if (type.includes("application/json")) {
      if (!originOk(request, env)) return json({ ok: false, error: "origin" }, 403);
      const body = await readJson(request);
      t = body && String(body.t || "");
    } else {
      // one click in the mail program (RFC 8058): POST to the address from List-Unsubscribe
      const form = await request.text().catch(() => "");
      if (!/List-Unsubscribe=One-Click/i.test(form)) return json({ ok: false, error: "bad_request" }, 400);
    }
    if (!t || !TOKEN_RE.test(t)) return json({ ok: false, error: "invalid" }, 400);
    await db.prepare("DELETE FROM digest_subs WHERE token = ?").bind(t).run();
    return json({ ok: true });  // and if the record was already gone: unsubscribed
  }
  return json({ ok: false, error: "not_found" }, 404);
}

// ---------- scheduled digests ----------
export async function runDigestCron(env, deps = {}) {
  if (!digestReady(env)) return { skipped: "not_configured" };
  const cfg = config(env), db = env.DB;
  await schema(db);
  const now = nowIso(deps), today = dayOf(now);
  await db.prepare("DELETE FROM digest_subs WHERE status = 'pending' AND created < ?")
    .bind(plusMs(now, -CONFIRM_TTL_DAYS * DAY_MS)).run();
  await db.prepare("DELETE FROM digest_sendlog WHERE day < ?").bind(dayOf(plusMs(now, -30 * DAY_MS))).run();
  const due = await db.prepare("SELECT * FROM digest_subs WHERE status = 'active' AND next_send <= ? " +
                               "ORDER BY next_send LIMIT ?").bind(now, cfg.batch).all();
  const rows = (due && due.results) || [];
  if (!rows.length) return { sent: 0, due: 0 };
  const index = await loadIndex(env, cfg, deps);
  if (!index) return { error: "index" };
  const indexes = { conferences: index };  // 09.12: the other kinds, loaded when a choice has them
  let sent = 0, skipped = 0, failed = 0;
  for (const row of rows) {
    if (!(await canSend(db, now, cfg))) break;
    let prefs, ids;
    try { prefs = cleanPrefs(JSON.parse(row.prefs)); } catch (e) { prefs = cleanPrefs({}); }
    try { ids = JSON.parse(row.sent_ids || "[]"); } catch (e) { ids = []; }
    for (const k of prefs.kinds)
      if (!(k in indexes)) indexes[k] = await loadIndex(env, cfg, deps, k);
    const d = buildDigestKinds(indexes, prefs, ids, today, cfg);
    const next = plusMs(now, everyMs(prefs));
    if (!d.fresh.length && !d.soon.length) {  // nothing new and no deadlines: no email
      await db.prepare("UPDATE digest_subs SET next_send = ? WHERE token = ?").bind(next, row.token).run();
      skipped++;
      continue;
    }
    const ok = await sendMail(env, cfg, digestEmail(cfg, row, prefs, d), deps);
    if (!ok) {
      await db.prepare("UPDATE digest_subs SET next_send = ? WHERE token = ?").bind(plusMs(now, RETRY_MS), row.token).run();
      failed++;
      continue;
    }
    await countSent(db, now);
    const merged = ids.concat(d.fresh.map(c => c.id).filter(id => !ids.includes(id))).slice(-MAX_SENT_IDS);
    await db.prepare("UPDATE digest_subs SET last_sent = ?, next_send = ?, sent_ids = ? WHERE token = ?")
      .bind(now, next, JSON.stringify(merged), row.token).run();
    sent++;
  }
  return { sent, skipped, failed, due: rows.length };
}
