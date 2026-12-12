// Still Open: checks a conference page for red flags (the Red flags page).
//
// The site is static files from docs/. This Worker is called only for /api/*
// (wrangler.jsonc: assets.run_worker_first). POST /api/check {url, token} downloads
// the page and looks for signs relevant to the 10 questions on the Red flags page. It returns only
// the signs found, with short quotes, not the page text, so it is useless as a "proxy"
// for downloading. It stores nothing.
//
// Abuse protection:
//   - POST from our own site only (Origin header);
//   - Cloudflare Turnstile captcha, if the TURNSTILE_SECRET secret is set
//     (Cloudflare → Workers → stillopen-site → Settings → Variables and Secrets);
//   - http(s) only, no IP addresses, no logins in the URL, no non-standard ports;
//   - up to 5 redirects, each one checked; 8 seconds in total; at most 300 KB of page.
//
// Wording is only "what was found on the page", with no verdict on the event: the reader decides.
//
// Since 02.12 the same Worker also answers /api/digest/* (worker/digest.js): the "Email digest"
// and the deadline calendar with filters.
//
// A sign is {q, kind, note, quote, detail}. kind: flag = "worth a closer look", ok = "usually
// a good sign", info (since 01.12, only if the page sent v: 2) = not an answer but something to check
// yourself ("a committee is named: look up two or three of its members").

import { handleDigest, runDigestCron } from "./digest.js";  // digest and calendar with filters (02.12)
import { analyseJournal, journalLookups, pickSignals, journalHomeSignal, siteOf } from "./journal.js";  // journals (06.12)
import { pdfText, PDF_MAX_BYTES } from "./pdf.js";  // fees and guidelines in PDF files of journal sites (07.12)
import { analyseSchool, schoolLookups, schoolHomeSignal, pickSchoolSignals } from "./school.js";  // schools (08.12)
import { analyseFunding, fundingLookups } from "./funding.js";  // funding calls (10.12)
import { handlePush, runPushCron, pushReady } from "./push.js";  // web app notifications (11.12.2026)

const SITE_ORIGINS = ["https://stillopen.org", "https://www.stillopen.org"];
const MAX_BYTES = 300 * 1024;   // parsing 300 KB takes about 6 ms of CPU (the Free limit is 10 ms)
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
const UA = "Mozilla/5.0 (compatible; StillOpenCheck/1.0; +https://stillopen.org/guide)";
// the site's home page (question 10): a separate request in parallel with the call
// page, with its own time limit and a smaller size; parsing the home page takes 0.5-2 ms of CPU
const HOME_TIMEOUT_MS = 4000;
const HOME_MAX_BYTES = 150 * 1024;
// other pages of the same site (07.12.2026): the first link of each kind on the call page, in parallel with the
// home page; smaller than the call page so that parsing stays inside the CPU limit: on the 01.12 sample pages
// cut to 60 KB parsing takes 0.55 ms on average, 0.9 ms for 9 pages in 10, 3.4 ms at most (node)
const SUB_TIMEOUT_MS = 3500;
const SUB_MAX_BYTES = 60 * 1024;
const SUB_KINDS = [
  ["registration", /\b(?:registration|register|fees?|pricing|prices|tickets?)\b/i],
  ["committee", /\b(?:committees?|organi[sz]ers|organi[sz]ing|scientific board|advisory board)\b/i],
  ["about", /\b(?:about(?:\s+us)?|who we are)\b/i],
];
const SUB_LABEL = { registration: "registration page", committee: "committee page", about: "About page" };
// journal sites (07.12.2026, Dan: IRP lists its prices and "Translation into English + USD 30" only in a PDF):
// the first link of each kind and up to JOURNAL_MAX_PDFS PDF files of the same site (fees and guidelines first)
const JOURNAL_SUB_KINDS = [
  ["fees", /\b(?:fees?|charges?|APCs?|prices?|pricing|payments?|publication\s+costs?)\b/i],
  ["editorial", /\beditorial\s+(?:board|team|committee)\b|\beditors\b/i],
  ["authors", /\b(?:guidelines?|instructions?|for\s+authors|author\s+guide)\b/i],
];
const JOURNAL_SUB_LABEL = { fees: "fees page", editorial: "editorial board page", authors: "guidelines for authors" };
const JOURNAL_MAX_PDFS = 1;   // one PDF: reading one takes about 2 ms of CPU (6 ms for one in ten), the limit is 10 ms a request
const PDF_TIMEOUT_MS = 4000;
const PDF_PRIORITY = /fee|pric|charge|apc|cost|payment|tariff|guide|instruction|author|template|polic/i;
// flags taken from the other pages and PDFs: editorial board, scope "every field", AI screening, money, indexing,
// DOIs; not "only free email addresses" (editors' own addresses on a board page) nor "many fields" (an About text)
const JOURNAL_SUB_TAKE = new Set([3, 4, 6, 7, 8, 9]);
const JOURNAL_SUB_SKIP = /free email|many unrelated fields/i;
// the home page of these sites is not the organiser: site builders, social networks, submission systems, event platforms
const PLATFORM = /(?:^|\.)(?:google\.com|wordpress\.com|blogspot\.com|wixsite\.com|github\.io|medium\.com|substack\.com|eventbrite\.[a-z.]+|meetup\.com|linkedin\.com|facebook\.com|x\.com|twitter\.com|instagram\.com|youtube\.com|easychair\.org|conftool\.(?:net|org|pro)|openreview\.net|softconf\.com|indico\.[a-z.]+|sciencesconf\.org|researchgate\.net|academia\.edu|forms\.gle|jotform\.com|typeform\.com|zoom\.us|dropbox\.com|notion\.site|canva\.site|weebly\.com|squarespace\.com|h-net\.org|calenda\.org|philevents\.org|inomics\.com|conference-service\.com)$/i;

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/check") return handleCheck(request, env);
    if (pathname.startsWith("/api/digest/")) return handleDigest(request, env);
    if (pathname.startsWith("/api/push/")) return handlePush(request, env);  // web app (11.12.2026)
    // other /api/* and anything without a file, as before (the static site's 404 page)
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
  },
  // scheduled digests (wrangler.jsonc: triggers.crons); without the database and the Resend key it does nothing
  async scheduled(event, env, ctx) {
    // 11.12.2026: the 5-minute slots take turns: digests, then web app notifications (push.js), so one run stays
    // inside the CPU limit; without the push keys every slot is the digest's, as before
    const slot = Math.floor(((event && event.scheduledTime) || Date.now()) / 300000) % 2;
    ctx.waitUntil(slot && pushReady(env) ? runPushCron(env) : runDigestCron(env));
  },
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
               "x-robots-tag": "noindex" },
  });
}

