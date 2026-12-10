// Still Open: signs on a funding page for the 10 questions of the Check a funding call page (10.12.2026, Dan 19:29).
//
// check.js calls analyseFunding() when the page sends k: "funding" (guide-funding.html), then fundingLookups(): the
// Internet Archive (since when the funder's own website exists; not for university, institute and platform sites,
// whose age says nothing about the funder). Free, no key, a short timeout; a failed lookup gives no sign.
//
// The signs are those of funding_check.py (the nightly check of funding calls) and of
// _staging/2026-12-07_funding/predatory-funding.md (section 3): a fee to receive the money (S1), scam payment channels
// (S2), a fee to apply (H1), awards tied to paying (H2), guaranteed selection or money (H3), visas promised (H4), bank
// or identity details at the start (H5), messaging apps for applications (H6), "Fellow" titles for a fee (H7), agents
// who apply for a fee (H8), "you have been selected" (W1), pressure (W2), "free money" (W3), cheap domains (W6),
// "Dear Esteemed" (W7); good signs: a university or research site (G2), a selection process (G3). Not signs by
// themselves (real calls do all of this): a fee that the funding covers ("covers tuition fees", "fee waiver"), a
// funder's own warning about scams, bank details for paying a stipend after the award, a society with a Gmail address.
// The internal lists (funding_watchlist.txt, predatory_domains.txt) are never sent here: the page itself gets only
// salted hashes of predatory_domains.txt (check-index.json), as for conferences.
//
// Funding questions (numbering of the page):
//   1 Who gives the money?                  2 Is this the funder's own website?
//   3 Who received it before?               4 How are people selected?
//   5 How did the call reach you?           6 Does applying cost anything?
//   7 Do you pay anything to receive it?    8 What does it ask you for, and when?
//   9 Is the money described plainly?      10 Is it an award or a title you pay for?
// A sign is {q, kind, note, quote, detail} as in check.js; kind: flag | ok | info; weak: true marks a good sign
// that rests on the page's own words (on its own it does not make the result green).

export const FUNDING_LOOKUP_TIMEOUT_MS = 3000;
const MAILTO = "conferences.hub.com@gmail.com";

const NEG = /\b(?:not|no|never|without|cannot|can't|won't|nor|neither|free of)\b[^.;:!?\n]{0,35}$/i;
const CAUTION = /\b(?:scams?|fraud(?:ulent|sters?)?|phishing|beware|be wary|wary of|warning|impersonat\w*|fake|never\s+(?:ask|pay|request|charge)|be careful|red flags?)\b/i;

