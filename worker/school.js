// Still Open: signs on a school page for the 10 school questions of the Check a school page (08.12.2026).
//
// check.js calls analyseSchool() when the page sends k: "schools" (guide-schools.html), then schoolLookups(): the
// Internet Archive (since when the school's own website exists; not for university, institute and platform sites,
// whose age says nothing about the school). Free, no key, a short timeout; a failed lookup gives no sign.
//
// The signs are those of school_check.py (the nightly check of school calls), see
// _staging/2026-12-07_schools/predatory-schools.md (sections 2-4): brand borrowing (H1, H6), "fully funded" with
// a fee (S2), scam payment channels (S3), visa promises (S4), selling a title or a paper (H2), course sales (H3),
// hotel through the organiser's agent (H4), "you have been selected" (H5), certificates and credits (W1-W3), webmail
// only (W4), many fields (W5), marketing words (W6), a company as organiser (W7). Not signs by themselves (real
// schools do all of this): a fee, even a high one; first come, first served; a certificate of attendance; a visa
// letter after acceptance; an online format; a first edition; an organiser that is not a university.
//
// School questions (numbering of the page; Dan approved them on 08.12.2026, 22:48):
//   1 Who runs it?                          2 Is this the school's own website?
//   3 Who teaches?                          4 Were there earlier schools?
//   5 How are participants selected?        6 How did the call reach you?
//   7 What does it cost, and for what?      8 What about travel and the visa?
//   9 What do you get at the end?          10 Is the programme focused?
// A sign is {q, kind, note, quote, detail} as in check.js; kind: flag | ok | info; weak: true marks a good sign
// that rests on the page's own words (on its own it does not make the result green).

export const SCHOOL_LOOKUP_TIMEOUT_MS = 3000;
const MAILTO = "conferences.hub.com@gmail.com";