export async function handleCheck(request, env, fetchImpl = fetch) {
  if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
  const origin = request.headers.get("origin") || "";
  const allowed = SITE_ORIGINS.concat(env && env.EXTRA_ORIGIN ? [env.EXTRA_ORIGIN] : []);
  if (!allowed.includes(origin)) return json({ ok: false, error: "origin" }, 403);

  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: "bad_request" }, 400); }
  const raw = String((body && body.url) || "").trim();

  if (env && env.TURNSTILE_SECRET) {
    const token = String((body && body.token) || "");
    if (!token) return json({ ok: false, error: "captcha" }, 403);
    const ok = await verifyTurnstile(env.TURNSTILE_SECRET, token,
      request.headers.get("cf-connecting-ip") || "", fetchImpl);
    if (!ok) return json({ ok: false, error: "captcha" }, 403);
  }

  const target = checkUrl(raw);
  if (!target) return json({ ok: false, error: "bad_url" }, 400);

  // home page of the same site: right away, in parallel (unless the page is the home page itself)
  const homeOf = u => new URL("/", u);
  const wantHome = u => u.pathname.replace(/[/]+$/, "") !== "" && !ACADEMIC.test(u.hostname) && !PLATFORM.test(u.hostname);
  let homeP = wantHome(target) ? fetchPage(homeOf(target), fetchImpl, HOME_TIMEOUT_MS, HOME_MAX_BYTES).catch(() => null) : null;
  let page;
  try {
    page = await fetchPage(target, fetchImpl);
  } catch (e) {
    return json({ ok: true, readable: false, reason: e && e.reason ? e.reason : "unreachable",
                  url: target.href });
  }
  if (!page.readable) return json({ ok: true, readable: false, reason: page.reason, url: page.url });

  // the Red flags page for journals (06.12.2026): journal questions, OpenAlex, doi.org and Crossref, Internet Archive
  if (String((body && body.k) || "") === "journals")
    return json(await journalCheck(page, homeP, Number(body && body.v) >= 2, fetchImpl));
  // the Check a school page (08.12.2026): school questions, the Internet Archive, the organiser's home page
  if (String((body && body.k) || "") === "schools")
    return json(await schoolCheck(page, homeP, Number(body && body.v) >= 2, fetchImpl));
  // the Check a funding call page (10.12.2026): funding questions, the Internet Archive
  if (String((body && body.k) || "") === "funding")
    return json(await fundingCheck(page, Number(body && body.v) >= 2, fetchImpl));
  const result = analyse(page.html, page.url, { info: Number(body && body.v) >= 2 });
  // 10. the site's home page is a catalogue of conferences in many unrelated fields (WASET, OMICS brands);
  // only if the page was read, question 10 is not yet flagged on the page itself, and it is not the home page
  const final = new URL(page.url);
  // registration, committee and about pages of the same site (07.12.2026), in parallel with the home page
  const subsP = result.readable && !PLATFORM.test(final.hostname) ? fetchSubpages(page.html, page.url, fetchImpl) : null;
  if (result.readable && wantHome(final) && !result.signals.some(s => s.q === 10 && s.kind === "flag")) {
    if (final.hostname !== target.hostname)   // redirect to another site: use that site's home page
      homeP = fetchPage(homeOf(final), fetchImpl, HOME_TIMEOUT_MS, HOME_MAX_BYTES).catch(() => null);
    const home = homeP ? await homeP : null;
    const sig = home && home.readable && new URL(home.url).hostname === final.hostname ? homeSignal(home.html, final.hostname) : null;
    if (sig) { result.signals.push(sig); result.signals.sort((a, b) => a.q - b.q); }
  }
  if (subsP) addSubpageSignals(result, await subsP);
  return json({ ok: true, readable: result.readable, reason: result.reason || null, url: page.url,
                host: new URL(page.url).hostname, title: result.title, signals: result.signals });
}

// a journal page: signs of worker/journal.js, the three lookups, the publisher's home page
async function journalCheck(page, homeP, info, fetchImpl) {
  const tm = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(page.html);
  const title = tm ? decodeEntities(tm[1]).replace(/\s+/g, " ").trim() : "";
  const text = htmlToText(page.html).slice(0, 60000);
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  if (text.length < 300)
    return { ok: true, readable: false, reason: /<script\b/i.test(page.html) ? "script_only" : "little_text",
             url: page.url, set: "journals" };
  const a = analyseJournal(page.html, text, page.url, quoteAt, title);
  const platform = PLATFORM.test(host) || ACADEMIC.test(host);
  // other pages and PDFs of the journal's own site (not of a platform or a university)
  const moreP = platform ? Promise.resolve([]) : journalMore(page.html, page.url, fetchImpl).catch(() => []);
  const [extra, home, more] = await Promise.all([journalLookups(a.found, fetchImpl, undefined, { platform }),
                                                 homeP || Promise.resolve(null), moreP]);
  const signals = a.signals.concat(extra);
  addJournalMore(signals, more);
  if (ACADEMIC.test(host))
    signals.push({ q: 3, kind: "ok", note: "The page is on a university or research institute website", quote: "", detail: host });
  const hs = home && home.readable && new URL(home.url).hostname.replace(/^www\./, "") === host
    ? journalHomeSignal(home.html, host, htmlToText) : null;
  if (hs) signals.push(hs);
  return { ok: true, readable: true, reason: null, url: page.url, host, title, set: "journals",
           signals: pickSignals(signals, info) };
}

// a school page: signs of worker/school.js, the Internet Archive (the school's own site only), the organiser's
// home page (courses in many unrelated fields: commercial summer school companies)
async function schoolCheck(page, homeP, info, fetchImpl) {
  const tm = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(page.html);
  const title = tm ? decodeEntities(tm[1]).replace(/\s+/g, " ").trim() : "";
  const text = htmlToText(page.html).slice(0, 60000);
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  if (text.length < 300)
    return { ok: true, readable: false, reason: /<script\b/i.test(page.html) ? "script_only" : "little_text",
             url: page.url, set: "schools" };
  const a = analyseSchool(page.html, text, page.url, quoteAt, title,
                          { academic: ACADEMIC.test(host), platform: PLATFORM.test(host) });
  const [extra, home] = await Promise.all([schoolLookups(a.found, fetchImpl), homeP || Promise.resolve(null)]);
  const signals = a.signals.concat(extra);
  const own = !a.found.academic && !a.found.platform && !a.found.listing && !a.found.form;
  const hs = own && home && home.readable && new URL(home.url).hostname.replace(/^www\./, "") === host
    ? schoolHomeSignal(home.html, host, htmlToText) : null;
  if (hs) signals.push(hs);
  return { ok: true, readable: true, reason: null, url: page.url, host, title, set: "schools",
           signals: pickSchoolSignals(signals, info) };
}

// a funding page: signs of worker/funding.js and the Internet Archive (the funder's own site only), one or two
// signs per question as for schools
async function fundingCheck(page, info, fetchImpl) {
  const tm = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(page.html);
  const title = tm ? decodeEntities(tm[1]).replace(/\s+/g, " ").trim() : "";
  const text = htmlToText(page.html).slice(0, 60000);
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  if (text.length < 300)
    return { ok: true, readable: false, reason: /<script\b/i.test(page.html) ? "script_only" : "little_text",
             url: page.url, set: "funding" };
  const a = analyseFunding(page.html, text, page.url, quoteAt, title,
                           { academic: ACADEMIC.test(host), platform: PLATFORM.test(host) });
  const extra = await fundingLookups(a.found, fetchImpl);
  return { ok: true, readable: true, reason: null, url: page.url, host, title, set: "funding",
           signals: pickSchoolSignals(a.signals.concat(extra), info) };
}

