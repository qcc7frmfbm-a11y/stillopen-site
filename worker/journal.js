// Still Open: signs on a journal page for the 10 journal questions of the Red flags page (06.12.2026).
//
// check.js calls analyseJournal() when the page sends k: "journals" (the Red flags page shown for journals),
// then journalLookups(): OpenAlex (the journal behind an ISSN on the page), doi.org and Crossref (are the
// DOIs on the page real and of this journal), the Internet Archive (since when the site exists). Dan agreed
// to the three lookups on 06.12 (11:38, 11:42). All are free and need no key; each has its own short timeout
// and a failed lookup gives no sign.
//
// Sources of the signs: Shamseer et al. 2017 (BMC Medicine); Think. Check. Submit.; misleading metrics
// (beallslist.net); hijacked journals: Abalkina 2021 (Scientometrics), Orduña-Malea 2025 (arXiv 2510.23146),
// Retraction Watch 25.11.2024; Principles of Transparency and Best Practice (COPE, DOAJ, OASPA, WAME,
// version 5.0). The nightly journal_check.py uses the same text signs on call texts.
//
// Journal questions (numbering of the page):
//   1 Do you know the journal?            2 Is this the real journal's website?
//   3 Who publishes it, who edits it?     4 Is the scope focused?
//   5 How did the call reach you?         6 How are papers reviewed?
//   7 What does it cost?                  8 Where is it indexed?
//   9 Will your article be kept and found?   10 Is the website carefully made?
// A sign is {q, kind, note, quote, detail} as in check.js; kind: flag | ok | info.

export const JOURNAL_LOOKUP_TIMEOUT_MS = 3000;
const MAILTO = "conferences.hub.com@gmail.com";