// 1. who gives the money: public and academic funders, with their usual capitals
const FUNDER = /\bEuropean Research Council\b|\bERC\b|Marie\s+Sk[łl]odowska|\bMSCA\b|Horizon Europe|\bDeutsche Forschungsgemeinschaft\b|\bDFG\b|\bUKRI\b|\bESRC\b|\bAHRC\b|British Academy|Leverhulme|Wellcome|National Science Foundation|\bNSF\b|National Institutes of Health|\bNIH\b|National Endowment for the Humanities|\bNEH\b|\bACLS\b|Social Science Research Council|Humboldt Foundation|Alexander von Humboldt|Volkswagen ?(?:Stiftung|Foundation)|Fritz Thyssen|Gerda Henkel|\bSNSF\b|Swiss National Science Foundation|\bNWO\b|\bANR\b|\bFAPESP\b|\bSSHRC\b|Fulbright|Chevening|Erasmus\+|Erasmus Mundus|Open Society Foundations|Mellon Foundation|Max Planck/;
// a funder's name in the address of a site that is not one of its own (erc-grants.org): info, not a verdict, because
// national offices of some funders have their own domains (fulbright.de)
const FUNDER_HOSTS = [
  ["Fulbright", /(?:^|[.-])fulbright(?:[.-]|$)/, ["fulbright.org", "fulbrightprogram.org", "fulbright.org.uk", "fulbright.de", "fulbright.at", "fulbright.be", "fulbright.fr", "fulbright.it", "fulbright.es", "fulbright.nl", "fulbright.no", "fulbright.dk", "fulbright.fi", "fulbright.se", "fulbright.pl", "fulbright.cz", "fulbright.hu", "fulbright.pt", "fulbright.gr", "fulbright.ie", "fulbright.ca", "fulbright.org.au", "fulbright.org.nz", "fulbright.jp", "fulbright.or.kr", "state.gov", "iie.org"]],
  ["Chevening", /(?:^|[.-])chevening(?:[.-]|$)/, ["chevening.org", "gov.uk"]],
  ["Erasmus+", /(?:^|[.-])erasmus(?:plus|-plus|mundus)?(?:[.-]|$)/, ["europa.eu"]],
  ["the Marie Skłodowska-Curie Actions", /(?:^|[.-])(?:msca|marie-?curie|sklodowska)(?:[.-]|$)/, ["europa.eu"]],
  ["the European Research Council", /(?:^|[.-])erc-?(?:grants?|funding|europe)(?:[.-]|$)/, ["europa.eu"]],
  ["the Humboldt Foundation", /(?:^|[.-])humboldt-?(?:foundation|stiftung|fellowships?)(?:[.-]|$)/, ["humboldt-foundation.de", "avh.de"]],
  ["Wellcome", /(?:^|[.-])wellcome(?:[.-]|$)/, ["wellcome.org", "wellcome.ac.uk", "wellcomeconnectingscience.org", "wellcomecollection.org"]],
  ["the Leverhulme Trust", /(?:^|[.-])leverhulme(?:[.-]|$)/, ["leverhulme.ac.uk"]],
  ["the Gates Foundation", /(?:^|[.-])gates-?foundation(?:[.-]|$)/, ["gatesfoundation.org"]],
  ["the Open Society Foundations", /(?:^|[.-])opensociety(?:foundations)?(?:[.-]|$)/, ["opensocietyfoundations.org"]],
];
// research organisations whose domains are not .edu or .ac.xx (check.js knows those), and funders' own domains
const RESEARCH_HOSTS = /(?:^|\.)(?:europa\.eu|ukri\.org|thebritishacademy\.ac\.uk|leverhulme\.ac\.uk|wellcome\.org|nsf\.gov|nih\.gov|neh\.gov|grants\.gov|acls\.org|ssrc\.org|humboldt-foundation\.de|dfg\.de|snf\.ch|nwo\.nl|anr\.fr|fapesp\.br|sshrc-crsh\.gc\.ca|volkswagenstiftung\.de|fritz-thyssen-stiftung\.de|gerda-henkel-stiftung\.de|mellon\.org|opensocietyfoundations\.org|chevening\.org|mpg\.de|cnrs\.fr|ictp\.it|embo\.org|embl\.org|cern\.ch|eui\.eu|ias\.edu|wiko-berlin\.de|nias\.knaw\.nl|knaw\.nl|kb\.nl|fondation-maison-sciences-homme\.fr|fmsh\.fr|ihes\.fr)$/i;
// listing sites where others post calls: the call is not vouched for by the site
const LISTING_HOSTS = /(?:^|\.)(?:h-net\.org|hsozkult\.de|calenda\.org|philevents\.org|euraxess\.ec\.europa\.eu|ecrcentral\.org|researchprofessional\.com|opportunitydesk\.org|opportunitiesforyouth\.org|scholarshipsads\.com|scholars4dev\.com|afterschoolafrica\.com|youthop\.com|scholarshipportal\.com|findaphd\.com|academicpositions\.com|jobs\.ac\.uk|inomics\.com|linkedin\.com|facebook\.com|x\.com|twitter\.com)$/i;
const FORM_HOSTS = /(?:^|\.)(?:forms\.gle|docs\.google\.com|forms\.office\.com|forms\.cloud\.microsoft|typeform\.com|jotform\.com|surveymonkey\.com)$/i;
const CHEAP_TLDS = new Set(["online", "xyz", "site", "top", "icu", "buzz", "club", "website", "space", "store", "shop", "click", "link", "vip"]);
const FREEMAIL = /(?:^|\.)(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|live|aol|icloud|163|126|qq|yandex|proton(?:mail)?|rediffmail)\.[a-z.]+$|^(?:mail\.ru|yandex\.ru)$/i;
const UNI_NAMED = /\b(?:Universit(?:y|à|ät|é|at|eit|ad)\s+(?:of\s+|degli\s+Studi\s+(?:di\s+)?|di\s+|de\s+|du\s+)?[A-ZÀ-Ý][\w'’-]+|[A-ZÀ-Ý][\w'’-]+\s+(?:University|Universität|Université|Institute|College)\b|Institut(?:e)?\s+(?:of|for|de|für|du)\s+[A-ZÀ-Ý][\w'’-]+|Department\s+of\s+[A-Z]|Faculty\s+of\s+[A-Z])/;
// H6: applications or payments through a messaging app
const MESSENGER = /\b(?:WhatsApp|Telegram|Viber|WeChat|Signal)\b/;
const MESSENGER_ACT = /\b(?:apply|application|send|submit|register|contact|message|pay|payment|text)\w*\b/i;

// 3. who received it before
const PAST = /\b(?:past|previous|former|current|recent)\s+(?:fellows|grantees|grant\s+holders|award(?:ee|ho)?s?|awardees|recipients|scholars|holders|winners|cohorts?|laureates)\b|\b(?:funded|supported)\s+projects\b|\b(?:list|directory)\s+of\s+(?:fellows|grantees|recipients|awardees|scholars)\b|\b(?:our|meet\s+the)\s+(?:fellows|grantees|scholars)\b/i;

// 4. selection
const SELECTED = /\byou\s+have\s+(?:been\s+)?(?:selected|shortlisted|nominated|chosen|approved|won)\b|\bcongratulations[^.\n]{0,60}\b(?:selected|shortlisted|approved|won|beneficiar\w*|winner|awarded)\b|\byou\s+(?:are|have\s+been)\s+(?:eligible|qualified)\s+(?:for|to\s+receive)\s+(?:a|an|the)?\s*(?:free\s+)?(?:grant|award|funds?|scholarship)\b/i;
const GUARANTEED = /\b(?:100\s?%|fully)\s+guaranteed\b|\bguaranteed\s+(?:selection|approval|funding|grant|scholarship|award|admission|acceptance)\b|\b(?:selection|approval|funding|scholarship|grant|award)\s+(?:is\s+)?guaranteed\b|\beveryone\s+who\s+applies\s+(?:receives|gets|will\s+(?:receive|get))\b|\bmoney[- ]back\s+guarantee\b/i;
const PROCESS = /\bpeer[- ]review\w*\b|\b(?:review|selection|evaluation|assessment|grants?|award)\s+(?:panel|committee|board)s?\b|\b(?:independent|external)\s+(?:reviewers?|assessors?|referees?|experts?)\b|\bselection\s+criteria\b|\b(?:assessed|evaluated|reviewed)\s+(?:by|against)\b|\bshortlisted\s+(?:applicants|candidates)\s+(?:will|are)\b/i;
const APPLY_WORDS = /\b(?:research\s+(?:proposal|project|plan|statement)|project\s+(?:proposal|description|outline)|statement\s+of\s+(?:purpose|research)|CV|curriculum vitae|references?|referees?|letters?\s+of\s+(?:reference|recommendation)|writing\s+sample)\b/i;

// 5. how the call reached you
const SOLICIT = /\bDear\s+(?:Esteemed|Distinguished|Respected|Beneficiary|Winner|Grantee|Applicant\s+\d|Lucky)\b|\besteemed\s+(?:researchers?|scholars?|academicians?|applicants?|professors?)\b/i;
const PRESSURE = /\bwithin\s+(?:24|48|72|twenty[- ]four|forty[- ]eight|seventy[- ]two)\s+hours\b|\b(?:act|apply|pay|respond|reply|claim)\s+(?:now|immediately|today|urgently)\b|\b(?:limited|few)\s+(?:slots|spots)\s+(?:left|remaining|available)\b|\bapply\s+now\s+to\s+secure\b/i;

// 6. a fee to apply (fees that the funding covers or that belong to an event or a journal are not counted)
const APP_FEE = /\b(?:application|applicant|processing|administrative|admin|submission|evaluation|screening|selection)\s+(?:fee|charge)s?\b|\b(?:registration|entry)\s+(?:fee|charge)s?\b(?=[^.\n]{0,60}\b(?:scholarship|grant|fellowship|award|funding)\b)|\bfee\s+(?:to|for)\s+(?:apply|application|be\s+(?:selected|considered))\b|\bpay\b[^.\n]{0,40}\bto\s+(?:apply|be\s+(?:selected|considered|shortlisted))\b/i;
const NOT_APP_FEE = /(?<!non-)\brefund\w*|\bcancel\w*|\bminus\b|\bless\s+an?\b|\bdeduct\w*|\bper\s+(?:order|ticket)\b|\bAPCs?\b|\barticle\s+processing\b|\bpayment\s+processing\b|\btransaction\b/i;
const COVER = /\bcover\w*|\breimburs\w*|\bwaive\w*|\bwaiver|\binclud\w*|\bpaid\s+by\b|\bwill\s+pay\b|\bpays\b|\bfunded\b|\btowards\s+the\s+cost|\bcontribution\s+to\b|\bexempt/i;
const AGENT_FEE = /\b(?:consultancy|consultation|service|agent|agency|processing)\s+(?:fee|charge)s?\b[^.\n]{0,80}\b(?:scholarship|grant|fellowship|funding)\b|\bwe\s+(?:will\s+)?(?:process|handle|prepare|submit)\s+your\s+(?:scholarship|grant|fellowship)\s+application\b/i;
const NO_APP_FEE = /\bno\s+(?:application|applicant|processing|submission)\s+fees?\b|\bfree\s+(?:of\s+charge\s+)?to\s+apply\b|\bapplying\s+is\s+free\b|\bthere\s+is\s+no\s+(?:fee|charge)\s+(?:to|for)\s+(?:apply|applying|application)\b|\bwithout\s+(?:an\s+)?application\s+fee\b/i;

// 7. a fee to receive the money, scam payment channels
const FEE_TO_RECEIVE = [
  /(?<!article )(?<!payment )(?<!card )\b(?:processing|release|clearance|transfer|handling|delivery|shipping|activation|insurance|courier|stamp[- ]duty|verification|disbursement|redemption)\s+(?:fee|charge|cost)s?\b/i,
  /\bpay\w*\b[^.\n]{0,80}\b(?:to|before|in\s+order\s+to)\s+(?:receive|claim|release|collect|activate|unlock)\b[^.\n]{0,40}\b(?:award|grant|funds?|scholarship|fellowship|prize|money|payment|certificate)\b/i,
];
const AWARD_WORD = /\b(?:award|grant|funds?|funding|scholarship|fellowship|prize|payout|certificate|trophy|plaque|cheque|check|money)\b/i;
const COVER_S1 = /\bcover\w*|\breimburs\w*|\bwaive\w*|\bwaiver|\bpaid\s+by\b|\bwill\s+pay\b|\bpays\s+for\b|\bfunded\b|\btowards\b|\beligible\s+costs?\b|\bbudget\b/i;
const PAY_METHOD = /\b(?:gift\s*cards?|iTunes\s+cards?|Google\s+Play\s+cards?|Steam\s+cards?|prepaid\s+(?:debit\s+)?cards?|reload(?:able)?\s+cards?|Western\s+Union|MoneyGram|bitcoins?|USDT|cryptocurrenc(?:y|ies)|crypto\s+wallet)\b/i;
const PAY_WORD = /\b(?:pay|paid|payment|send|fee|transfer|purchase|buy|deposit|load)\w*\b/i;

// 8. personal and bank data at the start
const DATA_ASK = /\b(?:bank\s+(?:account\s+)?(?:details|number|information|info)|account\s+number|routing\s+number|sort\s+code|IBAN|credit\s+card\s+(?:details|number)|card\s+number|CVV|social\s+security\s+number|\bSSN\b|PIN\s+(?:code|number)|online\s+banking\s+(?:password|login))\b/i;
const DATA_ACT = /\b(?:send|provide|submit|enter|fill\s+in|give|share|forward|email|attach|upload)\w*\b/i;
const DATA_LATER = /\b(?:after|once|upon|following)\s+(?:the\s+)?(?:award|acceptance|selection|being\s+selected|you\s+(?:are|have\s+been)\s+(?:selected|awarded|accepted))\b|\bif\s+(?:you\s+are\s+)?(?:successful|selected|awarded)\b|\bsuccessful\s+(?:applicants|candidates)\b|\bgrant\s+agreement\b|\bcontract\b|\bpayroll\b|\bstipend\s+(?:is|will\s+be)\s+paid\b/i;

// 9. the money described plainly or not
const FREE_MONEY = /\bfree\s+(?:grant\s+)?money\b|\bnever\s+(?:have\s+to\s+)?(?:pay|repay)\s+(?:it\s+)?back\b|\bno\s+(?:need\s+to\s+)?repay\w*\b[^.\n]{0,40}\b(?:no\s+(?:conditions|questions)|for\s+any\s+purpose|personal\s+use)\b|\bfor\s+(?:any|personal)\s+(?:purpose|use)\b[^.\n]{0,40}\b(?:grant|funds?|money)\b|\b(?:grant|funds?|money)\b[^.\n]{0,40}\bfor\s+(?:any|personal)\s+(?:purpose|use)\b/i;
const VISA_PROMISE = /\b(?:visa|visas|work\s+permit|study\s+permit|residence\s+permit)\s+(?:is\s+|are\s+)?(?:guaranteed|assured)\b|\bguaranteed\s+(?:visas?|work\s+permits?|study\s+permits?|admission)\b|\b100\s?%\s+visa\b|\bvisa\s+(?:success|approval)\s+(?:rate|guarantee)\b/i;
const MONEY = /(?:US\s?\$|USD|\$|€|EUR|£|GBP|CHF|SEK|NOK|DKK|CAD|AUD|JPY|¥)\s?\d[\d.,]*(?:\s?(?:k|K|000))?|\b\d[\d.,]*\s?(?:USD|EUR|GBP|CHF|SEK|NOK|DKK|CAD|AUD|euros?|dollars|pounds)\b/;
const MONEY_NEAR = /\b(?:grant|award|stipend|fellowship|scholarship|funding|salary|allowance|bursary|up\s+to|per\s+(?:month|year|annum)|a\s+(?:month|year)|monthly|annually)\b/i;
const RULES = /\b(?:eligibility|eligible|who\s+can\s+apply|terms\s+and\s+conditions|conditions\s+of\s+(?:award|the\s+grant)|guidelines\s+for\s+applicants|(?:final|progress|annual)\s+reports?|reporting\s+(?:requirements|obligations))\b/i;

// 10. awards and titles for a fee
const AWARD_MILL = /\b(?:best|outstanding|excellence|young|distinguished|lifetime|international|global)\s+(?:researcher|scientist|scholar|professor|teacher|faculty|paper|research|achievement|innovator|educator)\s+awards?\b|\b(?:awards?\s+ceremony|nominat\w+\s+(?:for|to)\s+(?:the|an?)\s+[^.\n]{0,40}\baward)\b/i;
const AWARD_PAY = /\b(?:registration|nomination|participation|membership|processing|shipping|handling|courier|certificate|plaque|trophy|memento)\s+(?:fee|charge|cost)s?\b|\bpay\w*\b[^.\n]{0,60}\b(?:certificate|trophy|plaque|memento|medal|ceremony)\b|\b(?:certificate|trophy|plaque|memento)\b[^.\n]{0,60}\b(?:fee|charge|cost|price|USD|EUR|\$|€)\b/i;
const FELLOW_TITLE = /\b(?:fellowship|membership|joining|annual|lifetime)\s+(?:fee|subscription|dues)\b[^.\n]{0,100}\b(?:Fellow|FRS|title|post-?nominal|academy|society)\b|\b(?:become|elected|admitted)\s+(?:a\s+)?Fellow\s+of\s+(?:the\s+)?[A-Z][\w ]{2,60}?(?:Academy|Society|Institute)\b[^.\n]{0,120}\b(?:fee|pay\w*|USD|EUR|\$|€)\b|\blifetime\s+fellowship\b/i;

// --- helpers ------------------------------------------------------------------------------------------
function findAt(text, re) {
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length, match: m[0] } : null;
}

// the sentence around a match
function sentence(text, index, length) {
  let a = index, b = index + length;
  while (a > 0 && index - a < 300 && !/[.!?\n]/.test(text[a - 1])) a--;
  while (b < text.length && b - index < 300 && !/[.!?\n]/.test(text[b])) b++;
  return text.slice(a, b);
}

// a match without "not/no/without" just before it and not in a sentence that warns about scams; keep(m, sent) may
// reject a match by its sentence
function affirmative(text, re, keep) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m, n = 0;
  while ((m = g.exec(text)) && n++ < 40) {
    if (m[0].length === 0) { g.lastIndex++; continue; }
    if (NEG.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    if (CAUTION.test(text.slice(Math.max(0, m.index - 160), m.index))) continue;
    const sent = sentence(text, m.index, m[0].length);
    if (CAUTION.test(sent)) continue;
    if (keep && !keep(m, sent)) continue;
    return { index: m.index, length: m[0].length, match: m[0] };
  }
  return null;
}

export function hostMatches(host, dom) {
  return host === dom || host.endsWith("." + dom);
}

// e-mail addresses from each "@" of the text and of mailto: links (a regular expression over the page is slow)
function mailsIn(text, html) {
  const out = new Set();
  const scan = src => {
    let i = src.indexOf("@");
    while (i !== -1 && out.size < 30) {
      let a = i, b = i + 1;
      while (a > 0 && i - a < 64 && /[\w.+-]/.test(src[a - 1])) a--;
      while (b < src.length && b - i < 120 && /[\w.-]/.test(src[b])) b++;
      const cand = src.slice(a, b).replace(/[.-]+$/, "");
      if (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}$/.test(cand) && !/\.(?:png|jpe?g|gif|svg|webp)$/i.test(cand))
        out.add(cand.toLowerCase());
      i = src.indexOf("@", i + 1);
    }
  };
  scan(text);
  let k = html.indexOf("mailto:");
  while (k !== -1 && out.size < 30) { scan(html.slice(k + 7, k + 7 + 200)); k = html.indexOf("mailto:", k + 7); }
  return [...out];
}