// links to PDF files of the same site, fees and guidelines first
export function pdfLinks(html, pageUrl, max = JOURNAL_MAX_PDFS) {
  let base;
  try { base = new URL(pageUrl); } catch (e) { return []; }
  const site = siteOf(base.hostname.replace(/^www\./, ""));
  const re = /<a\b[^>]*?\bhref\s*=\s*["']([^"'#][^"']*\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi;
  const out = [], seen = new Set();
  let m, n = 0;
  while ((m = re.exec(html)) && n++ < 300) {
    let u;
    try { u = new URL(decodeEntities(m[1]).trim(), base); } catch (e) { continue; }
    if ((u.protocol !== "https:" && u.protocol !== "http:") || siteOf(u.hostname.replace(/^www\./, "")) !== site || !checkUrl(u.href)) continue;
    u.hash = "";
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    const label = decodeEntities(m[2].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    out.push({ url: u.href, label, first: PDF_PRIORITY.test(u.pathname + " " + label) });
  }
  return out.filter(x => x.first).concat(out.filter(x => !x.first)).slice(0, max);
}

// the fees, editorial board and guidelines pages of a journal site, and up to two PDFs linked from the journal
// page or from the fees and guidelines pages: [{kind, url, label, text}]
async function journalMore(html, pageUrl, fetchImpl) {
  const host = new URL(pageUrl).hostname.replace(/^www\./, "");
  const links = subpageLinks(html, pageUrl, JOURNAL_SUB_KINDS);
  const subs = (await Promise.all(links.map(l => fetchPage(new URL(l.url), fetchImpl, SUB_TIMEOUT_MS, SUB_MAX_BYTES)
    .then(p => (p && p.readable && new URL(p.url).hostname.replace(/^www\./, "") === host ? { ...l, page: p } : null))
    .catch(() => null)))).filter(Boolean);
  let pdfs = pdfLinks(html, pageUrl, 10);
  for (const s of subs) if (s.kind !== "editorial") pdfs = pdfs.concat(pdfLinks(s.page.html, s.page.url, 10));
  const seen = new Set();
  pdfs = pdfs.filter(x => !seen.has(x.url) && seen.add(x.url));
  pdfs = pdfs.filter(x => x.first).concat(pdfs.filter(x => !x.first)).slice(0, JOURNAL_MAX_PDFS);
  const files = await Promise.all(pdfs.map(l => fetchPage(new URL(l.url), fetchImpl, PDF_TIMEOUT_MS, PDF_MAX_BYTES, true)
    .then(async p => (p && p.readable && p.bytes ? { kind: "pdf", url: p.url, label: l.label, text: await pdfText(p.bytes) } : null))
    .catch(() => null)));
  return subs.map(s => ({ kind: s.kind, url: s.page.url, label: "", text: htmlToText(s.page.html).slice(0, 60000), html: s.page.html }))
    .concat(files.filter(f => f && f.text && f.text.length >= 40));
}

// flags of those pages and PDFs that the journal page does not already have
export function addJournalMore(signals, more) {
  for (const x of more || []) {
    const r = analyseJournal(x.html || "", x.text, x.url, quoteAt, "");
    let path;
    try { path = decodeURIComponent(new URL(x.url).pathname); } catch (e) { path = x.url; }
    if (path.length > 60) path = "..." + path.slice(-57);
    const where = x.kind === "pdf" ? "In the PDF " + path : "On the " + JOURNAL_SUB_LABEL[x.kind] + " (" + path + ")";
    for (const sig of r.signals) {
      if (sig.kind !== "flag" || !JOURNAL_SUB_TAKE.has(sig.q) || JOURNAL_SUB_SKIP.test(sig.note)) continue;
      if (signals.some(y => y.q === sig.q && y.note === sig.note)) continue;
      signals.push({ ...sig, detail: where + (sig.detail ? ": " + sig.detail : ".") });
    }
  }
}

// links of the call page to other pages of the same site: the first one of each kind (SUB_KINDS)
export function subpageLinks(html, pageUrl, kinds = SUB_KINDS) {
  let base;
  try { base = new URL(pageUrl); } catch (e) { return []; }
  const host = base.hostname.replace(/^www\./, "");
  const here = base.origin + base.pathname.replace(/[/]+$/, "");
  const out = [], seen = new Set([here]);
  const re = /<a\b[^>]*?\bhref\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi;
  let m, n = 0;
  while ((m = re.exec(html)) && n++ < 800 && out.length < kinds.length) {
    let u;
    try { u = new URL(decodeEntities(m[1]).trim(), base); } catch (e) { continue; }
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.hostname.replace(/^www\./, "") !== host) continue;
    u.hash = "";
    const key = u.origin + u.pathname.replace(/[/]+$/, "");
    if (seen.has(key) || /\.(?:pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|zip|ics)$/i.test(u.pathname) || !checkUrl(u.href)) continue;
    const label = decodeEntities(m[2].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    let path;
    try { path = decodeURIComponent(u.pathname); } catch (e) { path = u.pathname; }
    path = path.replace(/[-_/.]+/g, " ");
    for (const [kind, rx] of kinds) {
      if (out.some(x => x.kind === kind)) continue;
      if (rx.test(label) || rx.test(path)) { out.push({ kind, url: u.href }); seen.add(key); break; }
    }
  }
  return out;
}

async function fetchSubpages(html, pageUrl, fetchImpl) {
  const links = subpageLinks(html, pageUrl);
  const host = new URL(pageUrl).hostname.replace(/^www\./, "");
  return Promise.all(links.map(l => fetchPage(new URL(l.url), fetchImpl, SUB_TIMEOUT_MS, SUB_MAX_BYTES)
    .then(p => (p && p.readable && new URL(p.url).hostname.replace(/^www\./, "") === host ? { ...l, page: p } : null))
    .catch(() => null)));
}

// flags of the other pages that the call page does not already have; good signs and "only a web form" are not taken
export function addSubpageSignals(result, subs) {
  if (!result.readable) return;
  for (const s of subs || []) {
    if (!s) continue;
    const r = analyse(s.page.html, s.page.url);
    if (!r.readable) continue;
    const path = new URL(s.page.url).pathname;
    for (const sig of r.signals) {
      // only the review process, money and "many conferences" (7, 8, 10): an About page of a research centre that
      // names its Scopus-indexed journal is not a warning sign (01.12 samples, 07.12.2026)
      if (sig.kind !== "flag" || ![7, 8, 10].includes(sig.q)) continue;
      if (result.signals.some(x => x.q === sig.q && x.note === sig.note)) continue;
      const where = "On the " + SUB_LABEL[s.kind] + " (" + (path.length > 60 ? path.slice(0, 57) + "..." : path) + ")";
      result.signals.push({ ...sig, detail: where + (sig.detail ? ": " + sig.detail : ".") });
    }
  }
  result.signals.sort((a, b) => a.q - b.q);
}

async function verifyTurnstile(secret, token, ip, fetchImpl) {
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (ip) form.set("remoteip", ip);
    const r = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify",
                              { method: "POST", body: form });
    const d = await r.json();
    return !!(d && d.success);
  } catch (e) {
    return false;
  }
}