// --- text signs ---------------------------------------------------------------------------------------
const NEG = /\b(?:not|no|never|without|cannot|can't|nor)\b[^.;:!?\n]{0,30}$/i;

const FEE_WORD = /\b(?:APCs?|article[- ]processing|publication\s+(?:fees?|charges?|costs?)|processing\s+(?:fees?|charges?)|handling\s+(?:fees?|charges?)|fees?|charges?|(?:articles?|papers?|publication)\s+(?:start|starting|costs?))\b/i;
const MONEY = /(US\s?\$|USD|\$|€|EUR|£|GBP|CHF|Rs\.?|INR|₹|₦|NGN)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\s?(USD|EUR|GBP|CHF|INR|NGN|US dollars|dollars|euros?)\b/gi;
const TO_USD = { "$": 1, "usd": 1, "us$": 1, "usdollars": 1, "dollars": 1, "eur": 1.1, "€": 1.1, "euro": 1.1,
                 "euros": 1.1, "gbp": 1.3, "£": 1.3, "chf": 1.15, "inr": 1 / 85, "rs": 1 / 85, "rs.": 1 / 85,
                 "₹": 1 / 85, "ngn": 1 / 1500, "₦": 1 / 1500 };
const NOT_APC = /per\s+page|colou?r|editing|proofreading|translation\s+service|member(?:ship)?|subscription|print\s+cop|registration|conference|prize|award|honorarium|stipend|\bprice\b|hardcover|hardback|paperback|cop(?:y|ies)\b|retail/i;
const PROMO = /\b(?:special(?!\s+issues?\b)|limited[- ]time|introductory|inaugural|launch)\s+(?:\w+\s+){0,2}(?:offer|discount|price|rate)s?\b|\b(?:\d{2,3}\s?%|full|complete|total)\s+(?:APC|fee|publication\s+fee|article\s+processing\s+charge)\s+(?:waiver|discount)s?\b(?=[^.]{0,90}\b(?:received|submitted|before|until|by\s+\d|by\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))|\b(?:articles?|papers?|publication|APCs?|fees?)\s+(?:start|starting)\s+(?:at|from)\b|\bfirst\s+\w+\s+(?:authors|papers|articles|submissions)\s+(?:publish|are\s+published|go)\s+(?:free|for\s+free|free\s+of\s+charge)/i;
const NO_FEE = /\bno\s+(?:article[- ]processing\s+charges?|APCs?|publication\s+(?:fees?|charges?)|(?:submission\s+or\s+publication\s+)?fees?\s+(?:for|to)\s+authors)\b|\bdiamond\s+open[- ]access\b|\bfree\s+(?:of\s+charge\s+)?(?:for|to)\s+(?:authors|publish)\b|\b(?:does|do)\s+not\s+charge\s+(?:authors|any|APCs?|fees?)\b/i;
const GUARANTEE = /\b(?:guarantee[ds]?|assured)\s+(?:of\s+)?(?:publication|acceptance)\b|\bpublication\s+(?:is\s+)?guaranteed\b|\b(?:review(?:ed)?|peer[- ]review|acceptance|publish(?:ed)?|publication)\s+(?:with)?in\s+(?:24|48|72)\s+hours\b|\b(?:review(?:ed)?|peer[- ]review|acceptance|publish(?:ed)?|publication)\s+(?:with)?in\s+(?:[1-7]|one|two|three|four|five|six|seven)\s+(?:working\s+|business\s+)?days?\b/i;
const CERTIFICATE = /\b(?:publication|acceptance)\s+certificates?\b|\bcertificates?\s+of\s+(?:publication|acceptance)\b|\be-?certificates?\b/i;
const RAPID = /\b(?:rapid|fast|quick|speedy|swift|expedited|accelerated)\s+(?:publication|publishing|review|peer[- ]review|decision|turnaround|acceptance)\b/i;
const REVIEW_OK = /\b(?:double|single|triple)[- ](?:blind|anonym(?:ous|ised|ized))\s+(?:peer[- ])?review\b|\b(?:two|at\s+least\s+two|three|2|3)\s+(?:independent\s+|external\s+)?(?:reviewers|referees)\b|\bopen\s+peer[- ]review\b/i;
// companies that sell "impact factors" or "indexing" (beallslist.net/misleading-metrics)
const FAKE_METRIC = /\bIndex Copernicus Value\b|\bICV\b(?=[^.]{0,40}\d)|\bGlobal Impact Factor\b|\bUniversal Impact Factor\b|\bScientific Journal Impact Factor\b|\bSJIF\b|\bCiteFactor\b|\bCosmos Impact Factor\b|\bDirectory of Research Journals? Indexing\b|\bDRJI\b|\bInternational Scientific Indexing\b|\bI2OR\b|\bIIJIF\b|\bJIFACTOR\b|\bEurasian Scientific Journal Index\b|\bESJI\b|\bAdvanced Sciences? Index\b|\bGeneral Impact Factor\b|\bGSCIF\b|\bArab Impact Factor\b|\bJournal Influence Factor\b|\bInfobase Index\b|\bRoot Indexing\b|\bSPARC Indexing\b|\bScientific Indexing Services?\b|\bOpen Academic Journals Index\b|\bOAJI\b|\bDIIF\b|\bDOIJIF\b|\bInternational Journal Impact Factor\b|\bIJIF\b|\bResearch Journal Impact Factor\b|\bRJIF\b|\bJour Informatics\b|\bAfrican Quality Centre for Journals\b|\bISIFI\b|\bInternational Innovative Journal Impact Factor\b/i;
const WEAK_INDEX = /\bindex(?:ed|ing)\s+(?:in|by|with|on)\b[^.]{0,80}\b(?:Google Scholar|ResearchGate|Academia\.edu|Semantic Scholar|Crossref|CrossRef)\b|\b(?:Scopus|Web of Science|SCI|ESCI)\s+(?:indexing\s+)?(?:is\s+)?(?:in\s+(?:progress|process)|applied|under\s+(?:review|evaluation)|coming\s+soon)\b/i;
const SELECTIVE_INDEX = /\b(?:Web of Science|Arts (?:&|and) Humanities Citation Index|AHCI|SSCI|ERIH|DOAJ|EBSCO|ProQuest|JSTOR|MLA International Bibliography|PubMed|MEDLINE|Historical Abstracts|PhilPapers|Philosopher's Index)\b/i;
const BIG_INDEX = /\b(?:Scopus|Web of Science|Clarivate)\b/i;
// paper-mill services offered by the "publisher" (Retraction Watch 25.11.2024)
const MILL = /\b(?:paper|manuscript|thesis|article|research\s+paper)\s+writing\s+(?:service|help|assistance|support)s?\b|\bwe\s+(?:write|draft|prepare)\s+(?:your\s+)?(?:research\s+)?(?:paper|manuscript|article)s?\b|\bpublication\s+(?:support|assistance)\s+services?\b|\b(?:journal\s+selection|manuscript\s+submission)\s+(?:service|assistance|support)\b|\bpeer[- ]review\s+management\s+(?:service|support)\b|\bguaranteed\s+(?:publication|acceptance)\s+in\s+(?:scopus|web\s+of\s+science|sci|ugc)\b/i;
const SOLICIT = [
  /\bfrom (?:all )?(?:around|across|over|all over) the (?:world|globe)\b/i,
  /\bWhy (?:publish|submit) (?:with|to|in)\b/i,
  /\bDear (?:Researchers?|Authors?|Scholars?|Academicians?|Esteemed)\b/i,
  /\b(?:esteemed|eminent|respected) (?:researchers?|authors?|scholars?|academicians?)\b/i,
  /\bjoin our (?:scholarly community|community of (?:authors|researchers)|editorial board|reviewer)/i,
  /\b(?:become|apply to be|join as) (?:a|an) (?:reviewer|editorial board member|associate editor)\b/i,
  /\b(?:continuous|rolling) (?:submission and )?publication opportunit/i,
];
const NEW_JOURNAL = /\binaugural\s+(?:issue|volume|edition|publication)\b|\b(?:newly|recently|just)\s+launched\b|\bnew\s+(?:open[- ]access\s+)?journal\b|\bbuilding\s+its\s+first\s+issue\b/i;
const ARCHIVE = /\b(?:CLOCKSS|LOCKSS|Portico|PKP\s*(?:PN|Preservation\s+Network)|Keepers\s+Registry)\b/i;
const LICENCE = /\bCC[- ]BY(?:[- ](?:NC|SA|ND)){0,3}\b|\bCreative\s+Commons\b/i;
const SINCE = /\b(?:established|founded|launched|published\s+since|since|started)\s+(?:in\s+)?((?:19|20)\d\d)\b/i;
const ISSN = /\b(?:e-?ISSN|p-?ISSN|ISSN)\b[^0-9]{0,20}(\d{4})-?(\d{3}[\dXx])\b/gi;
const DOI = /\b(10\.\d{4,9}\/[^\s"'<>,;)\]]{3,120})/g;
const BAD_DOI = /\bDOI\s*:?\s*(?!10\.)(\d[\w./-]{5,40})/i;
const FIELDS = [
  ["medicine", /\b(?:medicine|medical|clinical|nursing|pharmac[a-z]*|dentistry|health\s+sciences?)\b/i],
  ["engineering", /\b(?:engineering|mechanical|electrical|civil\s+engineering)\b/i],
  ["computing", /\b(?:computer\s+science|computing|artificial\s+intelligence|information\s+technology)\b/i],
  ["agriculture", /\b(?:agricultur[a-z]*|agronomy|veterinary|food\s+science)\b/i],
  ["physics", /\bphysics\b/i], ["chemistry", /\bchemistry\b/i], ["biology", /\bbiolog[a-z]*\b/i],
  ["mathematics", /\bmathematic[a-z]*\b/i], ["economics", /\b(?:economics|business|management|finance)\b/i],
  ["law", /\b(?:law|legal\s+studies)\b/i], ["education", /\beducation(?:al)?\b/i],
  ["humanities", /\b(?:humanities|literature|history|philosophy|linguistics)\b/i],
  ["social sciences", /\b(?:social\s+sciences?|sociology|political\s+science|psychology)\b/i],
  ["arts", /\b(?:arts|music|design|architecture)\b/i], ["environment", /\b(?:environmental|ecology|earth\s+sciences?|geology)\b/i],
];
// 07.12.2026 (Dan, 16:15, after IRP and Child Index Journal): a DOI sold as a benefit, screening by AI, translation
// or page prices sold with publication, no editorial board yet, every field welcome. Same expressions as journal_check.py.
const DOI_BENEFIT = /\bDOI\s+(?:assignment|allocation|allotment)\b|\b(?:free|complimentary|permanent|individual)\s+(?:Crossref\s+)?DOIs?\b(?!\s*(?:prefix|link|resolver))|\bunique\s+digital\s+(?:object\s+)?identifier\s+(?:for|to|on)\s+(?:each|every|all)\b|\bDOIs?\s+(?:for|to|on)\s+(?:each|every)\s+(?:published\s+|accepted\s+)?(?:article|paper|manuscript|publication)s?\b(?!\s+(?:cited|referenced|in\s+the\s+reference))|\b(?:each|every)\s+(?:published\s+|accepted\s+)?(?:article|paper|manuscript)s?\s+(?:will\s+)?(?:gets?|receives?|(?:is|be)\s+(?:given|assigned|allotted|provided))\s+(?:with\s+)?(?:a|an|its\s+own)\s+(?:unique\s+|individual\s+)?(?:Crossref\s+)?DOI\b/i;
// a DOI is "sold" only in a list of selling points; the same words on a real journal's About page are a plain fact
const SELLING = /\bwhy\s+(?:publish|submit|choose)|\bbenefits?\b|\bhighlights\b|\bfeatures\b|\badvantages\b|\be-?certificates?\b|\bfast[- ]track\b|\brapid\b|\bquick\b|[✔✓☑]|\bvisibility\b|\bimmediate\s+(?:online\s+)?publication\b|\bour\s+services\b|\bguarantee|\bsimple\s+and\s+easy\b|\bwithin\s+\d+\s*(?:-\s*\d+\s*)?days\b|\bindexing\s+support\b/i;
const AI_SCREEN = /\bAI[- ](?:assisted|powered|driven|based|supported|enabled)\s+(?:manuscript\s+|initial\s+|editorial\s+)?(?:screening|pre-?screening|triage|quality\s+checks?|(?:manuscript\s+)?checks?)\b|\b(?:screening|triage|pre-?screening)\s+(?:by|with|using)\s+(?:an?\s+)?(?:AI|artificial\s+intelligence)\b|\bautomated\s+(?:checks?|screening)\s*\([^)]{0,40}\b(?:scope|completeness|integrity)\b/i;
// the AI policy of a real journal ("authors must disclose AI-assisted technologies") is not screening by AI
const AI_POLICY = /\b(?:must\s+not|should\s+not|may\s+not|prohibit|not\s+permitted|not\s+allowed|forbid|disclos|declar|reviewers?\s+(?:must|should|are\s+not)|confidential|upload)/i;
const MONEY_ANY = "(?:US\\s?\\$|USD|\\$|€|EUR|£|GBP|INR|₹|Rs\\.?)\\s?\\d|\\d+(?:[.,]\\d+)?\\s?(?:USD|EUR|GBP|INR|US dollars|dollars|euros?|rubles?|руб)";
const TRANSLATION_SOLD = new RegExp("\\btranslation\\s+(?:into|to)\\s+English\\b[^.\\n]{0,80}?(?:" + MONEY_ANY + ")|(?:" + MONEY_ANY +
  ")[^.\\n]{0,60}?\\btranslation\\s+(?:into|to)\\s+English\\b|\\b(?:English\\s+)?translation\\s+(?:service|fee|charge)s?\\b[^.\\n]{0,60}?(?:" + MONEY_ANY + ")", "i");
const PAGE_PRICE = new RegExp("(?:" + MONEY_ANY + ")[^.\\n]{0,40}?\\b(?:per|each|every|for\\s+each)\\s+(?:additional\\s+|extra\\s+)?page\\b|\\b(?:per|each|every)\\s+(?:additional\\s+|extra\\s+)?page\\b[^.\\n]{0,40}?(?:" +
  MONEY_ANY + ")|\\(\\s*up\\s+to\\s+\\d{1,2}\\s+pages?\\s*\\)[^.\\n]{0,30}?(?:" + MONEY_ANY + ")", "i");
const BOARD_FORMING = /\beditorial\s+(?:board|team|committee)\b[\s\S]{0,160}?\b(?:being\s+formed|under\s+formation|in\s+formation)\b|\beditorial\s+(?:board|team|committee)\b[^.\n]{0,40}?\b(?:under\s+construction|to\s+be\s+(?:announced|formed|appointed)|coming\s+soon)\b|\b(?:appointments?|members)\s+to\s+[^.\n]{0,60}?\beditorial\s+(?:board|bodies|team)[^.\n]{0,30}?\b(?:in\s+progress|being\s+made|under\s+way)\b/i;
const ALL_AREAS = /\b(?:submissions?|papers?|manuscripts?|articles?|contributions?|research)\s+(?:are\s+|is\s+)?(?:welcome[ds]?|accepted|invited|considered)\s+(?:in|from|on|across)\s+all\s+(?:areas|fields|disciplines|subjects|branches)\b|\ball\s+(?:areas|fields|branches|disciplines)\s+of\s+(?:science|sciences|knowledge|research|academia)\b(?!\s+(?:of|in|within)\s+the\b|\s+and\s+engineering)|\b(?:publishes?|covers?|accepts?)\s+(?:original\s+)?(?:research\s+|papers\s+|articles\s+)?(?:in|across|from)\s+all\s+(?:academic\s+)?(?:disciplines|fields|areas|subjects)\b/i;
const FREEMAIL = /(?:^|\.)(?:gmail|googlemail|yahoo|hotmail|outlook|live|aol|icloud|163|126|qq|mail\.ru|yandex|proton(?:mail)?|rediffmail)\.[a-z.]+$/i;
const MAIL_AT = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;   // the part after "@"
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DATE_WORDS = "(\\d{1,2})\\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?,?\\s+((?:19|20)\\d\\d)|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+(\\d{1,2}),?\\s+((?:19|20)\\d\\d)|((?:19|20)\\d\\d)-(\\d\\d)-(\\d\\d)";
const RECEIVED = new RegExp("\\b(?:received|submitted)\\s*(?:on|:)?\\s*(?:" + DATE_WORDS + ")[^\\n]{0,80}?\\baccepted\\s*(?:on|:)?\\s*(?:" + DATE_WORDS + ")", "i");
// hosting platforms of real journals: a journal page there is not "another website" than its homepage
const PLATFORMS = /(?:^|\.)(?:springer\.com|springeropen\.com|biomedcentral\.com|nature\.com|tandfonline\.com|sagepub\.com|wiley\.com|elsevier\.com|sciencedirect\.com|cambridge\.org|oup\.com|academic\.oup\.com|degruyter\.com|degruyterbrill\.com|brill\.com|jstor\.org|muse\.jhu\.edu|emerald\.com|journals\.openedition\.org|openedition\.org|erudit\.org|cairn\.info|persee\.fr|scielo\.[a-z.]+|redalyc\.org|mdpi\.com|frontiersin\.org|plos\.org|ingentaconnect\.com|intellectbooks\.com|uchicago\.edu|mitpressjournals\.org|direct\.mit\.edu|nomos-elibrary\.de|budrich-journals\.de|ojs\.[a-z0-9.-]+|journals\.[a-z0-9.-]+)$/i;

function findAt(text, re) {
  re.lastIndex = 0;
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length, match: m[0], m } : null;
}

// a sentence that warns about predatory practices ("be wary of ... the guarantee of acceptance") is not a claim (07.12.2026)
const CAUTION = /\b(?:wary|beware|avoid|predatory|warning signs?|red flags?|be careful)\b/i;
// colour pages, figures and reprints priced by the page are ordinary charges of real journals
const PAGE_PRICE_OK = /colou?r|figure|plate|reprint|offprint|print cop|exceed|beyond|over the|additional|extra|excess/i;

function affirmative(text, re, okNear, needNear) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m;
  while ((m = g.exec(text))) {
    if (!NEG.test(text.slice(Math.max(0, m.index - 40), m.index)) && !CAUTION.test(text.slice(Math.max(0, m.index - 200), m.index)) &&
        !(okNear && okNear.test(text.slice(Math.max(0, m.index - 50), m.index + m[0].length))) &&
        !(needNear && !needNear.test(text.slice(Math.max(0, m.index - 200), m.index + m[0].length + 200))))
      return { index: m.index, length: m[0].length, match: m[0] };
    if (m[0].length === 0) g.lastIndex++;
  }
  return null;
}

// screening by AI, unless the sentence around it is an AI policy ("authors must disclose ...")
function aiScreening(text) {
  const g = new RegExp(AI_SCREEN.source, "gi");
  let m;
  while ((m = g.exec(text))) {
    if (NEG.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    if (AI_POLICY.test(text.slice(Math.max(0, m.index - 120), m.index + m[0].length + 60))) continue;
    return { index: m.index, length: m[0].length, match: m[0] };
  }
  return null;
}

export function lowFees(text) {
  const out = [];
  MONEY.lastIndex = 0;
  let m;
  while ((m = MONEY.exec(text)) && out.length < 5) {
    const cur = (m[1] || m[4] || "").toLowerCase().replace(/\s/g, "");
    const amount = parseFloat((m[2] || m[3] || "").replace(/,/g, ""));
    const rate = TO_USD[cur] || TO_USD[cur.replace(/\.$/, "")];
    if (!rate || !(amount > 0)) continue;
    if (!m[1] && amount >= 1900 && amount <= 2100) continue;   // a year, not money
    const before = text.slice(Math.max(0, m.index - 110), m.index), after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (!FEE_WORD.test(before + " " + after) || NOT_APC.test(before + m[0] + after)) continue;
    out.push({ usd: Math.round(amount * rate), index: m.index, length: m[0].length });
  }
  return out;
}

function dateOf(g, o) {
  // groups of DATE_WORDS starting at offset o: d mon y | mon d y | y-m-d
  if (g[o]) return Date.UTC(+g[o + 2], MONTHS[g[o + 1].slice(0, 3).toLowerCase()] - 1, +g[o]);
  if (g[o + 3]) return Date.UTC(+g[o + 5], MONTHS[g[o + 3].slice(0, 3).toLowerCase()] - 1, +g[o + 4]);
  if (g[o + 6]) return Date.UTC(+g[o + 6], +g[o + 7] - 1, +g[o + 8]);
  return NaN;
}

export function issnsIn(text) {
  const out = [];
  ISSN.lastIndex = 0;
  let m;
  while ((m = ISSN.exec(text)) && out.length < 4) {
    const v = m[1] + "-" + m[2].toUpperCase();
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

export function doisIn(text, html) {
  const out = [];
  for (const src of [text, html || ""]) {
    DOI.lastIndex = 0;
    let m;
    while ((m = DOI.exec(src)) && out.length < 3) {
      const v = m[1].replace(/[.)\]]+$/, "");
      if (!out.includes(v.toLowerCase())) out.push(v.toLowerCase());
    }
  }
  return out;
}

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch (e) { return ""; }
}

// the registrable part of a host, roughly: last two labels, three for co.uk-like endings
export function siteOf(host) {
  const p = (host || "").split(".").filter(Boolean);
  if (p.length <= 2) return p.join(".");
  const two = p.slice(-2).join(".");
  return /^(?:co|ac|com|org|gov|edu|net)\.[a-z]{2}$/.test(two) ? p.slice(-3).join(".") : two;
}

// --- analysis of the page ----------------------------------------------------------------------------------
// text: htmlToText(html) from check.js; quoteAt: check.js's quote function. Returns signals and what the
// lookups need (ISSNs, DOIs, host, a stated fee, a stated start year).
// addresses are searched from each "@" (a regular expression over the whole page is too slow for the
// 10 ms limit, as in check.js)
function findMails(src, out) {
  let k = src.indexOf("@");
  while (k !== -1 && out.size < 30) {
    let a = k;
    while (a > 0 && k - a < 64 && /[A-Za-z0-9._%+-]/.test(src[a - 1])) a--;
    const m = MAIL_AT.exec(src.slice(k + 1, k + 101));
    if (a < k && m && !/\.(?:png|jpe?g|gif|svg|webp)$/i.test(m[0])) out.add((src.slice(a, k) + "@" + m[0]).toLowerCase());
    k = src.indexOf("@", k + 1);
  }
}

export function analyseJournal(html, text, pageUrl, quoteAt, title) {
  const signals = [];
  const add = (q, kind, note, hit, detail, extra) => {
    let quote = hit && quoteAt ? quoteAt(text, hit.index, hit.length) : "";
    if (quote && quote.replace(/…/g, "").trim().length <= hit.length + 12) quote = "";
    signals.push(Object.assign({ q, kind, note, quote, detail: detail || "" }, extra || {}));
  };
  const host = hostOf(pageUrl);

  // 1. known journal: earlier volumes; a new journal is fine but worth checking
  const vols = new Set();
  const volRe = /\bvol(?:ume)?\.?\s*(\d{1,3})\b/gi;
  let vm;
  while ((vm = volRe.exec(text)) && vols.size < 10) vols.add(vm[1]);
  if (vols.size >= 3) add(1, "ok", "Lists earlier volumes", null, [...vols].slice(0, 5).map(v => "Vol. " + v).join(", ") + ".");
  const nj = findAt(text, NEW_JOURNAL);
  if (nj) add(1, "info", "Says it is a new journal: look for the publisher's other journals and the editors' own pages", nj);

  // 3. who publishes: paper-mill services; only free email addresses
  const mill = findAt(text, MILL);
  if (mill) add(3, "flag", "Offers to write, edit or place papers for you", mill);
  const mails = new Set();
  findMails(text, mails);
  let mk = html.indexOf("mailto:");
  while (mk !== -1 && mails.size < 30) { findMails(html.slice(mk + 7, mk + 7 + 200), mails); mk = html.indexOf("mailto:", mk + 7); }
  const list = [...mails];
  if (list.length && list.every(e => FREEMAIL.test(e.split("@")[1])))
    add(3, "flag", "Only free email addresses (Gmail, Yahoo …) for the journal", null, list.slice(0, 2).join(", "));

  const board = affirmative(text, BOARD_FORMING);
  if (board) add(3, "flag", "Has no editorial board yet", board);

  // 4. scope
  const fields = FIELDS.filter(([, re]) => re.test(text)).map(([n]) => n);
  const every = affirmative(text, ALL_AREAS);
  if (every) add(4, "flag", "Takes papers in every field", every);
  else if (fields.length >= 7) add(4, "flag", "Publishes across many unrelated fields", null, "fields named on the page: " + fields.join(", ") + ".");
  else if (fields.length && fields.length <= 2) add(4, "ok", "Stays within one or two fields", null, "fields named on the page: " + fields.join(", ") + ".");

  // 5. marketing addressed to authors: two different phrases
  const sol = SOLICIT.map(re => findAt(text, re)).filter(Boolean);
  if (sol.length >= 2) add(5, "flag", "Written like an advertisement to authors", sol[0], sol.map(h => "“" + h.match + "”").slice(0, 3).join(", "));

  // 6. review
  const g = affirmative(text, GUARANTEE);
  if (g) add(6, "flag", "Promises acceptance, or a review in a few days", g);
  const cert = affirmative(text, CERTIFICATE);
  if (cert) add(6, "flag", "Offers a publication certificate", cert);
  const ai = aiScreening(text);
  if (ai) add(6, "flag", "Says manuscripts are screened by AI", ai);
  const rv = findAt(text, REVIEW_OK);
  if (rv) add(6, "ok", "Describes its peer review", rv);
  const rapid = affirmative(text, RAPID);
  if (rapid && !g) add(6, "info", "Promises rapid publication: ask how long review usually takes", rapid);
  const ra = RECEIVED.exec(text);
  if (ra) {
    const d1 = dateOf(ra, 1), d2 = dateOf(ra, 10);
    const days = Math.round((d2 - d1) / 86400000);
    if (days >= 0 && days <= 7)
      add(6, "flag", "An article was accepted within a week of submission", { index: ra.index, length: ra[0].length }, days + (days === 1 ? " day" : " days") + " from received to accepted.");
  }

  // 7. cost
  const fees = lowFees(text);
  const promo = affirmative(text, PROMO);
  const noFee = affirmative(text, NO_FEE);
  if (fees.length && fees[0].usd < 150 && !noFee)
    add(7, "flag", "Asks for a fee under about USD 150, which is typical of predatory journals", fees[0], "about USD " + fees[0].usd + ".");
  if (promo) add(7, "flag", "Sells the fee as an offer: a time-limited waiver, or prices that “start at”", promo);
  const tr = affirmative(text, TRANSLATION_SOLD);
  if (tr) add(7, "flag", "Sells translation into English together with publication", tr);
  const pp = affirmative(text, PAGE_PRICE, PAGE_PRICE_OK);
  if (pp) add(7, "flag", "Prices publication by the page", pp);
  if (noFee) add(7, "ok", "Says authors pay no fee", noFee);
  else {
    const anyFee = (() => {
      MONEY.lastIndex = 0;
      let mm;
      while ((mm = MONEY.exec(text))) {
        const w = text.slice(Math.max(0, mm.index - 110), mm.index + mm[0].length + 40);
        if (/\b(?:APCs?|article[- ]processing\s+charges?|publication\s+(?:fees?|charges?))\b/i.test(w) && !NOT_APC.test(w))
          return { index: mm.index, length: mm[0].length };
      }
      return null;
    })();
    if (anyFee && !(fees.length && fees[0].usd < 150)) add(7, "ok", "States the publication fee", anyFee);
  }

  // 8. indexing
  const fake = findAt(text, FAKE_METRIC);
  if (fake) add(8, "flag", "Shows an “impact factor” or indexing from a company that sells them", fake);
  const wi = affirmative(text, WEAK_INDEX);
  if (wi && !SELECTIVE_INDEX.test(text)) add(8, "flag", "Presents Google Scholar or Crossref as indexing, or promises Scopus", wi);
  const big = findAt(text, BIG_INDEX);
  if (big) add(8, "info", "Mentions Scopus or Web of Science: confirm it on Scopus or Clarivate's Master Journal List", big);

  // 9. kept and found
  const arch = findAt(text, ARCHIVE);
  if (arch) add(9, "ok", "Names an archive that preserves its articles", arch);
  const lic = findAt(text, LICENCE);
  if (lic) add(9, "ok", "States a Creative Commons licence", lic);
  const doiSold = affirmative(text, DOI_BENEFIT, null, SELLING);
  if (doiSold) add(9, "flag", "Sells a DOI for every article as a benefit: every real journal gives one", doiSold);
  const bad = BAD_DOI.exec(text);
  if (bad) add(9, "flag", "Shows a “DOI” that does not start with 10.", { index: bad.index, length: bad[0].length });

  const since = SINCE.exec(text);
  const anyFeeNamed = fees.length > 0 || /\b(?:APCs?|article[- ]processing\s+charges?)\b/i.test(text);
  return {
    readable: true, signals,
    found: { host, issns: issnsIn(text), dois: doisIn(text, html), since: since ? +since[1] : null,
             feeNamed: anyFeeNamed && !noFee, title: title || "" },
  };
}

// --- lookups ------------------------------------------------------------------------------------------------
async function getJson(url, fetchImpl, ms = JOURNAL_LOOKUP_TIMEOUT_MS) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetchImpl(url, { signal: ctl.signal, headers: { "accept": "application/json",
      "user-agent": "StillOpenCheck/1.0 (+https://stillopen.org/guide; mailto:" + MAILTO + ")" } });
    if (r.status === 404) return { status: 404 };
    if (!r.ok) return null;
    return { status: r.status, body: await r.json() };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function normName(s) {
  return (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/\b(?:the|journal|of|and|for|in|on|revue|de|des|la|le|zeitschrift|fur|rivista|di)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function sameName(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return true;   // nothing to compare
  return x === y || x.includes(y) || y.includes(x);
}

// OpenAlex source by ISSN: {name, homepage, doaj, apc, works, first} or null
async function openalexByIssn(issn, fetchImpl) {
  const r = await getJson("https://api.openalex.org/sources/issn:" + issn +
    "?select=display_name,homepage_url,is_in_doaj,apc_usd,works_count,counts_by_year,issn&mailto=" + MAILTO, fetchImpl);
  if (!r) return null;
  if (r.status === 404) return { missing: true };
  const s = r.body || {};
  return { name: s.display_name, homepage: s.homepage_url, doaj: !!s.is_in_doaj, apc: s.apc_usd, works: s.works_count,
           issns: s.issn || [] };
}

// a DOI: does it exist (doi.org), and which journal is it in (Crossref)
async function doiInfo(doi, fetchImpl) {
  const h = await getJson("https://doi.org/api/handles/" + encodeURI(doi), fetchImpl);
  if (!h) return null;
  if (h.status === 404 || (h.body && h.body.responseCode === 100)) return { exists: false };
  const c = await getJson("https://api.crossref.org/works/" + encodeURIComponent(doi) + "?mailto=" + MAILTO, fetchImpl);
  if (!c || c.status === 404) return { exists: true, crossref: false };
  const m = c.body && c.body.message || {};
  return { exists: true, crossref: true, issns: (m.ISSN || []).map(x => x.toUpperCase()),
           journal: (m["container-title"] || [])[0] || "" };
}

// the first snapshot of the site in the Internet Archive: a year or null
async function firstSnapshotYear(host, fetchImpl) {
  const r = await getJson("https://archive.org/wayback/available?url=" + encodeURIComponent(host) + "&timestamp=19960101", fetchImpl);
  const ts = r && r.body && r.body.archived_snapshots && r.body.archived_snapshots.closest && r.body.archived_snapshots.closest.timestamp;
  return ts ? +String(ts).slice(0, 4) : (r ? 0 : null);   // 0: never saved; null: no answer
}

// signals from the three services; found: from analyseJournal(); now: the current year
// opts.platform: the page is on an aggregator, a university or a hosting platform (check.js PLATFORM, ACADEMIC):
// a call there is not the journal's own website, so a different homepage is no warning
export async function journalLookups(found, fetchImpl, now = new Date().getUTCFullYear(), opts = {}) {
  const out = [];
  const add = (q, kind, note, detail) => out.push({ q, kind, note, quote: "", detail: detail || "" });
  const host = found.host || "";
  const [oa, dois, first] = await Promise.all([
    found.issns.length ? openalexByIssn(found.issns[0], fetchImpl) : Promise.resolve(null),
    Promise.all(found.dois.slice(0, 3).map(d => doiInfo(d, fetchImpl).then(x => x && Object.assign({ doi: d }, x)))),
    host ? firstSnapshotYear(host, fetchImpl) : Promise.resolve(null),
  ]);

  // 2. the journal behind the ISSN, and its website
  if (oa && oa.missing) add(2, "info", "OpenAlex does not know the ISSN on the page: look it up in the ISSN Portal", found.issns[0] + ".");
  else if (oa && oa.name) {
    const home = hostOf(oa.homepage || "");
    if (!sameName(oa.name, found.title || ""))
      add(2, "info", "The ISSN on the page belongs to “" + oa.name + "” (OpenAlex): check that this is the journal you mean", found.issns[0] + ".");
    // a site that looks like the journal's own (its name or "journal" in the address) but is not the address
    // OpenAlex knows: how clones of real journals look (Abalkina 2021; Retraction Watch 2024)
    const tokens = normName(oa.name).split(" ").filter(w => w.length >= 5);
    const journalLike = /journal|jour|revue|zeitschrift|rivista|annals|review/i.test(host) ||
                        tokens.some(w => host.replace(/[^a-z]/g, "").includes(w)) || found.issns.some(i => host.includes(i.replace("-", "")));
    if (home && siteOf(home) !== siteOf(host) && !PLATFORMS.test(host) && !opts.platform && journalLike)
      add(2, "flag", "Looks like the journal's website, but OpenAlex gives the journal another address",
          "“" + oa.name + "” (ISSN " + found.issns[0] + ") is at " + home + "; this page is on " + host + ".");
    else if (home && siteOf(home) !== siteOf(host))
      add(2, "info", "The journal's own website is " + home + " (OpenAlex): read the call there too", oa.name + ".");
    else if (home && siteOf(home) === siteOf(host))
      add(2, "ok", "The journal's website in OpenAlex is this site", oa.name + ", " + home + ".");
    // 8. DOAJ
    if (oa.doaj) add(8, "ok", "Listed in the Directory of Open Access Journals (DOAJ)", oa.name + ", according to OpenAlex.");
    // 7. a fee for a journal listed as free
    if (oa.apc === 0 && found.feeNamed) add(7, "flag", "Asks for a fee, though the journal is listed as charging none", oa.name + ": no fee in OpenAlex (from DOAJ).");
    // 1. articles known
    if (oa.works >= 50) add(1, "ok", "OpenAlex lists many articles from this journal", oa.works + " articles.");
  }

  // 9. DOIs on the page
  const known = new Set([...(found.issns || []), ...((oa && oa.issns) || [])].map(x => x.toUpperCase()));
  // a DOI that does not exist is a warning (clones invent them); a real DOI of another journal is often just a
  // reference, so it says nothing
  const missing = dois.find(d => d && d.exists === false);
  if (missing) add(9, "flag", "A DOI on the page is not registered", missing.doi + " does not resolve at doi.org.");
  const good = dois.filter(d => d && d.crossref && known.size && d.issns.some(x => known.has(x)));
  if (good.length && !out.some(s => s.q === 9 && s.kind === "flag"))
    add(9, "ok", "Its DOIs are registered with Crossref", good[0].doi + (good[0].journal ? " (" + good[0].journal + ")." : "."));

  // 2. archive older than the site
  if (first !== null && host) {
    // journals also move to new addresses, so this is something to check, not a warning in itself
    if (found.since && first && found.since < first - 2)
      add(2, "info", "Says it publishes since " + found.since + ", but the Internet Archive first saved this site in " + first +
          ": journals do move, and clones also claim old archives", host + ".");
    else if (first === 0)
      add(2, "info", "The Internet Archive has never saved this site: check how long the journal has existed", host + ".");
    else if (first && now - first >= 5 && !out.some(s => s.q === 2 && s.kind === "ok"))
      add(2, "ok", "The site has existed for years", "first saved by the Internet Archive in " + first + ".");
  }
  return out;
}

// one or two signs per question: "worth a closer look" first, as in check.js
export function pickSignals(signals, info) {
  const byQ = new Map();
  for (const s of signals) { if (!byQ.has(s.q)) byQ.set(s.q, []); byQ.get(s.q).push(s); }
  const out = [];
  for (const [q, arr] of byQ) {
    const flags = arr.filter(s => s.kind === "flag"), oks = arr.filter(s => s.kind === "ok");
    out.push(...(flags.length ? flags.slice(0, 2) : oks.slice(0, q === 9 || q === 7 ? 2 : 1)));
    if (info) out.push(...arr.filter(s => s.kind === "info").slice(0, 1));
  }
  return out.sort((a, b) => a.q - b.q);
}

// the publisher's home page: dozens of journals in unrelated fields (OMICS-like catalogues)
export function journalHomeSignal(html, host, htmlToText) {
  const text = htmlToText(html).slice(0, 40000);
  const titles = new Set();
  const re = /\b((?:International\s+|American\s+|British\s+|Global\s+|European\s+|Asian\s+)?Journal\s+of\s+[A-Z][A-Za-z&,\- ]{3,60})/g;
  let m;
  while ((m = re.exec(text)) && titles.size < 60) titles.add(m[1].trim().toLowerCase());
  const fields = FIELDS.filter(([, r]) => r.test(text)).map(([n]) => n);
  if (titles.size >= 10 && fields.length >= 7)
    return { q: 10, kind: "flag", note: "The publisher's home page lists many journals in unrelated fields", quote: "",
             detail: titles.size + " journal titles on " + host + ", in fields such as " + fields.slice(0, 5).join(", ") + "." };
  return null;
}
