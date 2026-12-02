// Still Open: проверка страницы конференции по красным флажкам (страница Red flags).
//
// Сайт – статические файлы из docs/. Этот Worker вызывается только для /api/*
// (wrangler.jsonc: assets.run_worker_first). POST /api/check {url, token} скачивает
// страницу и ищет на ней признаки к 10 вопросам со страницы Red flags. Отдаёт только
// найденные признаки с короткими цитатами – не текст страницы, поэтому как «прокси»
// для скачивания он бесполезен. Ничего не хранит.
//
// Защита от злоупотреблений:
//   – только POST с нашего сайта (заголовок Origin);
//   – капча Cloudflare Turnstile, если задан секрет TURNSTILE_SECRET
//     (Cloudflare → Workers → stillopen-site → Settings → Variables and Secrets);
//   – только http(s), без IP-адресов, логинов в адресе и нестандартных портов;
//   – до 5 переадресаций, каждая проверяется; 8 секунд на всё; не больше 300 КБ страницы.
//
// Формулировки – только «что найдено на странице», без оценки события: решение за читателем.
//
// С 02.12 тот же Worker отвечает и на /api/digest/* (worker/digest.js): рассылка «Email digest»
// и календарь дедлайнов с фильтрами.
//
// Признак: {q, kind, note, quote, detail}. kind: flag – «стоит присмотреться», ok – «обычно
// хороший знак», info (с 01.12, только если страница прислала v: 2) – не ответ, а что проверить
// самому («назван комитет – найдите двух-трёх участников»).

import { handleDigest, runDigestCron } from "./digest.js";  // рассылка и календарь с фильтрами (02.12)

const SITE_ORIGINS = ["https://stillopen.org", "https://www.stillopen.org"];
const MAX_BYTES = 300 * 1024;   // разбор 300 КБ – около 6 мс процессора (лимит Free – 10 мс)
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 5;
const UA = "Mozilla/5.0 (compatible; StillOpenCheck/1.0; +https://stillopen.org/guide)";
// главная страница сайта (признак вопроса 10): отдельный запрос параллельно со страницей
// призыва, своё время и меньший объём – разбор главной 0,5–2 мс процессора
const HOME_TIMEOUT_MS = 4000;
const HOME_MAX_BYTES = 150 * 1024;
// главная этих сайтов – не организатор: конструкторы, соцсети, системы подачи, платформы событий
const PLATFORM = /(?:^|\.)(?:google\.com|wordpress\.com|blogspot\.com|wixsite\.com|github\.io|medium\.com|substack\.com|eventbrite\.[a-z.]+|meetup\.com|linkedin\.com|facebook\.com|x\.com|twitter\.com|instagram\.com|youtube\.com|easychair\.org|conftool\.(?:net|org|pro)|openreview\.net|softconf\.com|indico\.[a-z.]+|sciencesconf\.org|researchgate\.net|academia\.edu|forms\.gle|jotform\.com|typeform\.com|zoom\.us|dropbox\.com|notion\.site|canva\.site|weebly\.com|squarespace\.com|h-net\.org|calenda\.org|philevents\.org|inomics\.com|conference-service\.com)$/i;

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/check") return handleCheck(request, env);
    if (pathname.startsWith("/api/digest/")) return handleDigest(request, env);
    // прочие /api/* и всё, чему не нашлось файла, – как раньше (страница 404 статического сайта)
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
  },
  // сводки по расписанию (wrangler.jsonc: triggers.crons); без базы и ключа Resend – ничего не делает
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDigestCron(env));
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

  // главная того же сайта – сразу, параллельно (если страница не сама главная)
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

  const result = analyse(page.html, page.url, { info: Number(body && body.v) >= 2 });
  // 10. главная сайта – каталог конференций по многим далёким областям (WASET, OMICS-бренды);
  // только если страница прочиталась, на ней самой вопрос 10 ещё не отмечен и это не главная
  const final = new URL(page.url);
  if (result.readable && wantHome(final) && !result.signals.some(s => s.q === 10 && s.kind === "flag")) {
    if (final.hostname !== target.hostname)   // переадресация на другой сайт – главная того сайта
      homeP = fetchPage(homeOf(final), fetchImpl, HOME_TIMEOUT_MS, HOME_MAX_BYTES).catch(() => null);
    const home = homeP ? await homeP : null;
    const sig = home && home.readable && new URL(home.url).hostname === final.hostname ? homeSignal(home.html, final.hostname) : null;
    if (sig) { result.signals.push(sig); result.signals.sort((a, b) => a.q - b.q); }
  }
  return json({ ok: true, readable: result.readable, reason: result.reason || null, url: page.url,
                host: new URL(page.url).hostname, title: result.title, signals: result.signals });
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