// URL: http(s) only, a host name (not an IP), default port, no login
export function checkUrl(raw) {
  if (!raw || raw.length > 2000) return null;
  let s = raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h.endsWith(".")) return null;
  if (/^[0-9.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return null;   // IPv4 / IPv6
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa)$/.test(h)) return null;
  if (h === "stillopen.org" || h.endsWith(".stillopen.org")) return null;
  u.hash = "";
  return u;
}

async function fetchPage(target, fetchImpl, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, pdf = false) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let url = target;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let r;
      try {
        r = await fetchImpl(url.href, {
          method: "GET", redirect: "manual", signal: ctl.signal,
          headers: { "user-agent": UA, "accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
                     "accept-language": "en;q=1, *;q=0.5" },
        });
      } catch (e) {
        throw { reason: ctl.signal.aborted ? "timeout" : "unreachable" };
      }
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
        let next;
        try { next = new URL(r.headers.get("location"), url); } catch (e) { throw { reason: "unreachable" }; }
        const ok = checkUrl(next.href);
        if (!ok) return { readable: false, reason: "redirect", url: url.href };
        url = ok;
        continue;
      }
      if (r.status === 401 || r.status === 403 || r.status === 429)
        return { readable: false, reason: "blocked", url: url.href };
      if (r.status >= 400) return { readable: false, reason: "http_" + r.status, url: url.href };
      const type = (r.headers.get("content-type") || "").toLowerCase();
      if (pdf) {   // a PDF of a journal site (07.12.2026): its bytes, at most maxBytes
        if (type && !/pdf|octet-stream/.test(type)) return { readable: false, reason: "not_pdf", url: url.href };
        const bytes = await readBytes(r, maxBytes);
        return { readable: true, bytes, url: url.href };
      }
      if (type.includes("pdf")) return { readable: false, reason: "pdf", url: url.href };
      if (type && !/text\/html|application\/xhtml|text\/plain/.test(type))
        return { readable: false, reason: "not_html", url: url.href };
      const html = await readLimited(r, type, maxBytes);
      return { readable: true, html, url: url.href };
    }
    return { readable: false, reason: "redirect", url: target.href };
  } finally {
    clearTimeout(timer);
  }
}

async function readBytes(r, maxBytes) {
  if (!r.body || !r.body.getReader) return new Uint8Array(await r.arrayBuffer()).slice(0, maxBytes);
  const reader = r.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    if (got >= maxBytes) { try { await reader.cancel(); } catch (e) {} break; }
  }
  const out = new Uint8Array(Math.min(got, maxBytes));
  let k = 0;
  for (const p of parts) { const take = Math.min(p.byteLength, out.length - k); out.set(p.subarray(0, take), k); k += take; if (k >= out.length) break; }
  return out;
}

async function readLimited(r, type, maxBytes = MAX_BYTES) {
  const m = /charset=([\w-]+)/.exec(type);
  let dec;
  try { dec = new TextDecoder(m ? m[1] : "utf-8"); } catch (e) { dec = new TextDecoder("utf-8"); }
  if (!r.body || !r.body.getReader) return (await r.text()).slice(0, maxBytes);
  const reader = r.body.getReader();
  let out = "", got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    out += dec.decode(value, { stream: true });
    if (got >= maxBytes) { try { await reader.cancel(); } catch (e) {} break; }
  }
  return out;
}

// ---------- page parsing ----------

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
              rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", euro: "€", pound: "£",
              eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", ccedil: "ç", szlig: "ß" };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }
    const v = ENT[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// whitespace: only runs and "odd" spaces are replaced, single ones are not (replacing every
// space with a space took a third of the parsing time)
export function htmlToText(html) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr|section|article|td|th|dd|dt|header|footer|ul|ol|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  s = decodeEntities(s);
  return s.replace(/[ \t\f\v\r ]{2,}|[\t\f\v\r ]/g, " ").replace(/ +\n[ \n]*|\n[ \n]+/g, "\n").trim();
}

// a short quote around the match: from the start of the sentence to its end, at most 170 characters
function quoteAt(text, index, length) {
  let a = index, b = index + length;
  const lim = 170;
  while (a > 0 && index - a < 90 && !/[.!?\n]/.test(text[a - 1])) a--;
  while (b < text.length && b - index < 120 && !/[.!?\n]/.test(text[b])) b++;
  if (b < text.length && /[.!?]/.test(text[b])) b++;
  // do not start or cut the quote in the middle of a word
  if (a > 0 && !/[.!?\n]/.test(text[a - 1])) { const sp = text.indexOf(" ", a); if (sp !== -1 && sp < index) a = sp + 1; }
  if (b < text.length && !/[.!?\n]/.test(text[b - 1])) { const sp = text.lastIndexOf(" ", b); if (sp > index + length) b = sp; }
  let q = text.slice(a, b).replace(/\s+/g, " ").trim();
  if (q.length > lim) q = q.slice(0, lim - 1).trimEnd() + "…";
  else if (b < text.length && !/[.!?\n]/.test(text[b - 1]) && text[b] !== "\n") q += "…";
  if (a > 0 && !/[.!?\n]/.test(text[a - 1])) q = "…" + q;
  return q;
}

function find(text, re) {
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length, match: m[0] } : null;
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";