// --- the page -------------------------------------------------------------------------------------------
// opts: academic (the host is a university or institute site, from check.js), platform (a site builder, social
// network or event platform, from check.js)
export function analyseFunding(html, text, pageUrl, quoteAt, title, opts = {}) {
  const signals = [];
  const add = (q, kind, note, hit, detail, weak) => {
    let quote = hit ? quoteAt(text, hit.index, hit.length) : "";
    if (quote && quote.replace(/…/g, "").trim().length <= hit.length + 12) quote = "";  // just a name, no sentence
    if (!quote && hit && !detail) detail = text.substr(hit.index, hit.length).replace(/\s+/g, " ").trim() + ".";
    const s = { q, kind, note, quote, detail: detail || "" };
    if (weak) s.weak = true;
    signals.push(s);
  };
  let host = "";
  try { host = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, ""); } catch (e) { /* no host */ }
  const listing = LISTING_HOSTS.test(host);
  const research = RESEARCH_HOSTS.test(host);
  const academic = !listing && (!!opts.academic || research);
  const form = FORM_HOSTS.test(host);

  // 1. who gives the money
  const fund = FUNDER.exec(text);
  if (fund) {
    add(1, "ok", "Names a public or academic funder", { index: fund.index, length: fund[0].length }, "", true);
    if (!academic) add(1, "info", "Names " + fund[0] + ": open its own website yourself and check that it lists this call", null, "");
  }
  for (const [name, rx, doms] of FUNDER_HOSTS) {
    if (!host || !rx.test(host) || doms.some(d => hostMatches(host, d)) || academic) continue;
    add(1, "info", "The address uses the name of " + name + ", but is not one of its main websites: check that " + name +
        " links to it", null, host + ".");
    break;
  }

  // 2. the website
  if (listing) add(2, "info", "This is a listing site where others post calls: open the funder’s own website and check it too",
                   null, host + ".");
  else if (form) add(2, "info", "This is an application form: open the funder’s own website and check it too", null, host + ".");
  else if (academic) add(2, "ok", "The page is on a university, research institute or funder website", null, host);
  const tld = host.split(".").pop();
  if (CHEAP_TLDS.has(tld) && !academic) add(2, "flag", "The website is on a cheap generic domain", null, host + ".");
  const mails = mailsIn(text, html);
  if (mails.length && mails.every(e => FREEMAIL.test(e.split("@")[1]))) {
    const at = text.toLowerCase().indexOf(mails[0]);
    const near = at >= 0 ? text.slice(Math.max(0, at - 250), at + mails[0].length + 250) : "";
    if (UNI_NAMED.test(near) || academic)
      add(2, "info", "Gives only a free email address, next to a university or institute: check the person on that institution’s website",
          null, mails.slice(0, 2).join(", ") + ".");
    else add(2, "flag", "Gives only a free email address", null, mails.slice(0, 2).join(", ") + ".");
  }
  const msg = affirmative(text, MESSENGER, (m, sent) => MESSENGER_ACT.test(sent));
  if (msg) add(2, "flag", "Asks you to apply, send documents or pay through a messaging app", msg);

  // 3. who received it before
  const past = findAt(text, PAST);
  if (past) {
    add(3, "ok", "Mentions earlier holders or funded projects", past, "", true);
    add(3, "info", "Mentions earlier holders: look two or three of them up and check that they mention this funding", null, "");
  }

  // 4. selection
  const sel = affirmative(text, SELECTED, (m, sent) => !/\b(?:recipients|awardees|winners|fellows)\s+(?:are|were|have\s+been)\b|\bhas\s+been\s+awarded\b/i.test(sent));
  if (sel) add(4, "flag", "Tells you that you have been selected or have won, without an application", sel);
  const gu = affirmative(text, GUARANTEED);
  if (gu) add(4, "flag", "Promises that selection or the money is guaranteed", gu);
  const proc = findAt(text, PROCESS), aw = findAt(text, APPLY_WORDS);
  if (proc && aw) add(4, "ok", "Describes how applications are selected", proc, "", true);

  // 5. how the call reached you
  const sol = SOLICIT.exec(text);
  if (sol) add(5, "flag", "Written like an unsolicited message", { index: sol.index, length: sol[0].length });
  const pr = affirmative(text, PRESSURE);
  if (pr) add(5, "flag", "Pushes you to answer or pay quickly", pr);

  // 6. a fee to apply
  // a fee "to release the funds" is question 7, not a fee to apply
  const fee = affirmative(text, APP_FEE, (m, sent) => !COVER.test(sent) && !NOT_APP_FEE.test(sent) &&
                         !/\b(?:receive|release|claim|collect|unlock|disburse|ship)\w*\b/i.test(sent));
  if (fee) add(6, "flag", "Asks for a fee to apply or to be selected", fee);
  const agent = affirmative(text, AGENT_FEE);
  if (agent) add(6, "flag", "An agent or service applies for you for a fee", agent);
  const nofee = findAt(text, NO_APP_FEE);
  if (nofee && !fee) add(6, "ok", "Says applying is free", nofee, "", true);

  // 7. a fee to receive the money, payment channels
  let recv = null;
  for (const re of FEE_TO_RECEIVE) {
    recv = affirmative(text, re, (m, sent) => AWARD_WORD.test(sent) && !COVER_S1.test(sent) && !NOT_APP_FEE.test(sent));
    if (recv) break;
  }
  if (recv) add(7, "flag", "Asks for a fee to receive, release or send the money", recv);
  const pay = affirmative(text, PAY_METHOD, (m, sent) => PAY_WORD.test(sent));
  if (pay) add(7, "flag", "Asks for payment by gift card, money transfer or cryptocurrency", pay);

  // 8. data at the start
  const data = affirmative(text, DATA_ASK, (m, sent) => DATA_ACT.test(sent) && !DATA_LATER.test(sent));
  if (data) add(8, "flag", "Asks for bank, card or identity numbers before any decision", data);

  // 9. the money
  const free = affirmative(text, FREE_MONEY);
  if (free) add(9, "flag", "Offers money with no conditions or for any purpose", free);
  const visa = affirmative(text, VISA_PROMISE);
  if (visa) add(9, "flag", "Promises a visa or a permit with the money", visa);
  let amount = null;
  const gm = new RegExp(MONEY.source, "g");
  let mm, k = 0;
  while ((mm = gm.exec(text)) && k++ < 60) {
    if (MONEY_NEAR.test(text.slice(Math.max(0, mm.index - 80), mm.index + mm[0].length + 80))) {
      amount = { index: mm.index, length: mm[0].length };
      break;
    }
  }
  const rules = findAt(text, RULES);
  if (amount && rules && !free) add(9, "ok", "States the amount and the rules", amount, "", true);

  // 10. awards and titles for a fee
  const mill = affirmative(text, AWARD_MILL, (m, sent) => AWARD_PAY.test(text.slice(Math.max(0, m.index - 600), m.index + 600)));
  if (mill) add(10, "flag", "An award that comes with a fee, a certificate or a ceremony", mill);
  const fellow = affirmative(text, FELLOW_TITLE);
  if (fellow) add(10, "flag", "A “Fellow” title that comes with a fee", fellow);

  return { signals, found: { host, academic, listing, platform: !!opts.platform, form } };
}