const NEG = /\b(?:not|no|never|without|cannot|can't|nor|free of)\b[^.;:!?\n]{0,30}$/i;
const CAUTION = /\b(?:wary|beware|avoid|scams?|fraud(?:ulent)?|warning signs?|red flags?|be careful)\b/i;
const MONEY = "(?:US\\s?\\$|USD|\\$|€|EUR|£|GBP|INR|₹|NGN|₦|CHF)\\s?\\d|\\d+(?:[.,]\\d+)?\\s?(?:USD|EUR|GBP|INR|NGN|CHF|dollars|euros?)\\b";

// 1. who runs it
const DISCLAIMER = /\b(?:is\s+|are\s+)?(?:not|in no way)\s+(?:part of\s+or\s+otherwise\s+)?(?:formally\s+|officially\s+)?(?:affiliated|associated|connected|endorsed|sponsored)\b[^.\n]{0,60}\b(?:universit|college|united nations|UN\b)|\bno\s+formal\s+(?:connection|affiliation|link)s?\s+with\b|\bindependent\s+(?:of|from)\s+(?:the\s+)?(?:University|UN|United Nations)\b/i;
const COMPANY = /\b(?:Organi[sz]ed|Run|Operated|Offered|Provided|Hosted)\s+by\s+[A-Z][\w&.'’ -]{2,60}?,?\s+(?:LLC|L\.L\.C\.|Ltd\.?|Limited|Inc\.?|LLP|Pvt\.?\s+Ltd\.?|OÜ|GmbH|S\.?R\.?L\.?)(?![\w])/;
const ACADEMIC_WORDS = /universit|universität|université|universidad|università|hochschule|college|\binstitut(?:e|o)?\b|academy of sciences|society|association|\bCNRS\b|Max Planck|\bICTP\b|\bEMBO\b|\bEMBL\b|\bCERN\b|\bIAEA\b|research cent(?:re|er)|COST Action/i;
const ORGANISED_BY = /\b(?:[Oo]rgani[sz]ed|[Cc]o-organi[sz]ed|[Hh]osted|[Cc]onvened|[Rr]un|[Oo]ffered)\s+(?:jointly\s+)?by\s+(?:the\s+)?[^.\n]{0,80}?\b(?:Universit\S*|Institut\S*|College|Society|Association|Academy|Laboratory|Network|Centre|Center|Foundation|School of)\b/;
// public and academic funders, with their usual capitals (acronyms in lower case are other words)
const FUNDER = /\bCOST\s+(?:Action|Training School)\b|\bERC\b|European Research Council|Marie\s+Sk[łl]odowska|\bMSCA\b|Horizon (?:Europe|2020)|\bDFG\b|Deutsche Forschungsgemeinschaft|\bESRC\b|\bNSF\b|National Science Foundation|\bNIH\b|\bEMBO\b|\bICTP\b|\bIAEA\b|\bDAAD\b|Volkswagen ?(?:Stiftung|Foundation)|Wellcome(?: Trust)?\b|Blended Intensive Programme|Erasmus\+/;
// H6 (Dan, 08.12.2026 22:20): a famous university's name as the name of the school or as its organiser, on a
// website that is not the university's. Commercial "Oxford" or "Cambridge" schools rent a college and borrow the
// name; the university's own schools are on its domain. Brand names keep their case ("MIT", not German "mit").
const BRANDS = [
  ["Oxford", "Oxford(?!\\s+Brookes)", ["ox.ac.uk"]],
  ["Cambridge", "Cambridge(?!\\s+(?:Analytica|Assessment|English|Judge))", ["cam.ac.uk"]],
  ["Harvard", "Harvard", ["harvard.edu"]],
  ["Stanford", "Stanford", ["stanford.edu"]],
  ["Yale", "Yale", ["yale.edu"]],
  ["Princeton", "Princeton", ["princeton.edu"]],
  ["MIT", "MIT|Massachusetts\\s+Institute\\s+of\\s+Technology", ["mit.edu"]],
  ["LSE", "LSE|London\\s+School\\s+of\\s+Economics", ["lse.ac.uk"]],
  ["Sorbonne", "Sorbonne", ["sorbonne-universite.fr", "pantheonsorbonne.fr", "sorbonne-nouvelle.fr", "univ-paris1.fr", "sorbonne.fr"]],
  ["ETH Zurich", "ETH\\s+Z(?:u|ü)rich", ["ethz.ch"]],
].map(([name, rx, doms]) => ({
  name, doms,
  // the brand, up to three words, then a school word ("Oxford Royale Summer School", not "Summer School in Oxford")
  school: new RegExp("\\b(?:" + rx + ")\\b((?:[\\s-]+[\\w&'’]+){0,3}?)\\s+(?:[Ss]ummer|[Ww]inter|[Ss]pring|[Aa]utumn|[Ii]nternational|[Ii]ntensive|[Aa]cademic|[Gg]lobal|[Pp]re-?[Cc]ollege|SUMMER|WINTER)?\\s*(?:[Ss]chools?|[Pp]rogrammes?|[Pp]rograms?|[Aa]cadem(?:y|ies)|[Ii]nstitutes?|[Cc]ourses?|[Cc]amps?|[Ss]essions?|SCHOOLS?|PROGRAMMES?|PROGRAMS?|COURSES?)\\b"),
  org: new RegExp("\\b(?:[Uu]niversity\\s+of\\s+(?:" + rx + ")|(?:" + rx + ")\\s+[Uu]niversity(?!\\s+[Pp]ress))\\b"),
  taught: new RegExp("\\b(?:taught|led|delivered|tutored)\\s+by\\s+(?:[\\w-]+\\s+){0,3}?(?:" + rx + ")\\b"),
}));
// application forms are not the school's website
const FORM_HOSTS = /(?:^|\.)(?:forms\.gle|docs\.google\.com|forms\.office\.com|forms\.cloud\.microsoft|typeform\.com|jotform\.com|surveymonkey\.com|eventbrite\.[a-z.]+)$/i;

// 2. the website
// research organisations whose domains are not .edu or .ac.xx (check.js knows those)
const RESEARCH_HOSTS = /(?:^|\.)(?:ictp\.it|embo\.org|embl\.org|embl\.de|cnrs\.fr|mpg\.de|cern\.ch|iaea\.org|gesis\.org|ecpr\.eu|wellcomeconnectingscience\.org|ku\.dk|uva\.nl|kuleuven\.be|ethz\.ch|epfl\.ch|eui\.eu|cost\.eu|inria\.fr|inserm\.fr|cnr\.it|csic\.es|fz-juelich\.de|helmholtz\.de|leibniz-gemeinschaft\.de|fraunhofer\.de|ihes\.fr|sissa\.it|ist\.ac\.at|oeaw\.ac\.at|ias\.edu|simonsfoundation\.org|santafe\.edu|fields\.utoronto\.ca|msri\.org|slmath\.org)$/i;
// listing sites where others post their events: the call is not vouched for by the site
const LISTING_HOSTS = /(?:^|\.)(?:ncrm\.ac\.uk|h-net\.org|hsozkult\.de|calenda\.org|philevents\.org|linguistlist\.org|fens\.org|inomics\.com|evoldir\.net|ipsa\.org|healtheconomics\.org|call-for-papers\.sas\.upenn\.edu|egu\.eu|euraxess\.ec\.europa\.eu|opportunitydesk\.org|youthworkshub\.org|opportunitiesforyouth\.org|scholarshipsads\.com|academiamag\.com)$/i;
// generic top-level domains that are cheap to register; .info, .pro and .live are left out: many genuine sites use them
const CHEAP_TLDS = new Set(["online", "xyz", "site", "top", "icu", "buzz", "club", "website", "space", "store", "shop", "click", "link", "vip"]);
// a named university or institute ("Università degli Studi di Padova", "Department of Chemistry"), not "your university"
const UNI_NAMED = /\b(?:Universit(?:y|à|ät|é|at|eit|ad|y\s+College)\s+(?:of\s+|degli\s+Studi\s+(?:di\s+)?|di\s+|de\s+|du\s+|des\s+)?[A-ZÀ-Ý][\w'’-]+|(?!(?:Summer|Winter|Spring|Autumn)\s)[A-ZÀ-Ý][\w'’-]+\s+(?:University|Universität|Université|Institute|College)\b|Institut(?:e)?\s+(?:of|for|de|für|du)\s+[A-ZÀ-Ý][\w'’-]+|Dipartimento\s+di|Department\s+of\s+[A-Z]|Faculty\s+of\s+[A-Z])/;
const FREEMAIL = /(?:^|\.)(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|live|aol|icloud|163|126|qq|yandex|proton(?:mail)?|rediffmail)\.[a-z.]+$|^(?:mail\.ru|yandex\.ru)$/i;

// 3. who teaches
const TITLED_NAME = /\b(?:Prof(?:essor)?\.?|Dr\.?|Assoc\.\s+Prof\.?|Associate\s+Professor)\s+([A-ZÀ-Ý][a-zà-ÿ'’-]+(?:\s+(?:[A-Z]\.\s*)?[A-ZÀ-Ý][a-zà-ÿ'’-]+){0,2})/g;
// "Faculty" is left out: it is also a department ("Faculty of Science")
const LECTURERS_HEAD = /\b(?:[Ll]ecturers|[Ii]nstructors|[Tt]utors|[Tt]eachers|[Ss]peakers|[Tt]eaching\s+staff|[Cc]ourse\s+(?:leaders?|directors?|organi[sz]ers)|[Tt]rainers|[Ff]acilitators)\b/;
const AFFIL = /\b(?:Universit[a-zéà]*|Institut[a-z]*|College|CNRS|INRIA|Max Planck|ETH|EPFL|CERN|EMBL|ICTP|Hochschule|École|Ecole)\b/g;
// "leading experts" and "distinguished scholars" are common in real calls; only the sales words are a sign
const FACULTY_HYPE = /\b(?:world[- ]class|world[- ]renowned|world[- ]famous|renowned|award[- ]winning|top)\s+(?:faculty|professors|tutors|instructors|lecturers|academics|educators)\b/i;
// a link to a page of lecturers or speakers: the names are there, not on this page
const LECTURERS_LINK = /<a\b[^>]*>\s*(?:Our\s+)?(?:Speakers|Lecturers|Faculty|Tutors|Instructors|Teachers|Teaching\s+staff|Trainers|Invited\s+speakers)\s*<\/a>/i;

// 4. earlier schools
const PAST = /\b(?:previous|past|earlier)\s+(?:editions|schools|years|courses|programmes|programs|sessions)\b|\b(?:[2-9]|[1-9]\d)(?:st|nd|rd|th)\s+(?:edition|annual|international|(?:[\w-]+\s+){0,3}?(?:summer|winter|spring|autumn|training)\s+school)\b|\bsince\s+(?:19|20)\d\d\b|\b(?:held|run|organi[sz]ed)\s+(?:every\s+year|annually)\s+since\b/i;

// 5. selection
const SELECTED = /\byou\s+have\s+been\s+(?:selected|shortlisted|nominated|chosen)\b|\bcongratulations[^.\n]{0,40}\b(?:selected|shortlisted)\b/i;
const APP_CV = /\b(?:CV|curriculum vitae|résumé)\b/i;
const APP_MORE = /\b(?:motivation(?:al)?\s+(?:letter|statement)|letter\s+of\s+motivation|cover(?:ing)?\s+letter|statement\s+of\s+(?:purpose|interest)|reference\s+letter|letter\s+of\s+(?:reference|recommendation\s+from)|referees?|abstract|research\s+(?:proposal|project|summary|statement))\b/i;
const PLACES = /\b(?:up\s+to|maximum\s+of|max\.?|limited\s+to|a\s+total\s+of|about|around)?\s*(\d{1,3})\s+(?:participants|students|places|trainees|candidates|attendees|fellows)\b/i;
const APP_DEADLINE = /\b(?:application|applications|apply|registration)\b[^.\n]{0,60}?\b(?:deadline|by|before|until|close[sd]?)\b/i;
const SALE = [
  ["self-paced", /\bself[- ]paced\b/i], ["next cohort", /\bnext\s+cohort\b/i], ["enrol now", /\benrol+\s+(?:now|today)\b/i],
  ["lifetime access", /\blifetime\s+access\b/i], ["add to cart", /\badd\s+to\s+(?:cart|basket)\b/i], ["buy now", /\bbuy\s+now\b/i],
  ["pay for registration", /\bpay\s+for\s+registration\b/i], ["pay now", /\bpay\s+now\b/i],
  ["only a few seats left", /\bonly\s+\d+\s+(?:seats|slots|spots|places)\s+left\b|\blimited\s+(?:seats|slots|spots)\s+left\b/i],
  ["discount code", /\bdiscount\s+code\b|\bearly[- ]bird\s+(?:offer|discount|price)?\s*ends\b/i],
  ["money-back guarantee", /\b(?:money[- ]back|refund)\s+guarantee\b/i],
];

// 6. how the call reached you
// ("highly respected scholars" in a real call describes its lecturers: only "esteemed" addresses the reader)
const SOLICIT = /\bDear\s+(?:Esteemed|Distinguished|Respected)\b|\besteemed\s+(?:researchers?|scholars?|academicians?|participants?|delegates?|authors?)\b/i;

// 7. money
const FULLY_FUNDED = /\bfully[- ]funded\b|\bfull(?:y)?[- ](?:scholarship|funding|sponsorship)\b|\ball (?:expenses|costs) (?:are )?(?:covered|paid)\b|\bfree (?:flights?|air ?tickets?) and accommodation\b/i;
// "fully funded" for some participants only (the others pay a fee): an ordinary arrangement of real schools
// ("selected participants" is no such limit: the scam asks the selected ones for a confirmation fee)
const FF_PARTIAL = /\b(?:some|several|a\s+(?:limited\s+)?number\s+of|a\s+few|up\s+to\s+\d+|\d+\s+(?:fully|participants|places|students|positions|spots))\b|\bfor\s+(?:participants|students|applicants)\s+(?:from|in|of)\b/i;
const APP_FEE = new RegExp("\\b(?:non[- ]refundable\\s+)?(?:application|processing|registration|confirmation|participation|booking|administrative|admin|program(?:me)?|commitment|security)\\s+(?:fee|charge|deposit)s?\\b[^.\\n]{0,60}?(?:" + MONEY + ")|(?:" + MONEY + ")[^.\\n]{0,40}?\\b(?:application|processing|registration|confirmation|participation|booking)\\s+(?:fee|charge|deposit)\\b|\\bnon[- ]refundable\\s+(?:fee|deposit|payment)\\b", "i");
const APP_FEE_ALL = /\b(?:application|processing|confirmation|commitment|security|non[- ]refundable)\b/i;
const SCAM_PAY =/\bWestern Union\b|\bMoneyGram\b|\bgift ?cards?\b|\bbitcoin\b|\bUSDT\b|\bcrypto(?:currency)?\s+(?:payment|transfer)|\bpay(?:ment)?\b[^.\n]{0,40}\b(?:personal|private) (?:bank )?account\b/i;
const WAIVER = /\b(?:fee\s+waivers?|tuition\s+waivers?|bursar(?:y|ies)|travel\s+(?:grants?|bursar(?:y|ies)|support|stipends?)|trainee\s+grants?|scholarships?|financial\s+(?:support|aid|assistance)|(?:partial|full)\s+funding\s+(?:is\s+)?available|grants?\s+(?:are\s+)?available|fellowships?\s+(?:are\s+|is\s+)?(?:available|offered)|reduced\s+fees?)\b/i;
// only about the school itself: "buses are free of charge" or "lunch is free" is not a fee
const NO_FEE = /\bno\s+(?:tuition|registration|participation|course|programme|program|school|attendance)\s+fees?\b|\bno\s+fees?\s+(?:for|to)\s+(?:participants|students|attend)\b|\b(?:tuition|participation|attendance|registration|the\s+(?:school|course|programme|program|workshop|training))\s+is\s+free(?:\s+of\s+charge)?\b|\bfree\s+to\s+attend\b|\bthere\s+is\s+no\s+(?:registration\s+|participation\s+|course\s+|tuition\s+)?fee\b/i;
const FEE_STATED = /\b(?:tuition|course|programme|program|registration|participation|school|attendance)\s+fees?\b[^.\n]{0,80}?(?:€|£|\$|\bEUR\b|\bUSD\b|\bGBP\b|\bCHF\b|\bDKK\b|\bSEK\b|\bNOK\b|\bPLN\b|\bCZK\b)\s?\d|(?:€|£|\$)\s?\d[\d.,]*[^.\n]{0,40}?\b(?:tuition|course\s+fee|registration|participation\s+fee)\b/i;
const FEE_ANY = new RegExp("\\b(?:fee|fees|tuition|price|cost|costs|pay|payment)\\b[^.\\n]{0,60}(?:" + MONEY + ")|(?:" + MONEY + ")[^.\\n]{0,40}\\b(?:fee|tuition|per\\s+(?:person|participant))\\b", "i");

// 8. travel and visa
const HOTEL = /\b(?:hotel|accommodation)\s+(?:must|should|has to|needs to)\s+be\s+(?:booked|reserved|paid)\s+(?:through|via|with)\s+(?:our|the)\s+(?:official\s+|organi[sz]ers?'?\s+)?(?:travel\s+)?(?:agent|agency|partner)\b|\b(?:our|official)\s+travel\s+agen(?:t|cy)\b[^.\n]{0,60}\b(?:book|pay|reserv)|\bfree\s+(?:return\s+)?(?:flights?|air ?tickets?)\b[^.\n]{0,120}\b(?:hotel|accommodation)\s+(?:fee|bills?|charges?|costs?|payment)\b/i;
const VISA_PROMISE = /\b(?:visa|visas)\s+(?:is\s+|are\s+)?guaranteed\b|\bguaranteed\s+visas?\b|\b100\s?%\s+visa\b|\bvisa\s+(?:success|approval)\s+(?:rate|guarantee)\b/i;
const VISA_LETTER = /\b(?:invitation|visa(?:\s+support)?)\s+letters?\b[^.\n]{0,100}?\b(?:accepted|selected|admitted|successful|registered|participants|on\s+request|upon\s+request)\b|\b(?:accepted|selected|admitted|successful|registered)\s+(?:participants|applicants|candidates|students)\b[^.\n]{0,100}?\b(?:invitation|visa)\s+letters?\b/i;

// 9. what you get
// a recommendation letter counts only as something participants get ("receive a personalised letter of
// recommendation"); real schools ask applicants for one ("include a CV and a letter of recommendation")
const CV_SOLD = /\b(?:receive|receives|get|gets|obtain|earn|includ(?:es|ing|ed)|be\s+(?:given|awarded|issued)|comes?\s+with)\b[^.\n]{0,40}?\b(?:letters?\s+of\s+recommendation|recommendation\s+letters?)\b|\bpersonali[sz]ed\s+(?:letters?\s+of\s+recommendation|recommendation\s+letters?)\b|\binvited\s+speaker\s+certificate\b|\bcertificate\s+of\s+(?:presentation|publication)\b|\b(?:your\s+)?(?:paper|research|article)\s+(?:will\s+be\s+)?published\s+in\s+(?:a\s+)?(?:Scopus|SCI|Web of Science|WoS|UGC)/i;
const REC_ASK = /\b(?:applications?|applicants?|candidates?|submit|upload|provide|send|attach|enclose|requested|required?|must|should|referees?)\b/i;
const CERT = /\b(?:internationally[- ]recogni[sz]ed|accredited|professional|e-?)\s*certificates?\b|\bcertificate\s+(?:from|issued\s+by)\s+(?:the\s+)?(?:Harvard|Oxford|Cambridge|Stanford|Yale|MIT|United Nations|UN)\b|\bCPD\s+(?:points|credits|accredited)\b|\bCME\s+(?:credits|points|accredited)\b/i;
const ECTS = /\b(?:ECTS|European Credit Transfer)\b|\bcredit points\b/i;
const UNI_NEAR = /universit|universität|université|universidad|università|college|hochschule|école|institute of technology|\bETH\b|\bEPFL\b/i;

// 10. the programme
const HYPE = [/\blife[- ]changing\b/i, /\btransformative\s+experience\b/i, /\bboost\s+your\s+(?:CV|resume|career)\b/i,
              /\bonce[- ]in[- ]a[- ]lifetime\b/i, /\bglobal\s+network\s+of\s+(?:changemakers|leaders)\b/i,
              /\bexclusive\s+opportunity\b/i, /\bworld[- ]class\s+(?:experience|education)\b/i,
              /\bnetwork(?:ing)?\s+with\s+(?:world|global)\s+leaders\b/i, /\bfuture\s+(?:global\s+)?leaders\b/i,
              /\bstand\s+out\s+(?:in|on)\s+(?:your\s+)?(?:university|college)\s+applications?\b/i];
const FIELDS = [
  ["medicine", /\b(?:medicine|medical|clinical|nursing|pharmac[a-z]*|dentistry|health\s+sciences?)\b/i],
  ["engineering", /\b(?:engineering|mechanical|electrical|civil\s+engineering)\b/i],
  ["computing", /\b(?:computer\s+science|computing|artificial\s+intelligence|information\s+technology|software\s+engineering|coding)\b/i],
  ["business", /\b(?:business\s+(?:administration|studies|management)|business\s*(?:&|and)\s*(?:enterprise|economics|management)|management\s+science|marketing|finance|accounting|entrepreneur[a-z]*)\b/i],
  ["law", /\b(?:law|legal\s+studies)\b/i],
  ["social sciences", /\b(?:social\s+sciences?|sociology|psychology|political\s+science|international\s+relations)\b/i],
  ["humanities", /\b(?:humanities|philosophy|literature|linguistics|creative\s+writing|history)\b/i],
  ["natural sciences", /\b(?:physics|chemistry|biology|mathematics|geology|neuroscience)\b/i],
  ["arts", /\b(?:fine\s+arts?|film(?:making)?|architecture|music|fashion|photography)\b/i],
  ["agriculture and environment", /\b(?:agricultur[a-z]*|environmental\s+science|ecology|forestry)\b/i],
  ["economics", /\beconomics\b/i],
];
const DAY = /\b(?:Day\s+[1-9]\d?|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/g;
const TIME = /\b(?:[01]?\d|2[0-3])[:.][0-5]\d\b/g;

// --- helpers ------------------------------------------------------------------------------------------
function findAt(text, re) {
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length, match: m[0] } : null;
}

// a match without "not/no/without" just before it and not in a sentence that warns about scams
function affirmative(text, re) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m, n = 0;
  while ((m = g.exec(text)) && n++ < 40) {
    if (m[0].length === 0) { g.lastIndex++; continue; }
    if (NEG.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    if (CAUTION.test(text.slice(Math.max(0, m.index - 160), m.index))) continue;
    return { index: m.index, length: m[0].length, match: m[0] };
  }
  return null;
}

// a recommendation letter, a certificate of presentation or a publication offered with attendance; a recommendation
// letter that applicants are asked for is not one
function soldWithAttendance(text) {
  const g = new RegExp(CV_SOLD.source, "gi");
  let m, n = 0;
  while ((m = g.exec(text)) && n++ < 40) {
    const before = text.slice(Math.max(0, m.index - 80), m.index);
    if (NEG.test(before.slice(-40)) || CAUTION.test(text.slice(Math.max(0, m.index - 160), m.index))) continue;
    if (/recommendation/i.test(m[0]) && (REC_ASK.test(before) || REC_ASK.test(m[0]))) continue;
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

// the famous university that names the school (title, main heading) or organises it (an "organised by" phrase)
export function brandOf(name, organiser) {
  for (const b of BRANDS) {
    if (b.school.test(name || "")) return b;
  }
  for (const b of BRANDS) {
    if (b.org.test(name || "") || b.org.test(organiser || "")) return b;
  }
  return null;
}

function headingOf(html) {
  const m = /<h1\b[^>]*>([\s\S]{0,400}?)<\/h1>/i.exec(html);
  return m ? m[1].replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;/g, "’").replace(/\s+/g, " ").trim() : "";
}

// --- the page -------------------------------------------------------------------------------------------
// opts: academic (the host is a university or institute site, from check.js), platform (a site builder, social
// network or event platform, from check.js)
export function analyseSchool(html, text, pageUrl, quoteAt, title, opts = {}) {
  const signals = [];
  const add = (q, kind, note, hit, detail, weak) => {
    let quote = hit ? quoteAt(text, hit.index, hit.length) : "";
    if (quote && quote.replace(/…/g, "").trim().length <= hit.length + 12) quote = "";  // just a name, no sentence
    // no sentence around it: the words themselves, so the reader sees what was found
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

  // 1. who runs it
  const disc = affirmative(text, DISCLAIMER);
  if (disc) add(1, "flag", "Says it is not part of the university or organisation it names", disc);
  const organised = ORGANISED_BY.exec(text);
  const h1 = headingOf(html);
  const brand = brandOf((title || "") + " \n " + h1, organised ? organised[0] : "");
  if (brand && host && !listing && !form) {
    if (brand.doms.some(d => hostMatches(host, d)))
      add(1, "ok", "Run on the website of the university it names", null, host);
    else if (academic)
      add(1, "info", "Uses the name of " + brand.name + " on another university’s website: check that " + brand.name +
          " lists this school as a joint programme", null, host + ".");
    else
      add(1, "flag", "Uses the name of " + brand.name + ", but the website is not the university’s", null,
          host + " is not " + brand.doms[0] + ".");
  }
  const comp = COMPANY.exec(text);
  if (comp && !ACADEMIC_WORDS.test(text)) add(1, "flag", "Run by a company, with no university, society or public funder named",
                                              { index: comp.index, length: comp[0].length });
  if (organised) add(1, "ok", "Names a university, institute or society as organiser",
                     { index: organised.index, length: organised[0].length }, "", true);
  const fund = FUNDER.exec(text);
  if (fund) add(1, "ok", "Names a public or academic funder", { index: fund.index, length: fund[0].length }, "", true);
  if (organised) add(1, "info", "Names the organiser: check that their own website lists the school", null, "");

  // 2. the website
  if (listing) add(2, "info", "This is a listing site where others post their schools: open the school’s own website and check it too",
                   null, host + ".");
  else if (form) add(2, "info", "This is an application form: open the school’s own website and check it too", null, host + ".");
  else if (academic) add(2, "ok", "The page is on a university or research institute website", null, host);
  const tld = host.split(".").pop();
  if (CHEAP_TLDS.has(tld) && !academic) add(2, "flag", "The website is on a cheap generic domain", null, host + ".");
  // only free addresses (Gmail, Proton ...): a sign, unless a university or institute is named right next to the
  // address (a professor's contact with a Gmail address, as E-WISPOC gives): then a hint
  const mails = mailsIn(text, html);
  if (mails.length && mails.every(e => FREEMAIL.test(e.split("@")[1]))) {
    const at = text.toLowerCase().indexOf(mails[0]);
    const near = at >= 0 ? text.slice(Math.max(0, at - 250), at + mails[0].length + 250) : "";
    if (UNI_NAMED.test(near))
      add(2, "info", "Gives only a free email address, next to a university or institute: check the person on that institution’s website",
          null, mails.slice(0, 2).join(", ") + ".");
    else add(2, "flag", "Gives only a free email address", null, mails.slice(0, 2).join(", ") + ".");
  }

  // 3. who teaches
  const names = new Set();
  TITLED_NAME.lastIndex = 0;
  let m;
  while ((m = TITLED_NAME.exec(text)) && names.size < 40) names.add(m[1].replace(/\s+/g, " "));
  let named = names.size >= 3;
  let headAt = null;
  if (!named) {
    const hd = LECTURERS_HEAD.exec(text);
    if (hd) {
      const near = text.slice(hd.index, hd.index + 1500);
      const aff = near.match(AFFIL) || [];
      if (aff.length >= 3) { named = true; headAt = { index: hd.index, length: hd[0].length }; }
    }
  }
  if (named) {
    add(3, "ok", "Names its lecturers", headAt, names.size >= 3
      ? names.size + " names, e.g. " + [...names].slice(0, 3).join(", ") + "." : "", true);
    add(3, "info", "Names its lecturers: look two or three of them up and check that their own pages mention the school", null, "");
  }
  const fh = affirmative(text, FACULTY_HYPE);
  const linked = !named && LECTURERS_LINK.test(html);
  if (fh && !named && !linked) add(3, "flag", "Praises its teachers without naming them", fh);
  if (linked) add(3, "info", "Lecturers are on another page of the site: open it and look two or three of them up", null, "");
  if (brand && !brand.doms.some(d => hostMatches(host, d)) && !academic && !listing) {
    const tb = brand.taught.exec(text);
    if (tb) add(3, "flag", "Says it is taught by " + brand.name + " staff, on a website that is not the university’s",
                { index: tb.index, length: tb[0].length });
  }

  // 4. earlier schools
  const past = findAt(text, PAST);
  if (past) {
    add(4, "ok", "Mentions earlier schools", past, "", true);
    add(4, "info", "Mentions earlier schools: check that their programmes or participants are online", null, "");
  }

  // 5. selection
  const sel = SELECTED.exec(text);
  if (sel) add(5, "flag", "Tells you that you have been selected, without an application", { index: sel.index, length: sel[0].length });
  const sale = SALE.filter(([, re]) => affirmative(text, re)).map(([name]) => name);
  if (sale.length >= 2) add(5, "flag", "Sold like a course: places are bought rather than applied for", null,
                            "words on the page: " + sale.slice(0, 4).join(", ") + ".");
  const cv = APP_CV.exec(text), more = APP_MORE.exec(text);
  const places = PLACES.exec(text), dl = APP_DEADLINE.exec(text);
  if (cv && more && (places || dl)) add(5, "ok", "Selects by application", { index: cv.index, length: cv[0].length },
                                        places ? "about " + places[1] + " places." : "", true);

  // 6. how the call reached you
  const sol = SOLICIT.exec(text);
  if (sol) add(6, "flag", "Written like an unsolicited invitation", { index: sol.index, length: sol[0].length });

  // 7. money
  // a fee that every applicant pays (application, processing, non-refundable) does not fit "fully funded" even when
  // the funding is for selected participants only; a registration fee does when only some places are funded
  const ff = affirmative(text, FULLY_FUNDED), fee = affirmative(text, APP_FEE);
  const partial = ff && FF_PARTIAL.test(text.slice(Math.max(0, ff.index - 100), ff.index + ff.length + 100));
  if (ff && fee && (!partial || APP_FEE_ALL.test(fee.match)))
    add(7, "flag", "Says “fully funded”, but asks for an application, registration or confirmation fee", fee);
  const pay = affirmative(text, SCAM_PAY);
  if (pay) add(7, "flag", "Asks for payment by money transfer, gift card, cryptocurrency or to a personal account", pay);
  const waiver = affirmative(text, WAIVER);
  if (waiver) add(7, "ok", "Offers scholarships, bursaries or fee waivers", waiver, "", true);
  const nofee = findAt(text, NO_FEE);
  if (nofee) add(7, "ok", "Says there is no fee", nofee, "", true);
  else {
    const stated = findAt(text, FEE_STATED);
    if (stated) add(7, "ok", "States the fee up front", stated, "", true);
  }

  // 8. travel and visa
  const hotel = affirmative(text, HOTEL);
  if (hotel) add(8, "flag", "Asks you to book the hotel or travel through the organiser or its agent", hotel);
  const visa = affirmative(text, VISA_PROMISE);
  if (visa) add(8, "flag", "Promises a visa", visa);
  const vl = findAt(text, VISA_LETTER);
  if (vl) add(8, "ok", "Offers a visa invitation letter to accepted participants", vl, "", true);

  // 9. what you get
  const sold = soldWithAttendance(text);
  if (sold) add(9, "flag", "Offers a recommendation letter, a certificate of presentation or a publication with attendance", sold);
  // a university's own professional certificate is its own; elsewhere a certificate sold for a fee is a sign
  const cert = academic ? null : affirmative(text, CERT);
  if (cert && FEE_ANY.test(text)) add(9, "flag", "Sells a certificate as the main benefit", cert);
  const ects = ECTS.exec(text);
  if (ects) {
    const near = text.slice(Math.max(0, ects.index - 250), ects.index + ects[0].length + 250);
    if (UNI_NEAR.test(near) || academic)
      add(9, "ok", "Awards ECTS credits through a named university", { index: ects.index, length: ects[0].length }, "", true);
    else add(9, "flag", "Promises ECTS credits without naming the university that awards them", { index: ects.index, length: ects[0].length });
  }

  // 10. the programme
  const hype = [];
  for (const re of HYPE) { const h = re.exec(text); if (h) hype.push(h[0]); if (hype.length >= 4) break; }
  if (hype.length >= 2) add(10, "flag", "Uses marketing words", null, "words on the page: " + hype.join(", ") + ".");
  // a university's summer school offers courses in many fields (Utrecht, LSE): only elsewhere a sign
  const fields = academic ? [] : FIELDS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (fields.length >= 7) add(10, "flag", "Covers many unrelated fields", null, "fields mentioned on the page: " + fields.join(", ") + ".");
  const days = new Set((text.match(DAY) || []).map(s => s.toLowerCase()));
  const times = (text.match(TIME) || []).length;
  if (days.size >= 3 && times >= 4) add(10, "ok", "Gives a day-by-day programme", null,
                                        days.size + " days and " + times + " times of day on the page.", true);

  return { signals, found: { host, academic, listing, platform: !!opts.platform, form, brand: brand ? brand.name : "" } };
}

// --- the organiser's home page: courses in many unrelated fields (commercial summer school companies) --------
export function schoolHomeSignal(html, host, htmlToText) {
  const text = htmlToText(html).slice(0, 40000);
  const fields = FIELDS.filter(([, re]) => re.test(text)).map(([name]) => name);
  const courses = (text.match(/\b(?:summer|winter)\s+(?:schools?|programmes?|programs?|courses?)\b|\bcourses?\b/gi) || []).length;
  if (fields.length >= 7 && courses >= 3)
    return { q: 10, kind: "flag", note: "The home page offers courses in many unrelated fields", quote: "",
             detail: "fields on " + host + ": " + fields.slice(0, 6).join(", ") + "." };
  return null;
}

// --- the Internet Archive: since when the school's own website exists --------------------------------------
async function getJson(url, fetchImpl, ms = SCHOOL_LOOKUP_TIMEOUT_MS) {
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

export async function schoolLookups(found, fetchImpl, now = new Date().getUTCFullYear()) {
  const out = [];
  if (!found.host || found.academic || found.listing || found.platform || found.form) return out;
  const r = await getJson("https://archive.org/wayback/available?url=" + encodeURIComponent(found.host) + "&timestamp=19960101", fetchImpl);
  if (!r) return out;   // no answer: no sign
  const ts = r.body && r.body.archived_snapshots && r.body.archived_snapshots.closest && r.body.archived_snapshots.closest.timestamp;
  const first = ts ? +String(ts).slice(0, 4) : 0;
  if (!first)
    out.push({ q: 4, kind: "info", note: "The Internet Archive has never saved this website: look for earlier schools elsewhere",
               quote: "", detail: found.host + "." });
  else if (now - first >= 3)
    out.push({ q: 4, kind: "ok", note: "The website has existed for years", quote: "",
               detail: "first saved by the Internet Archive in " + first + "." });
  else
    out.push({ q: 4, kind: "info", note: "The Internet Archive first saved this website in " + first +
               ": a new school can be genuine, so look for earlier schools or the organiser’s other work",
               quote: "", detail: found.host + "." });
  return out;
}

// one or two signs per question: "worth a closer look" before "a good sign"; question 7 shows up to two good signs
export function pickSchoolSignals(signals, info) {
  const byQ = new Map();
  for (const s of signals) { if (!byQ.has(s.q)) byQ.set(s.q, []); byQ.get(s.q).push(s); }
  const out = [];
  for (const [q, arr] of byQ) {
    const flags = arr.filter(s => s.kind === "flag");
    // a good sign from outside the page (not weak) goes first
    const oks = arr.filter(s => s.kind === "ok").sort((a, b) => (a.weak ? 1 : 0) - (b.weak ? 1 : 0));
    out.push(...(flags.length ? flags.slice(0, 2) : oks.slice(0, q === 7 ? 2 : 1)));
    if (info) out.push(...arr.filter(s => s.kind === "info").slice(0, 1));
  }
  return out.sort((a, b) => a.q - b.q);
}