const RULES = [
  // 7. peer review
  { q: 7, kind: "flag", note: "Promises a very fast decision",
    re: /\b(?:acceptance|accepted|notification|decision|review(?:ed)?|response|reply)\b[^.\n]{0,60}?\bwithin\s+(?:24|48|72|one|two|three|1|2|3)\s*-?\s*(?:hours?|hrs?|(?:business|working)\s+days?|days?)\b/i },
  { q: 7, kind: "flag", note: "Says every submission will be accepted",
    re: /\b(?:all|every)\s+(?:submitted\s+|received\s+)?(?:abstracts?|papers?|submissions?|manuscripts?)\s+(?:will\s+be|are|get)\s+accepted\b|\b(?:guaranteed|100\s*%)\s+acceptance\b|\bacceptance\s+(?:is\s+)?guaranteed\b/i },
  { q: 7, kind: "ok", note: "Says when decisions are sent",
    re: new RegExp("\\b(?:notification|notifications|decisions?)\\s+(?:of\\s+(?:acceptance|decisions?|results)\\s*)?(?:will\\s+be\\s+(?:sent|made|communicated)\\s+)?(?:by|on|:|–|-)\\s*(?:\\d{1,2}(?:st|nd|rd|th)?\\s+" + MONTH + "|" + MONTH + "\\s+\\d{1,2}\\b|\\d{1,2}[./]\\d{1,2}[./]\\d{2,4})", "i") },
  // 8. money
  { q: 8, kind: "flag", note: "Asks to pay within hours or a few days",
    re: /\bpay(?:ment)?\b[^.\n]{0,50}?\bwithin\s+(?:24|48|72|one|two|three|1|2|3)\s*-?\s*(?:hours?|hrs?|days?)\b/i },
  // "Register now to secure your place" is also used by genuine conferences: not a sign
  { q: 8, kind: "flag", note: "Pushes you to register quickly",
    re: /\b(?:limited|few)\s+(?:seats|slots|places|spots)\s+(?:left|remaining|available)\b|\bonly\s+\d+\s+(?:seats|slots|places|spots)\s+(?:left|remaining)\b|\b(?:register|pay)\s+(?:now|today|immediately)\s+to\s+(?:guarantee|confirm)\s+(?:your\s+)?(?:acceptance|publication|presentation)\b/i },
  { q: 8, kind: "ok", note: "States fees, with different rates for students or members",
    re: /\b(?:students?|phd|doctoral|early[- ]career|members?|non[- ]members?)\b[^.\n]{0,60}?(?:€|£|\$|\beur\b|\beuros?\b|\busd\b|\bgbp\b|\bchf\b)\s?\d|(?:€|£|\$)\s?\d[\d.,]*[^.\n]{0,50}?\b(?:students?|members?)\b/i },
  { q: 8, kind: "ok", note: "States the fee up front",
    re: /\b(?:registration|conference|participation|attendance|workshop|congress|delegate)\s+fees?\b[^.\n]{0,80}?(?:€|£|\$|\beur\b|\beuros?\b|\busd\b|\bgbp\b|\bchf\b|\bsek\b|\bnok\b|\bdkk\b|\bpln\b|\bczk\b)\s?\d|(?:€|£|\$)\s?\d[\d.,]*[^.\n]{0,40}?\bregistration\b/i },
  { q: 8, kind: "ok", note: "Says there is no fee",
    re: /\bno\s+(?:registration\s+|conference\s+|participation\s+|attendance\s+)?fees?\b|\b(?:registration|participation|attendance)\s+is\s+free\b|\bfree\s+of\s+charge\b|\bfree\s+(?:to\s+attend|registration|admission)\b/i },
  // 9. publication
  { q: 9, kind: "flag", note: "Guarantees publication",
    re: /\b(?:guaranteed|assured)\s+publication\b|\bpublication\s+(?:is\s+)?(?:guaranteed|assured)\b|\bpublication\s+guarantee\b/i },
  { q: 9, kind: "flag", note: "Promises indexing (worth confirming in Scopus or Web of Science yourself)",
    re: /\b(?:scopus|web\s+of\s+science|\bwos\b|\bisi\b|thomson\s+reuters|ei\s+compendex|google\s+scholar)\b[^.\n]{0,40}?\bindex(?:ed|ing)?\b|\bindex(?:ed|ing)\s+(?:in|by|on)\s+(?:scopus|web\s+of\s+science|wos|isi|ei\s+compendex|google\s+scholar)\b/i },
  // a number like "Impact Factor 1.2" for a journal is ordinary journal information, not a promise
  { q: 9, kind: "flag", note: "Talks up impact factors",
    re: /\bhigh(?:ly)?[- ]impact(?:[- ]factor)?\s+journals?\b|\bjournals?\s+with\s+(?:a\s+)?(?:high\s+|good\s+)?impact\s+factors?\b/i },
  // 7. who decides
  { q: 7, kind: "ok", note: "Says who selects the submissions",
    re: /\b(?:abstracts?|proposals?|papers?|submissions?|panels?|applications?)\s+(?:will\s+be\s+|are\s+|is\s+)?(?:peer[- ])?(?:reviewed|selected|evaluated|assessed|refereed|chosen)\s+by\s+(?:the\s+|a\s+|an\s+)?[^.\n]{0,60}?\b(?:committee|board|convenors?|conveners?|organi[sz]ers|chairs?|editors?|jury|reviewers|referees)\b|\b(?:programme|program|scientific|selection|review|organi[sz]ing)\s+committee\s+will\s+(?:review|select|evaluate|assess|decide)\b/i },
  // 10. where
  { q: 10, kind: "ok", note: "Names the venue",
    re: /\b(?:[Vv]enue|[Ll]ocation|[Hh]eld\s+at|[Tt]akes?\s+place\s+(?:at|in)|[Hh]osted\s+(?:at|by))\b[^.\n]{0,80}?\b(?:Universit\S*|Institut\S*|College|Faculty|School|Campus|Centre|Center|Museum|Library|Academy|Hall)\b/ },
  // hints: what to check yourself (they do not answer a question)
  { q: 1, kind: "info", note: "Names the organiser: check that their own website lists the event",
    re: /\b(?:[Oo]rgani[sz]ed|[Cc]o-organi[sz]ed|[Hh]osted|[Cc]onvened)\s+(?:jointly\s+)?by\s+(?:the\s+)?[A-Z]/ },
  { q: 3, kind: "info", note: "Lists a committee: look two or three members up and see whether they mention the event",
    re: /\b(?:programme|program|scientific|organi[sz]ing|steering|advisory|academic|review|selection)\s+committee\b/i },
  { q: 4, kind: "info", note: "Mentions earlier meetings: check that their programmes are online",
    re: /\b(?:[2-9]|[1-9]\d{1,2})(?:st|nd|rd|th)\s+(?:annual\s+|biennial\s+|international\s+|world\s+|general\s+)*(?:congress|conference|meeting|workshop|symposium|convention|colloquium|summer\s+school)\b|\b(?:previous|past|earlier)\s+(?:conferences|congresses|meetings|editions|workshops|symposia)\b/i },
  { q: 9, kind: "ok", note: "Names a publisher you can look up",
    re: /\b(?:Springer(?:\s+Nature)?|Routledge|Palgrave(?:\s+Macmillan)?|Cambridge\s+University\s+Press|Oxford\s+University\s+Press|Taylor\s*(?:&|and)\s*Francis|Wiley|Elsevier|De\s+Gruyter|Brill|Edward\s+Elgar|SAGE\s+Publications|Bloomsbury|(?:[A-Z][a-z]+\s+){1,3}University\s+Press|University\s+of\s+[A-Z][a-z]+\s+Press)\b/ },
];

const FIELDS = [
  ["medicine", /\b(?:medicine|medical|clinical|nursing|pharmac[a-z]*|dentistry|health\s+sciences?)\b/i],
  ["engineering", /\b(?:engineering|mechanical|electrical|civil\s+engineering)\b/i],
  ["computing", /\b(?:computer\s+science|computing|artificial\s+intelligence|information\s+technology|software\s+engineering)\b/i],
  ["business", /\b(?:business\s+(?:administration|studies|management)|management\s+science|marketing|finance|accounting)\b/i],
  ["education", /\b(?:educational\s+(?:sciences?|research|studies)|education\s+(?:sciences?|research|studies)|pedagogy)\b/i],
  ["social sciences", /\b(?:social\s+sciences?|sociology|psychology|political\s+science)\b/i],
  ["humanities", /\b(?:humanities|philosophy|literature|linguistics)\b/i],
  ["natural sciences", /\b(?:physics|chemistry|biology|mathematics|geology)\b/i],
  ["agriculture and environment", /\b(?:agricultur[a-z]*|environmental\s+science|ecology|forestry)\b/i],
  ["law", /\b(?:law|legal\s+studies)\b/i],
  ["tourism", /\b(?:tourism|hospitality)\b/i],
];