// --- the Internet Archive: since when the funder's own website exists ---------------------------------------
async function getJson(url, fetchImpl, ms = FUNDING_LOOKUP_TIMEOUT_MS) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetchImpl(url, { signal: ctl.signal, headers: { "accept": "application/json",
      "user-agent": "StillOpenCheck/1.0 (+https://stillopen.org/guide; mailto:" + MAILTO + ")" } });
    if (!r.ok) return null;
    return { status: r.status, body: await r.json() };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function fundingLookups(found, fetchImpl, now = new Date().getUTCFullYear()) {
  const out = [];
  if (!found.host || found.academic || found.listing || found.platform || found.form) return out;
  const r = await getJson("https://archive.org/wayback/available?url=" + encodeURIComponent(found.host) + "&timestamp=19960101", fetchImpl);
  if (!r) return out;   // no answer: no sign
  const ts = r.body && r.body.archived_snapshots && r.body.archived_snapshots.closest && r.body.archived_snapshots.closest.timestamp;
  const first = ts ? +String(ts).slice(0, 4) : 0;
  if (!first)
    out.push({ q: 3, kind: "info", note: "The Internet Archive has never saved this website: look for earlier holders of the money elsewhere",
               quote: "", detail: found.host + "." });
  else if (now - first >= 3)
    out.push({ q: 3, kind: "ok", note: "The website has existed for years", quote: "",
               detail: "first saved by the Internet Archive in " + first + "." });
  else
    out.push({ q: 3, kind: "info", note: "The Internet Archive first saved this website in " + first +
               ": a new funder can be genuine, so look for earlier holders or the funder’s other work",
               quote: "", detail: found.host + "." });
  return out;
}