// адрес: только http(s), имя хоста (не IP), порт по умолчанию, без логина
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

async function fetchPage(target, fetchImpl, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES) {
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

// ---------- разбор страницы ----------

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

// пробелы: заменяются только серии и «странные» пробелы, одиночные – нет (замена каждого
// пробела на пробел занимала треть времени разбора)
export function htmlToText(html) {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr|section|article|td|th|dd|dt|header|footer|ul|ol|table)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  s = decodeEntities(s);
  return s.replace(/[ \t\f\v\r ]{2,}|[\t\f\v\r ]/g, " ").replace(/ +\n[ \n]*|\n[ \n]+/g, "\n").trim();
}

// короткая цитата вокруг найденного места: от начала фразы до её конца, не длиннее 170 знаков
function quoteAt(text, index, length) {
  let a = index, b = index + length;
  const lim = 170;
  while (a > 0 && index - a < 90 && !/[.!?\n]/.test(text[a - 1])) a--;
  while (b < text.length && b - index < 120 && !/[.!?\n]/.test(text[b])) b++;
  if (b < text.length && /[.!?]/.test(text[b])) b++;
  // не начинать и не обрывать цитату посреди слова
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
  // 7. рецензирование
  { q: 7, kind: "flag", note: "Promises a very fast decision",
    re: /\b(?:acceptance|accepted|notification|decision|review(?:ed)?|response|reply)\b[^.\n]{0,60}?\bwithin\s+(?:24|48|72|one|two|three|1|2|3)\s*-?\s*(?:hours?|hrs?|(?:business|working)\s+days?|days?)\b/i },
  { q: 7, kind: "flag", note: "Says every submission will be accepted",
    re: /\b(?:all|every)\s+(?:submitted\s+|received\s+)?(?:abstracts?|papers?|submissions?|manuscripts?)\s+(?:will\s+be|are|get)\s+accepted\b|\b(?:guaranteed|100\s*%)\s+acceptance\b|\bacceptance\s+(?:is\s+)?guaranteed\b/i },
  { q: 7, kind: "ok", note: "Says when decisions are sent",
    re: new RegExp("\\b(?:notification|notifications|decisions?)\\s+(?:of\\s+(?:acceptance|decisions?|results)\\s*)?(?:will\\s+be\\s+(?:sent|made|communicated)\\s+)?(?:by|on|:|–|-)\\s*(?:\\d{1,2}(?:st|nd|rd|th)?\\s+" + MONTH + "|" + MONTH + "\\s+\\d{1,2}\\b|\\d{1,2}[./]\\d{1,2}[./]\\d{2,4})", "i") },
  // 8. деньги
  { q: 8, kind: "flag", note: "Asks to pay within hours or a few days",
    re: /\bpay(?:ment)?\b[^.\n]{0,50}?\bwithin\s+(?:24|48|72|one|two|three|1|2|3)\s*-?\s*(?:hours?|hrs?|days?)\b/i },
  // «Register now to secure your place» пишут и настоящие конференции – не признак
  { q: 8, kind: "flag", note: "Pushes you to register quickly",
    re: /\b(?:limited|few)\s+(?:seats|slots|places|spots)\s+(?:left|remaining|available)\b|\bonly\s+\d+\s+(?:seats|slots|places|spots)\s+(?:left|remaining)\b|\b(?:register|pay)\s+(?:now|today|immediately)\s+to\s+(?:guarantee|confirm)\s+(?:your\s+)?(?:acceptance|publication|presentation)\b/i },
  { q: 8, kind: "ok", note: "States fees, with different rates for students or members",
    re: /\b(?:students?|phd|doctoral|early[- ]career|members?|non[- ]members?)\b[^.\n]{0,60}?(?:€|£|\$|\beur\b|\beuros?\b|\busd\b|\bgbp\b|\bchf\b)\s?\d|(?:€|£|\$)\s?\d[\d.,]*[^.\n]{0,50}?\b(?:students?|members?)\b/i },
  { q: 8, kind: "ok", note: "States the fee up front",
    re: /\b(?:registration|conference|participation|attendance|workshop|congress|delegate)\s+fees?\b[^.\n]{0,80}?(?:€|£|\$|\beur\b|\beuros?\b|\busd\b|\bgbp\b|\bchf\b|\bsek\b|\bnok\b|\bdkk\b|\bpln\b|\bczk\b)\s?\d|(?:€|£|\$)\s?\d[\d.,]*[^.\n]{0,40}?\bregistration\b/i },
  { q: 8, kind: "ok", note: "Says there is no fee",
    re: /\bno\s+(?:registration\s+|conference\s+|participation\s+|attendance\s+)?fees?\b|\b(?:registration|participation|attendance)\s+is\s+free\b|\bfree\s+of\s+charge\b|\bfree\s+(?:to\s+attend|registration|admission)\b/i },
  // 9. публикация
  { q: 9, kind: "flag", note: "Guarantees publication",
    re: /\b(?:guaranteed|assured)\s+publication\b|\bpublication\s+(?:is\s+)?(?:guaranteed|assured)\b|\bpublication\s+guarantee\b/i },
  { q: 9, kind: "flag", note: "Promises indexing (worth confirming in Scopus or Web of Science yourself)",
    re: /\b(?:scopus|web\s+of\s+science|\bwos\b|\bisi\b|thomson\s+reuters|ei\s+compendex|google\s+scholar)\b[^.\n]{0,40}?\bindex(?:ed|ing)?\b|\bindex(?:ed|ing)\s+(?:in|by|on)\s+(?:scopus|web\s+of\s+science|wos|isi|ei\s+compendex|google\s+scholar)\b/i },
  // число «Impact Factor 1.2» у журнала – обычные сведения о журнале, а не обещание
  { q: 9, kind: "flag", note: "Talks up impact factors",
    re: /\bhigh(?:ly)?[- ]impact(?:[- ]factor)?\s+journals?\b|\bjournals?\s+with\s+(?:a\s+)?(?:high\s+|good\s+)?impact\s+factors?\b/i },
  // 7. кто решает
  { q: 7, kind: "ok", note: "Says who selects the submissions",
    re: /\b(?:abstracts?|proposals?|papers?|submissions?|panels?|applications?)\s+(?:will\s+be\s+|are\s+|is\s+)?(?:peer[- ])?(?:reviewed|selected|evaluated|assessed|refereed|chosen)\s+by\s+(?:the\s+|a\s+|an\s+)?[^.\n]{0,60}?\b(?:committee|board|convenors?|conveners?|organi[sz]ers|chairs?|editors?|jury|reviewers|referees)\b|\b(?:programme|program|scientific|selection|review|organi[sz]ing)\s+committee\s+will\s+(?:review|select|evaluate|assess|decide)\b/i },
  // 10. где
  { q: 10, kind: "ok", note: "Names the venue",
    re: /\b(?:[Vv]enue|[Ll]ocation|[Hh]eld\s+at|[Tt]akes?\s+place\s+(?:at|in)|[Hh]osted\s+(?:at|by))\b[^.\n]{0,80}?\b(?:Universit\S*|Institut\S*|College|Faculty|School|Campus|Centre|Center|Museum|Library|Academy|Hall)\b/ },
  // подсказки: что проверить самому (на вопрос не отвечают)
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

// ---------- одна серия чаще раза в год; много разных пронумерованных конференций ----------
// «7th International Conference on Neonatology – Sep 24, 2026», «8th … – Feb 25, 2027»: две встречи
// одной серии за пять месяцев. Смена города – не признак (IPSA каждый конгресс проводит в новом
// городе), признак – частота: у ассоциаций встреча раз в год или реже.
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const MON_RE = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[.]?";
const DATE_RE = new RegExp("\\b" + MON_RE + "\\s+(\\d{1,2})(?:\\s*[-–]\\s*\\d{1,2})?,?\\s+(20\\d\\d)\\b|\\b(\\d{1,2})(?:\\s*[-–]\\s*\\d{1,2})?\\s+" + MON_RE + ",?\\s+(20\\d\\d)\\b", "gi");
const NUMBERED = /\b(\d{1,3})\s?(st|nd|rd|th)\s+((?:[A-Z][A-Za-z&'’\-]*\s+){0,6}(?:Conference|Congress|Summit|Symposium|Meeting|Workshop|Forum|Colloquium)(?:\s+(?:on|of|for)\s+[A-Za-z&'’,\- ]{3,90})?)/g;
const SERIES_STOP = /\b(international|world|global|annual|euro|european|asia|pacific|middle|east|africa|america|american|the|joint|biennial)\b/g;
const BOUNDARY = new Set(["took", "upcoming", "when", "where", "register", "submit", "add", "share", "opens",
  "call", "abstract", "abstracts", "registration", "venue", "date", "dates", "location", "read", "more", "view",
  "details", "deadline", "program", "programme", "speakers", "home", "conference", "congress"]);
// название без хвоста страницы («Took place», «When»…) и ключ серии (тема без «International», лет, номера)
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
function dateNear(text, a, b) {   // ближайшая дата: до 40 знаков после названия или до 25 перед ним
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
const SELL = [["listener", /\blisteners?\b/i], ["speaker registration", /\bspeakers?\s+registration\b/i],
  ["delegate registration", /\bdelegates?\s+registration\b/i], ["Young Research Forum", /\byoung\s+research(?:ers?)?\s+forum\b/i],
  ["virtual presentation", /\bvirtual\s+presentation\b|\be-?poster\b/i], ["poster registration", /\bposter\s+(?:registration|presenter)\b/i]];
// только «до начала конференции»: у журналов «no deadline, we read submissions year-round» – норма
const NO_DEADLINE = /\bany\s*time\s+before\s+the\s+(?:start|beginning)\s+of\s+the\s+(?:conference|event|congress|meeting)\b|\bany\s*time\s+before\s+the\s+(?:conference|event|congress)\s+(?:starts|begins)\b/i;
const ALERT_SITES = /\b(?:conference\s*alerts?|10\s?times|all\s*conference\s*alerts?|international\s+conference\s+alerts|researchbib|events?\s*notification|kind\s*congress|conference\s*index|conferencealerts|allconferencealert|conference\s+in\s+europe|clocate|conference\s*lists?)\b/gi;
// начало фразы – в любом регистре («Organised by…» в начале предложения), «University» – с заглавной
const UNI_PARTNER = /\b(?:[Ii]n\s+(?:collaboration|partnership|cooperation)\s+with|[Cc]o-?organi[sz]ed\s+(?:by|with)|[Hh]osted\s+by|[Oo]rgani[sz]ed\s+by|[Ss]upported\s+by|[Pp]artner(?:ed)?\s+(?:with|university))\b[^.\n]{0,80}?\b(?:Universit\S*|Institute|College|Academy|School)\b/;

// 8. помощь для участия: travel grants, bursaries, освобождение от взноса, деньги на присмотр за
// детьми – только как предложение с условиями (сумма, заявка, срок, «available», «up to»); не в
// биографии («recipient of … travel awards») и не с отказом («no travel grants are available»).
// На выборках 01.12: у хищнических 0 из 315 страниц, у настоящих – около каждой шестой
const SUPPORT = /\b(?:travel\s+(?:grants?|awards?|bursar(?:y|ies)|fellowships?|stipends?|subsid(?:y|ies)|scholarships?|support|funding)|burs(?:ary|aries)|(?:fee|registration)\s+waivers?|childcare\s+(?:grants?|support|funding|bursar(?:y|ies))|carers?['’]?\s+(?:grants?|bursar(?:y|ies))|presenter['’]?s?\s+fellowships?|stipends?|scholarships?)\b/gi;
const SUPPORT_IF = /(?:€|£|\$|\b(?:eur|euros?|usd|gbp|chf)\b)\s?\d|\d\s?(?:€|\b(?:eur|euros?|usd|gbp|chf)\b)|\bappl(?:y|ication|ications|icants?)\b|\bavailable\b|\boffer(?:s|ed)?\b|\bwill\s+be\s+(?:awarded|provided|offered|given|granted)\b|\bcover(?:s|ing)?\b|\bup\s+to\b|\bdeadline\b|\bwaive[sd]?\b/i;
// не предложение: биография, отказ, предупреждение о мошенниках («external companies attempting to
// offer accommodation and travel support» – UACES)
const SUPPORT_NOT = /\b(?:recipient|received|receiving|awarded|won|winner|holder|no|not|cannot|unable|unfortunately|attempt(?:s|ing)?|scams?|fraud\w*|beware|bogus|unsolicited|third[- ]party)\b[^.!?\n]{0,60}$/i;
function supportOffer(text) {
  SUPPORT.lastIndex = 0;
  let m, n = 0;
  while ((m = SUPPORT.exec(text)) && n++ < 40) {
    const before = text.slice(Math.max(0, m.index - 70), m.index);
    if (SUPPORT_NOT.test(before)) continue;
    // условие – в той же фразе: до 60 знаков перед и до 120 после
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
      if (days > 0 && days / (b.n - a.n) < 300) return { a, b, days: Math.round(days) };   // чаще раза в 10 месяцев
    }
  }
  return null;
}

// главная: семь и больше далёких областей и меню каталога конференций («Upcoming conferences»,
// «Conferences by city»). На выборке 01.12: 4 из 4 главных хищнических сайтов, 0 из 123 настоящих
// (у Springer семь областей, но меню конференций нет)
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
  const text = htmlToText(html).slice(0, 60000);   // 60 тыс. знаков текста (страница призыва – обычно до 30 тыс.): разбор до ~6 мс
  if (text.length < 300) {
    return { readable: false, reason: /<script\b/i.test(html) ? "script_only" : "little_text", title, signals: [] };
  }
  const signals = [];
  // quote – слова со страницы (показываются в кавычках), detail – наше пояснение (без кавычек)
  const add = (q, kind, note, hit, detail) => {
    let quote = hit ? quoteAt(text, hit.index, hit.length) : "";
    if (quote && quote.replace(/…/g, "").trim().length <= hit.length + 12) quote = "";  // одно название, без фразы
    signals.push({ q, kind, note, quote, detail: detail || "" });
  };

  for (const r of RULES) {
    if (signals.some(s => s.q === r.q && s.note === r.note)) continue;
    const hit = find(text, r.re);
    if (hit) add(r.q, r.kind, r.note, hit);
  }

  // 5. тема: сколько далёких друг от друга областей названо на странице
  const fields = FIELDS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (fields.length >= 7)
    add(5, "flag", "Topics run across many unrelated fields", null,
        "fields mentioned on the page: " + fields.join(", ") + ".");
  else if (fields.length && fields.length <= 2)
    add(5, "ok", fields.length === 1 ? "Stays within one field" : "Stays within one or two fields", null,
        "fields mentioned on the page: " + fields.join(", ") + ".");

  // 10. одна страница – много разных «международных конференций»
  const confs = new Set();
  const reConf = /\bInternational\s+Conference\s+on\s+([A-Z][A-Za-z&'\- ]{3,80})/g;  // до запятой или точки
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
  // 10. одна и та же конференция чаще раза в год
  const often = tooOften(eds);
  if (often) {
    const months = Math.max(1, Math.round(often.days / 30.4));
    add(10, "flag", "Holds the same conference more than once a year", null,
        often.a.ord + " “" + often.a.name + "” on " + often.a.date + ", " + often.b.ord + " on " + often.b.date +
        (often.b.n - often.a.n === 1 ? " – " + months + (months === 1 ? " month" : " months") + " apart." : "."));
  }

  const host = (() => { try { return new URL(pageUrl).hostname.replace(/^www\./, ""); } catch (e) { return ""; } })();
  // 1. страница на сайте университета или института
  if (ACADEMIC.test(host)) add(1, "ok", "The page is on a university or research institute website", null, host);

  // 8. продают места: «регистрация спикера», «слушателя», Young Research Forum… (каталоги OMICS,
  // WASET). Одно «Speaker registration» бывает и у настоящих (срок регистрации докладчиков),
  // поэтому нужны минимум два вида таких регистраций, один из них – спикер или слушатель
  const cats = SELL.filter(([, re]) => re.test(text)).map(([name]) => name);
  if ((cats.includes("listener") || cats.includes("speaker registration")) && cats.length >= 2)
    add(8, "flag", "Sells places to speak or to listen", null, "registration types on the page: " + cats.join(", ") + ".");
  // 7. приём заявок до самого начала, без срока
  const noDl = find(text, NO_DEADLINE);
  if (noDl) add(7, "flag", "Takes submissions until the event starts, with no deadline", noDl);
  // 6. реклама через сайты-рассылки объявлений («Media Partners»: Conference Alerts, 10times…)
  const mp = text.search(/\bmedia\s+partners?\b/i);
  if (mp >= 0) {
    const own = host.split(".")[0].replace(/-/g, "");
    const names = [...new Set((text.slice(mp, mp + 700).match(ALERT_SITES) || []).map(x => x.replace(/\s+/g, " ").trim()))]
      .filter(x => !x.toLowerCase().replace(/\s/g, "").includes(own));
    if (names.length) add(6, "flag", "Lists conference-alert websites as its media partners", null, names.slice(0, 4).join(", ") + ".");
  }
  // 1. университет или институт – хозяин или партнёр (с их слов: на сайте университета это стоит
  // проверить, поэтому знак «слабый» – зелёный итог он один не даёт)
  const uni = find(text, UNI_PARTNER);
  if (uni) { add(1, "ok", "Names a university or institute as host or partner", uni); signals[signals.length - 1].weak = true; }

  // 8. помощь для участия (на вопрос 8 показываются до двух хороших знаков: взнос и помощь)
  const sup = supportOffer(text);
  if (sup) add(8, "ok", "Offers travel grants, bursaries or fee waivers", sup);

  // 2. можно ли написать человеку
  // адреса ищем от каждого «@» (регулярное выражение по всей странице слишком медленное для
  // лимита Cloudflare в 10 мс): в тексте и в ссылках mailto:
  const emails = new Set();
  findEmails(text, emails);
  let k = html.indexOf("mailto:");
  while (k !== -1 && emails.size < 30) { findEmails(html.slice(k + 7, k + 7 + 200), emails); k = html.indexOf("mailto:", k + 7); }
  const list = [...emails].filter(e => !/\.(?:png|jpe?g|gif|svg|webp)$/.test(e));
  const named = list.find(e => {
    const [local, domain] = e.split("@");
    if (FREEMAIL.test(domain)) return false;
    // адрес университета или института – и личный, и кафедры (так и в вопросе: «personal or
    // department email»); на других доменах – только похожий на имя (anna.smith@…)
    if (ACADEMIC.test(domain)) return true;
    return !GENERIC_LOCAL.test(local) && /[a-z]{2,}[._-][a-z]{2,}/.test(local);
  });
  // форма для сообщения: поле текста и форма «contact»/«message» (Contact Form 7 – wpcf7);
  // ссылка на Google Forms – обычно форма заявки, поиск по сайту и комментарии – не способ связи
  const hasForm = /<textarea\b/i.test(html) && /<form\b[^>]*(?:contact|enquir|inquir|wpcf7|message)[^>]*>/i.test(html);
  if (named) add(2, "ok", "Gives a contact email address", null, named);
  else if (!list.length && hasForm) add(2, "flag", "No email address on the page – only a web form", null, "");

  // на вопрос оставляем один признак: «стоит проверить» важнее «хорошего знака»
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