const GENERIC_LOCAL = /^(?:info|contact|office|admin|secretariat|secretary|conference|conferences|conf|registration|register|support|hello|enquiries|inquiries|submissions?|papers?|cfp|events?|mail|noreply|no-reply|webmaster|editor|editorial|program|programme)$/i;
const FREEMAIL = /(?:^|\.)(?:gmail|googlemail|yahoo|hotmail|outlook|live|aol|icloud|163|126|qq|mail\.ru|yandex|proton(?:mail)?)\.[a-z.]+$|^(?:mail\.ru|yandex\.ru)$/i;
const ACADEMIC = /(?:\.edu|\.ac\.[a-z]{2}|\.edu\.[a-z]{2}|\.gov|\.gouv\.fr)$|(?:^|[.-])(?:uni|univ|university|universit[a-z]*|hochschule|college|cnrs|inserm|mpg|csic|cnr)(?:[.-]|$)/i;

const isLocalCh = c => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
  c === 46 || c === 95 || c === 37 || c === 43 || c === 45;              // 0-9 A-Z a-z . _ % + -
const isHostCh = c => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 46 || c === 45;
const MAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

function findEmails(src, out) {
  let i = src.indexOf("@");
  while (i !== -1 && out.size < 30) {
    let a = i, b = i + 1;
    while (a > 0 && i - a < 64 && isLocalCh(src.charCodeAt(a - 1))) a--;
    while (b < src.length && b - i < 255 && isHostCh(src.charCodeAt(b))) b++;
    const cand = src.slice(a, b).replace(/[.-]+$/, "");
    if (MAIL_RE.test(cand)) out.add(cand.toLowerCase());
    i = src.indexOf("@", i + 1);
  }
}

// ---------- one series more often than once a year; many different numbered conferences ----------
// "7th International Conference on Neonatology - Sep 24, 2026", "8th ... - Feb 25, 2027": two meetings
// of one series five months apart. A change of city is not a sign (IPSA holds each congress in a new
// city); the sign is the frequency: associations meet once a year or less often.
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const MON_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[.]?";
const DATE_RE = new RegExp("\\b" + MON_RE + "\\s+(\\d{1,2})(?:\\s*[-–]\\s*\\d{1,2})?,?\\s+(20\\d\\d)\\b|\\b(\\d{1,2})(?:\\s*[-–]\\s*\\d{1,2})?\\s+" + MON_RE + ",?\\s+(20\\d\\d)\\b", "gi");
const NUMBERED = /\b(\d{1,3})\s?(st|nd|rd|th)\s+((?:[A-Z][A-Za-z&'’\-]*\s+){0,6}(?:Conference|Congress|Summit|Symposium|Meeting|Workshop|Forum|Colloquium)(?:\s+(?:on|of|for)\s+[A-Za-z&'’,\- ]{3,90})?)/g;
const SERIES_STOP = /\b(international|world|global|annual|euro|european|asia|pacific|middle|east|africa|america|american|the|joint|biennial)\b/g;
const BOUNDARY = new Set(["took", "upcoming", "when", "where", "register", "submit", "add", "share", "opens",
  "call", "abstract", "abstracts", "registration", "venue", "date", "dates", "location", "read", "more", "view",
  "details", "deadline", "program", "programme", "speakers", "home", "conference", "congress"]);
// title without the page's trailing words ("Took place", "When"...) and the series key (topic without "International", years, number)
function seriesName(raw) {
  const tt = raw.replace(/\s+/g, " ").trim();
  const on = tt.match(/^(.*?\b(?:Conference|Congress|Summit|Symposium|Meeting|Workshop|Forum|Colloquium))\s+(on|of|for)\s+(.+)$/);
  if (!on) return { name: tt, key: tt.toLowerCase().replace(/\b20\d\d\b/g, "").replace(SERIES_STOP, "").replace(/[^a-z& ]/g, " ").replace(/\s+/g, " ").trim() };
  const keep = [];
  for (const w of on[3].split(" ")) {
    if (BOUNDARY.has(w.replace(/[^A-Za-z]/g, "").toLowerCase())) break;
    if (/^[A-Z&]/.test(w) || /^(and|of|in|for|the|&|on)$/.test(w)) keep.push(w); else break;
  }
  while (keep.length && /^(and|of|in|for|the|&|on)$/.test(keep[keep.length - 1])) keep.pop();
  const topic = keep.join(" ").replace(/,$/, "");
  const key = topic.toLowerCase().replace(/\b20\d\d\b/g, "").replace(SERIES_STOP, "").replace(/[^a-z& ]/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 6).join(" ");
  return { name: on[1] + " " + on[2] + " " + topic, key };
}
function dateNear(text, a, b) {   // nearest date: up to 40 characters after the title or up to 25 before it
  const off = Math.max(0, a - 25), win = text.slice(off, Math.min(text.length, b + 40));
  let best = null, m;
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(win))) {
    const mon = MON[(m[1] || m[5]).slice(0, 3).toLowerCase()], day = +(m[2] || m[4]), yr = +(m[3] || m[6]);
    const pos = off + m.index, dist = pos >= b ? pos - b : Math.abs(a - (pos + m[0].length));
    if (!best || dist < best.dist) best = { t: Date.UTC(yr, mon, day), dist, s: m[0].replace(/\s+/g, " ") };
  }
  return best;
}
// 8. words of a commercial event package (07.12.2026): three or more on one page. Found on 10 organisers, checked on
// 9 others never looked at: 23 -> 36 of 54 pages flagged; real pages 4 of 469 as before (none of 24 big medical,
// science and engineering congresses). "webinar" was left out: it is common on real pages
const SHOP = [["book your seat", /\bbook your seat\b/i], ["reserve your slot", /\breserve your (?:slot|seat|spot)\b/i],
  ["buy tickets", /\bbuy tickets?\b/i], ["premium speakers", /\bpremium speakers?\b/i],
  ["young investigators forum", /\byoung (?:investigators?|researchers?|scientists?) forum\b/i],
  ["best poster award", /\bbest poster (?:session|award|presentation)\b/i], ["e-posters", /\be-?posters?\b/i],
  ["download brochure", /\bdownload (?:the )?brochure\b/i], ["floor plan", /\bfloor plan\b/i],
  ["student sphere", /\bstudent sphere\b/i], ["media partners", /\bmedia partners?\b/i], ["exhibitor", /\bexhibitors?\b/i],
  ["sponsorship packages", /\bsponsorship (?:opportunities|packages?)\b/i],
  ["best speaker award", /\b(?:best|outstanding) (?:speaker|presenter|oral presentation) award\b/i],
  ["group registration", /\bgroup registration\b/i], ["accommodation booking", /\baccommodation (?:booking|registration)\b/i],
  ["invitation letter", /\bvisa (?:invitation|support) letter\b|\binvitation letter\b/i],
  ["testimonials", /\btestimonials?\b/i], ["speaker registration", /\bspeakers? registration\b/i],
  ["delegate registration", /\bdelegates? registration\b/i]];
const SELL = [["listener", /\blisteners?\b/i], ["speaker registration", /\bspeakers?\s+registration\b/i],
  ["delegate registration", /\bdelegates?\s+registration\b/i], ["Young Research Forum", /\byoung\s+research(?:ers?)?\s+forum\b/i],
  ["virtual presentation", /\bvirtual\s+presentation\b|\be-?poster\b/i], ["poster registration", /\bposter\s+(?:registration|presenter)\b/i]];
// only "until the conference starts": for journals "no deadline, we read submissions year-round" is normal
const NO_DEADLINE = /\bany\s*time\s+before\s+the\s+(?:start|beginning)\s+of\s+the\s+(?:conference|event|congress|meeting)\b|\bany\s*time\s+before\s+the\s+(?:conference|event|congress)\s+(?:starts|begins)\b/i;
const ALERT_SITES = /\b(?:conference\s*alerts?|10\s?times|all\s*conference\s*alerts?|international\s+conference\s+alerts|researchbib|events?\s*notification|kind\s*congress|conference\s*index|conferencealerts|allconferencealert|conference\s+in\s+europe|clocate|conference\s*lists?)\b/gi;
// start of a sentence in any case ("Organised by..." at the start of a sentence), "University" capitalised
const UNI_PARTNER = /\b(?:[Ii]n\s+(?:collaboration|partnership|cooperation)\s+with|[Cc]o-?organi[sz]ed\s+(?:by|with)|[Hh]osted\s+by|[Oo]rgani[sz]ed\s+by|[Ss]upported\s+by|[Pp]artner(?:ed)?\s+(?:with|university))\b[^.\n]{0,80}?\b(?:Universit\S*|Institute|College|Academy|School)\b/;

// 8. support to attend: travel grants, bursaries, fee waivers, money for childcare
// only as an offer with conditions (amount, application, deadline, "available", "up to"); not in a
// biography ("recipient of ... travel awards") and not in a refusal ("no travel grants are available").
// In the 01.12 samples: 0 of 315 pages on predatory sites, about one in six on genuine ones
const SUPPORT = /\b(?:travel\s+(?:grants?|awards?|bursar(?:y|ies)|fellowships?|stipends?|subsid(?:y|ies)|scholarships?|support|funding)|burs(?:ary|aries)|(?:fee|registration)\s+waivers?|childcare\s+(?:grants?|support|funding|bursar(?:y|ies))|carers?['’]?\s+(?:grants?|bursar(?:y|ies))|presenter['’]?s?\s+fellowships?|stipends?|scholarships?)\b/gi;
const SUPPORT_IF = /(?:€|£|\$|\b(?:eur|euros?|usd|gbp|chf)\b)\s?\d|\d\s?(?:€|\b(?:eur|euros?|usd|gbp|chf)\b)|\bappl(?:y|ication|ications|icants?)\b|\bavailable\b|\boffer(?:s|ed)?\b|\bwill\s+be\s+(?:awarded|provided|offered|given|granted)\b|\bcover(?:s|ing)?\b|\bup\s+to\b|\bdeadline\b|\bwaive[sd]?\b/i;
// not an offer: a biography, a refusal, a warning about scammers ("external companies attempting to
// offer accommodation and travel support» – UACES)
const SUPPORT_NOT = /\b(?:recipient|received|receiving|awarded|won|winner|holder|no|not|cannot|unable|unfortunately|attempt(?:s|ing)?|scams?|fraud\w*|beware|bogus|unsolicited|third[- ]party)\b[^.!?\n]{0,60}$/i;
function supportOffer(text) {
  SUPPORT.lastIndex = 0;
  let m, n = 0;
  while ((m = SUPPORT.exec(text)) && n++ < 40) {
    const before = text.slice(Math.max(0, m.index - 70), m.index);
    if (SUPPORT_NOT.test(before)) continue;
    // the condition is in the same sentence: up to 60 characters before and up to 120 after
    let a = m.index, b = m.index + m[0].length;
    while (a > 0 && m.index - a < 60 && !/[.!?\n]/.test(text[a - 1])) a--;
    while (b < text.length && b - m.index < 120 && !/[.!?\n]/.test(text[b])) b++;
    const phrase = text.slice(a, b);
    if (SUPPORT_IF.test(phrase.replace(m[0], " "))) return { index: m.index, length: m[0].length, match: m[0] };
  }
  return null;
}

export function numberedSeries(text) {
  const eds = new Map();
  let m;
  NUMBERED.lastIndex = 0;
  while ((m = NUMBERED.exec(text)) && eds.size < 60) {
    const n = +m[1];
    if (n < 1 || n > 150) continue;
    const { name, key } = seriesName(m[3]);
    if (key.length < 4) continue;
    const arr = eds.get(key) || [];
    eds.set(key, arr);
    if (arr.some(e => e.n === n)) continue;
    const d = dateNear(text, m.index, m.index + m[0].length);
    arr.push({ n, ord: m[1] + m[2], name, t: d ? d.t : null, date: d ? d.s : "" });
  }
  return eds;
}
export function tooOften(eds) {
  for (const [, arr0] of eds) {
    const arr = arr0.filter(e => e.t !== null).sort((x, y) => x.n - y.n);
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j], days = (b.t - a.t) / 864e5;
      if (days > 0 && days / (b.n - a.n) < 300) return { a, b, days: Math.round(days) };   // more often than once in 10 months
    }
  }
  return null;
}

// home page: seven or more unrelated fields and a conference catalogue menu ("Upcoming conferences",
// "Conferences by city"). In the 01.12 sample: 4 of 4 predatory home pages, 0 of 123 genuine ones
// (Springer lists seven fields but has no conference menu)
const CATALOG = /\b(?:upcoming|browse|all|past|future)\s+(?:conferences|congresses)\b|\bconferences\s+by\s+(?:category|city|country|subject|month|location|topic)\b/i;
export function homeSignal(html, host) {
  const text = htmlToText(html).slice(0, 30000);
  const menu = CATALOG.exec(text);
  if (!menu) return null;
  const fields = FIELDS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (fields.length < 7) return null;
  return { q: 10, kind: "flag", note: "The website’s home page is a catalogue of conferences across many unrelated fields",
           quote: "", detail: host + ": “" + menu[0].replace(/\s+/g, " ") + "”; fields mentioned: " + fields.join(", ") + "." };
}

export function analyse(html, pageUrl, opts = {}) {
  const tm = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html);
  const title = tm ? decodeEntities(tm[1]).replace(/\s+/g, " ").trim() : "";
  const text = htmlToText(html).slice(0, 60000);   // 60k characters of text (a call page is usually up to 30k): parsing takes up to ~6 ms
  if (text.length < 300) {
    return { readable: false, reason: /<script\b/i.test(html) ? "script_only" : "little_text", title, signals: [] };
  }
  const signals = [];
  // quote = words from the page (shown in quotation marks), detail = our explanation (no quotation marks)
  const add = (q, kind, note, hit, detail) => {
    let quote = hit ? quoteAt(text, hit.index, hit.length) : "";
    if (quote && quote.replace(/…/g, "").trim().length <= hit.length + 12) quote = "";  // just a name, no sentence
    signals.push({ q, kind, note, quote, detail: detail || "" });
  };

  for (const r of RULES) {
    if (signals.some(s => s.q === r.q && s.note === r.note)) continue;
    const hit = find(text, r.re);
    if (hit) add(r.q, r.kind, r.note, hit);
  }

  // 5. topic: how many unrelated fields are named on the page
  const fields = FIELDS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (fields.length >= 7)
    add(5, "flag", "Topics run across many unrelated fields", null,
        "fields mentioned on the page: " + fields.join(", ") + ".");
  else if (fields.length && fields.length <= 2)
    add(5, "ok", fields.length === 1 ? "Stays within one field" : "Stays within one or two fields", null,
        "fields mentioned on the page: " + fields.join(", ") + ".");

  // 10. one page, many different "international conferences"
  const confs = new Set();
  const reConf = /\bInternational\s+Conference\s+on\s+([A-Z][A-Za-z&'\- ]{3,80})/g;  // up to a comma or full stop
  let m;
  while ((m = reConf.exec(text)) && confs.size < 50)
    confs.add(m[1].trim().split(/\s+/).slice(0, 4).join(" ").toLowerCase());
  const eds = numberedSeries(text);
  if (confs.size >= 5)
    add(10, "flag", "The page lists many different conferences", null,
        confs.size + " different “International Conference on …” titles, e.g. " +
        [...confs].slice(0, 3).map(s => "“" + s + "”").join(", ") + ".");
  else if (eds.size >= 5)
    add(10, "flag", "The page lists many different conferences", null,
        eds.size + " different numbered conferences, e.g. " +
        [...eds.values()].slice(0, 3).map(a => "“" + a[0].name + "”").join(", ") + ".");
  // 10. the same conference more often than once a year
  const often = tooOften(eds);
  if (often) {
    const months = Math.max(1, Math.round(often.days / 30.4));
    add(10, "flag", "Holds the same conference more than once a year", null,
        often.a.ord + " “" + often.a.name + "” on " + often.a.date + ", " + often.b.ord + " on " + often.b.date +
        (often.b.n - often.a.n === 1 ? " – " + months + (months === 1 ? " month" : " months") + " apart." : "."));
  }

  const host = (() => { try { return new URL(pageUrl).hostname.replace(/^www\./, ""); } catch (e) { return ""; } })();
  // 1. the page is on a university or institute website
  if (ACADEMIC.test(host)) add(1, "ok", "The page is on a university or research institute website", null, host);

  // 8. selling places: "speaker registration", "listener", Young Research Forum... (OMICS and WASET
  // catalogues). A single "Speaker registration" also appears on genuine sites (the speakers' registration deadline),
  // so at least two kinds of such registration are needed, one of them speaker or listener
  const cats = SELL.filter(([, re]) => re.test(text)).map(([name]) => name);
  if ((cats.includes("listener") || cats.includes("speaker registration")) && cats.length >= 2)
    add(8, "flag", "Sells places to speak or to listen", null, "registration types on the page: " + cats.join(", ") + ".");
  // 8. sold like a commercial event package: three or more words of SHOP (07.12.2026)
  const shop = SHOP.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (shop.length >= 3)
    add(8, "flag", "Sold like a commercial event package", null, "words on the page: " + shop.slice(0, 5).join(", ") + ".");
  // 7. submissions accepted right up to the start, with no deadline
  const noDl = find(text, NO_DEADLINE);
  if (noDl) add(7, "flag", "Takes submissions until the event starts, with no deadline", noDl);
  // 6. advertising through announcement-listing sites ("Media Partners": Conference Alerts, 10times...)
  const mp = text.search(/\bmedia\s+partners?\b/i);
  if (mp >= 0) {
    const own = host.split(".")[0].replace(/-/g, "");
    const names = [...new Set((text.slice(mp, mp + 700).match(ALERT_SITES) || []).map(x => x.replace(/\s+/g, " ").trim()))]
      .filter(x => !x.toLowerCase().replace(/\s/g, "").includes(own));
    if (names.length) add(6, "flag", "Lists conference-alert websites as its media partners", null, names.slice(0, 4).join(", ") + ".");
  }
  // 1. a university or institute is the host or a partner (by their own account: on a university site this is worth
  // checking, so the sign is "weak": on its own it does not give a green result)
  const uni = find(text, UNI_PARTNER);
  if (uni) { add(1, "ok", "Names a university or institute as host or partner", uni); signals[signals.length - 1].weak = true; }

  // 8. support to attend (question 8 shows up to two good signs: the fee and the support)
  const sup = supportOffer(text);
  if (sup) add(8, "ok", "Offers travel grants, bursaries or fee waivers", sup);

  // 2. can you write to a person
  // addresses are searched from each "@" (a regular expression over the whole page is too slow for
  // Cloudflare's 10 ms limit): in the text and in mailto: links
  const emails = new Set();
  findEmails(text, emails);
  let k = html.indexOf("mailto:");
  while (k !== -1 && emails.size < 30) { findEmails(html.slice(k + 7, k + 7 + 200), emails); k = html.indexOf("mailto:", k + 7); }
  const list = [...emails].filter(e => !/\.(?:png|jpe?g|gif|svg|webp)$/.test(e));
  const named = list.find(e => {
    const [local, domain] = e.split("@");
    if (FREEMAIL.test(domain)) return false;
    // a university or institute address, personal or departmental (as in the question: "personal or
    // department email"); on other domains only one that looks like a name (anna.smith@...)
    if (ACADEMIC.test(domain)) return true;
    return !GENERIC_LOCAL.test(local) && /[a-z]{2,}[._-][a-z]{2,}/.test(local);
  });
  // a message form: a text field and a "contact"/"message" form (Contact Form 7 = wpcf7);
  // a Google Forms link is usually an application form; site search and comments are not a way to get in touch
  const hasForm = /<textarea\b/i.test(html) && /<form\b[^>]*(?:contact|enquir|inquir|wpcf7|message)[^>]*>/i.test(html);
  if (named) add(2, "ok", "Gives a contact email address", null, named);
  else if (!list.length && hasForm) add(2, "flag", "No email address on the page – only a web form", null, "");

  // keep one sign per question: "worth checking" matters more than "a good sign"
  const byQ = new Map();
  for (const s of signals) {
    const prev = byQ.get(s.q);
    if (!prev) byQ.set(s.q, [s]);
    else prev.push(s);
  }
  const out = [];
  for (const [q, arr] of byQ) {
    const flags = arr.filter(s => s.kind === "flag"), oks = arr.filter(s => s.kind === "ok");
    out.push(...(flags.length ? flags.slice(0, 2) : oks.slice(0, q === 8 ? 2 : 1)));
    if (opts.info) out.push(...arr.filter(s => s.kind === "info").slice(0, 1));
  }
  out.sort((a, b) => a.q - b.q);
  return { readable: true, title, signals: out };
}
