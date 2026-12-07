// Still Open: the text of a small PDF (fees, author guidelines) for the journal check (07.12.2026, Dan 16:15: "можно же
// настроить чтобы он сканировал pdf"; IRP lists "Translation into English (up to 10 pages) + USD 30" only in a PDF).
// Enough for the PDFs that journal sites link: Word, LibreOffice and reportlab output, compressed objects (PDF 1.5).
// Reads the content streams of the pages in order, only between BT and ET (text objects), the strings of the text
// operators (Tj, TJ, ', "), and turns the character codes into text with the font's ToUnicode map; fonts without one:
// the codes are read as Windows-1252 (WinAnsi), two-byte codes without a map are left out. No images, no scanned pages,
// no encrypted files (they give "").
// Built for the Worker's CPU limit (10 ms a request on the Free plan): the file is decoded once with the built-in
// TextDecoder; only the streams that are needed are decompressed (page contents, object streams, the ToUnicode maps
// of the fonts used); reading stops after MAX_TEXT characters, which is where fees and rules usually are.

export const PDF_MAX_BYTES = 384 * 1024;
const MAX_INFLATED = 384 * 1024;
const MAX_TEXT = 8000;
const MAX_CONTENT = 200 * 1024;   // characters of content streams read in all

// one character per byte (Latin-1); String.fromCharCode in blocks is faster than TextDecoder("windows-1252") in node
function latin1(bytes, a = 0, b = bytes.length) {
  let s = "";
  for (let i = a; i < b; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(b, i + 8192)));
  return s;
}
const byteAt = (s, i) => s.charCodeAt(i) & 255;
// WinAnsi (Windows-1252) characters 0x80-0x9F of simple fonts without a ToUnicode map
const WIN = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009Džÿ";
const winAnsi = s => /[\x80-\x9f]/.test(s) ? s.replace(/[\x80-\x9f]/g, c => WIN[c.charCodeAt(0) - 128]) : s;

// the first place of an ASCII word in bytes[from, to), or -1
function findBytes(bytes, word, from, to = bytes.length) {
  const c0 = word.charCodeAt(0), n = word.length;
  let i = from;
  while (i >= 0 && i <= to - n) {
    i = bytes.indexOf(c0, i);
    if (i < 0 || i > to - n) return -1;
    let k = 1;
    while (k < n && bytes[i + k] === word.charCodeAt(k)) k++;
    if (k === n) return i;
    i++;
  }
  return -1;
}

async function inflate(bytes, budget) {
  for (const fmt of ["deflate", "deflate-raw"]) {   // zlib first; some writers leave out the header
    try {
      const ds = new DecompressionStream(fmt);
      const w = ds.writable.getWriter();
      w.write(bytes).catch(() => {});
      w.close().catch(() => {});
      const r = ds.readable.getReader();
      const parts = [];
      let n = 0;
      for (;;) {
        let x;
        try { x = await r.read(); } catch (e) { break; }   // a truncated stream: keep what was decompressed
        if (x.done) break;
        parts.push(x.value);
        n += x.value.length;
        if (n > budget) { try { await r.cancel(); } catch (e) {} break; }
      }
      if (!n) continue;
      const out = new Uint8Array(n);
      let k = 0;
      for (const p of parts) { out.set(p, k); k += p.length; }
      return out;
    } catch (e) { /* next format */ }
  }
  return null;
}

function ascii85(s) {
  s = s.replace(/^\s*<~/, "").replace(/~>[\s\S]*$/, "").replace(/\s+/g, "");
  const out = [];
  for (let i = 0; i < s.length;) {
    if (s[i] === "z") { out.push(0, 0, 0, 0); i++; continue; }
    const g = s.slice(i, i + 5);
    i += 5;
    let v = 0;
    for (const ch of (g + "uuuu").slice(0, 5)) v = v * 85 + (ch.charCodeAt(0) - 33);
    const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...b.slice(0, g.length - 1));
  }
  return new Uint8Array(out);
}

function asciiHex(s) {
  const h = s.replace(/>[\s\S]*$/, "").replace(/[^0-9a-fA-F]/g, "");
  const out = new Uint8Array(Math.ceil(h.length / 2));
  for (let k = 0; k < out.length; k++) out[k] = parseInt((h.slice(2 * k, 2 * k + 2) + "0").slice(0, 2), 16);
  return out;
}

// the objects of the PDF, found by reading the bytes and jumping over the stream data (fonts and images are most of a
// file): {num -> {dict, start, stop}} or {dict} for an object without a stream
function index(bytes) {
  const objs = new Map();
  const HEAD = /(\d+)\s+\d+\s+$/;
  let p = 0, guard = 0;
  while (guard++ < 20000) {
    const o = findBytes(bytes, "obj", p);
    if (o < 0) break;
    const m = HEAD.exec(latin1(bytes, Math.max(0, o - 24), o));
    if (!m || /[a-z]/i.test(String.fromCharCode(bytes[o + 3] || 32))) { p = o + 3; continue; }
    const at = o + 3;
    const e = findBytes(bytes, "endobj", at, Math.min(bytes.length, at + 65536));
    const st = findBytes(bytes, "stream", at, e < 0 ? Math.min(bytes.length, at + 65536) : e);
    if (st < 0) {
      const end = e < 0 ? Math.min(bytes.length, at + 4096) : e;
      objs.set(+m[1], { dict: latin1(bytes, at, end) });
      p = end;
      continue;
    }
    const dict = latin1(bytes, at, st);
    let start = st + 6;
    if (bytes[start] === 13) start++;
    if (bytes[start] === 10) start++;
    const lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let stop = lenM ? start + +lenM[1] : -1;
    if (stop < 0 || stop > bytes.length || findBytes(bytes, "endstream", stop, Math.min(bytes.length, stop + 12)) < 0) {
      const k = findBytes(bytes, "endstream", start);
      stop = k < 0 ? bytes.length : k;
    }
    objs.set(+m[1], { dict, start, stop });
    p = stop;
  }
  const tail = latin1(bytes, Math.max(0, bytes.length - 2048));
  return { objs, encrypted: /\/Encrypt\s/.test(tail) || [...objs.values()].some(o => /\/Encrypt\s/.test(o.dict.slice(0, 2000)) && /\/Root\s/.test(o.dict)) };
}

// a stream of the file decoded (filters in order), as a one-character-per-byte string; null if unsupported
async function streamOf(pdf, o, st) {
  if (!o || o.start === undefined) return null;
  if (o.text !== undefined) return o.text;
  o.text = null;
  if (st.inflated > MAX_INFLATED) return null;
  const fm = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(o.dict);
  const filters = fm ? (fm[1].match(/\/\w+/g) || []).map(f => f.slice(1)) : [];
  let bytes = st.bytes.subarray(o.start, o.stop), s = null;
  for (const f of filters) {
    if (f === "FlateDecode" || f === "Fl") { bytes = await inflate(bytes, MAX_INFLATED - st.inflated); s = null; if (!bytes) return null; }
    else if (f === "ASCII85Decode" || f === "A85") { bytes = ascii85(latin1(bytes)); s = null; }
    else if (f === "ASCIIHexDecode" || f === "AHx") { bytes = asciiHex(latin1(bytes)); s = null; }
    else return null;
  }
  st.inflated += bytes.length;
  o.text = latin1(bytes);
  return o.text;
}

// objects inside object streams (PDF 1.5): needed to find the pages and fonts of such files
async function expandObjectStreams(pdf, st) {
  for (const [, o] of [...pdf.objs]) {
    if (o.start === undefined || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const s = await streamOf(pdf, o, st);
    if (!s) continue;
    const first = +((/\/First\s+(\d+)/.exec(o.dict) || [])[1] || 0);
    const nums = s.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k + 1 < nums.length; k += 2) {
      const a = first + nums[k + 1], b = k + 3 < nums.length ? first + nums[k + 3] : s.length;
      if (!pdf.objs.has(nums[k])) pdf.objs.set(nums[k], { dict: s.slice(a, b) });
    }
  }
}

// "<0041> <0045> <0061>" ranges and single codes of a ToUnicode CMap. Kept compact for the Worker's CPU limit: full
// (not subset) fonts carry maps of thousands of codes, so single codes keep their hex text until used, and ranges
// are not expanded. lookup(code) -> text or undefined
function uniOf(h) {
  if (h.length % 4) return String.fromCharCode(parseInt(h, 16));
  let out = "";
  for (let i = 0; i < h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
  return out;
}
function parseCMap(s) {
  const single = new Map(), ranges = [];
  let m;
  const bf = /beginbfchar([\s\S]*?)endbfchar/g;
  while ((m = bf.exec(s))) {
    const pr = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g;
    let p;
    while ((p = pr.exec(m[1]))) single.set(parseInt(p[1], 16), p[2]);
  }
  const br = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = br.exec(s))) {
    const pr = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g;
    let p;
    while ((p = pr.exec(m[1]))) {
      const a = parseInt(p[1], 16), b = parseInt(p[2], 16);
      if (b < a) continue;
      if (p[3] !== undefined) ranges.push([a, b, p[3]]);
      else (p[4].match(/<([0-9a-fA-F]+)>/g) || []).forEach((it, k) => { if (a + k <= b) single.set(a + k, it.slice(1, -1)); });
    }
  }
  const cache = new Map();
  const lookup = c => {
    if (cache.has(c)) return cache.get(c);
    let u;
    const h = single.get(c);
    if (h !== undefined) u = uniOf(h);
    else for (const [a, b, d] of ranges) {
      if (c < a || c > b) continue;
      if (d.length < 4) u = String.fromCharCode(parseInt(d, 16) + c - a);
      else u = uniOf(d.slice(0, -4) + (parseInt(d.slice(-4), 16) + c - a).toString(16).padStart(4, "0"));
      break;
    }
    cache.set(c, u);
    return u;
  };
  return { map: { get: lookup }, bytesPerCode: 1 };
}

// glyph names of /Differences encodings -> text ("eacute" -> "é", "uni00E9" -> "é", "five" -> "5")
const GLYPH = { space: " ", exclam: "!", quotedbl: '"', numbersign: "#", dollar: "$", percent: "%", ampersand: "&",
  quotesingle: "'", quoteright: "’", quoteleft: "‘", quotedblleft: "“", quotedblright: "”", quotesinglbase: "‚",
  quotedblbase: "„", parenleft: "(", parenright: ")", asterisk: "*", plus: "+", comma: ",", hyphen: "-", period: ".",
  slash: "/", colon: ":", semicolon: ";", less: "<", equal: "=", greater: ">", question: "?", at: "@",
  bracketleft: "[", backslash: "\\", bracketright: "]", underscore: "_", braceleft: "{", bar: "|", braceright: "}",
  endash: "–", emdash: "—", bullet: "•", ellipsis: "…", Euro: "€", euro: "€", sterling: "£", yen: "¥", section: "§",
  copyright: "©", registered: "®", degree: "°", trademark: "™", germandbls: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ",
  oslash: "ø", Oslash: "Ø", fi: "fi", fl: "fl", ff: "ff", ffi: "ffi", ffl: "ffl", nbspace: " ", uni00A0: " ",
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  dotlessi: "ı", lslash: "ł", Lslash: "Ł", ordfeminine: "ª", ordmasculine: "º", guillemotleft: "«", guillemotright: "»",
  minus: "−", multiply: "×", divide: "÷", periodcentered: "·", tilde: "~", asciitilde: "~", asciicircum: "^", grave: "`" };
const MARK = { acute: "\u0301", grave: "\u0300", circumflex: "\u0302", dieresis: "\u0308", tilde: "\u0303",
  cedilla: "\u0327", ring: "\u030A", caron: "\u030C", breve: "\u0306", macron: "\u0304", ogonek: "\u0328",
  dotaccent: "\u0307", hungarumlaut: "\u030B" };
function glyphText(n) {
  if (n.length === 1) return n;
  if (GLYPH[n] !== undefined) return GLYPH[n];
  let m = /^uni([0-9A-Fa-f]{4})/.exec(n) || /^u([0-9A-Fa-f]{4,6})$/.exec(n);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  m = /^([A-Za-z])(acute|grave|circumflex|dieresis|tilde|cedilla|ring|caron|breve|macron|ogonek|dotaccent|hungarumlaut)$/.exec(n);
  if (m) return (m[1] + MARK[m[2]]).normalize("NFC");
  m = /^([A-Za-z]+)\.[\w.]+$/.exec(n);   // "a.sc", "one.oldstyle"
  return m ? glyphText(m[1]) : undefined;
}
function differences(enc) {
  const d = /\/Differences\s*\[([^\]]*)\]/.exec(enc || "");
  if (!d) return null;
  const map = new Map();
  let code = 0;
  for (const t of d[1].match(/\d+|\/[^\s/\[\]()<>]+/g) || []) {
    if (t[0] !== "/") { code = +t; continue; }
    const u = glyphText(t.slice(1));
    if (u !== undefined) map.set(code, u);
    code++;
  }
  return map.size ? map : null;
}

// the font of a resource name (/F1) on a page: {map, bytesPerCode}; the ToUnicode stream is read the first time
async function fontFor(pdf, st, pageDict, name) {
  const key = pageDict.res + "/" + name;
  if (st.fonts.has(key)) return st.fonts.get(key);
  let f = null;
  const ref = new RegExp("/" + name.replace(/[^\w.-]/g, "\\$&") + "\\s+(\\d+)\\s+\\d+\\s+R").exec(pageDict.fontDict || "");
  const o = ref && pdf.objs.get(+ref[1]);
  if (o) {
    const type0 = /\/Subtype\s*\/Type0/.test(o.dict);
    const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(o.dict);
    const s = tu ? await streamOf(pdf, pdf.objs.get(+tu[1]), st) : null;
    if (s) f = parseCMap(s);
    else {
      // no ToUnicode: a /Differences encoding (inline or in its own object) names the glyphs of the codes
      const er = /\/Encoding\s+(\d+)\s+\d+\s+R/.exec(o.dict);
      const map = differences(er ? (pdf.objs.get(+er[1]) || {}).dict : o.dict);
      f = { map, bytesPerCode: 1 };
    }
    f.bytesPerCode = type0 ? 2 : 1;   // simple fonts have one-byte codes whatever their map's code space says
  }
  st.fonts.set(key, f);
  return f;
}

function decodeCodes(raw, font) {
  if (!font || (!font.map && font.bytesPerCode === 1)) return winAnsi(raw);
  const n = font.bytesPerCode;
  let out = "";
  for (let i = 0; i + n - 1 < raw.length; i += n) {
    let c = 0;
    for (let k = 0; k < n; k++) c = c * 256 + byteAt(raw, i + k);
    const u = font.map ? font.map.get(c) : undefined;
    if (u !== undefined) out += u;
    else if (n === 1) out += winAnsi(raw[i]);
  }
  return out;
}

// one pass of the regular expression engine over a text object: the show operators and what changes the font or the line
const LIT = String.raw`\((?:[^\\()]|\\[\s\S]|\((?:[^\\()]|\\[\s\S])*\))*\)`;
const OPS = new RegExp(String.raw`(${LIT})\s*(Tj|'|")|<([0-9A-Fa-f\s]*)>\s*(Tj|'|")|\[((?:[^\]\\(<]|\\[\s\S]|${LIT}|<[0-9A-Fa-f\s]*>)*)\]\s*TJ|` +
  String.raw`\/([^\s/<>\[\]()%{}]+)\s+([-+\d.]+)\s+Tf|([-+\d.]+)\s+([-+\d.]+)\s+T[dD]\b|\bT\*|((?:[-+\d.]+\s+){5}[-+\d.]+)\s+Tm\b|\bBI\b[\s\S]*?\bEI\b`, "g");
const ARR = new RegExp(String.raw`(${LIT})|<([0-9A-Fa-f\s]*)>|([-+]?(?:\d+\.?\d*|\.\d+))`, "g");

// BT and ET as operators (not the letters inside a string such as "(GET)")
const OP_BT = /(?:^|[\s\]>)])BT(?=[\s/\[(<]|$)/g, OP_ET = /(?:^|[\s\]>)])ET(?=[\s/\[(<]|$)/g;

function unescapeLit(x) {   // x: "(...)" with its brackets
  const s = x.slice(1, -1);
  if (s.indexOf("\\") < 0) return s;
  return s.replace(/\\([0-7]{1,3}|[\s\S])/g, (m, d) => /^[0-7]/.test(d) ? String.fromCharCode(parseInt(d, 8) & 255)
    : d === "n" ? "\n" : d === "r" ? "\r" : d === "t" ? "\t" : d === "b" ? "\b" : d === "f" ? "\f" : (d === "\r" || d === "\n") ? "" : d);
}
function unhex(h) {
  h = h.replace(/\s+/g, "");
  let out = "";
  for (let k = 0; k < h.length; k += 2) out += String.fromCharCode(parseInt((h.slice(k, k + 2) + "0").slice(0, 2), 16));
  return out;
}

// the text of one content stream, only between BT and ET
async function contentText(pdf, st, pageDict, s, out) {
  let font = st.lastFont || null, line = "", size = 1, lastY = null, lastX = 0, lastEm = 1, runStart = 0;
  const flush = () => { if (line.trim()) { out.push(line); st.len += line.length; } line = ""; };
  OP_BT.lastIndex = 0;
  const b0 = OP_BT.exec(s);
  let bt = b0 ? b0.index + b0[0].length - 2 : -1;
  while (bt >= 0 && st.len < MAX_TEXT) {
    OP_ET.lastIndex = bt + 2;
    const em = OP_ET.exec(s);
    const et = em ? em.index + em[0].length - 2 : -1;
    // a Tf just before BT (outside the text object) still sets the font
    const pre = /\/([^\s/<>\[\]()%]+)\s+[-+\d.]+\s+Tf\s*(?:\S+\s+){0,12}$/.exec(s.slice(Math.max(0, bt - 120), bt));
    if (pre) font = await fontFor(pdf, st, pageDict, pre[1]);
    const part = s.slice(bt + 2, et < 0 ? s.length : et);
    OPS.lastIndex = 0;
    let m;
    while ((m = OPS.exec(part))) {
      if (m[1] !== undefined) { if (m[2] !== "Tj") flush(); line += decodeCodes(unescapeLit(m[1]), font); }
      else if (m[3] !== undefined) { if (m[4] !== "Tj") flush(); line += decodeCodes(unhex(m[3]), font); }
      else if (m[5] !== undefined) {
        ARR.lastIndex = 0;
        let x;
        while ((x = ARR.exec(m[5]))) {
          if (x[1] !== undefined) line += decodeCodes(unescapeLit(x[1]), font);
          else if (x[2] !== undefined) line += decodeCodes(unhex(x[2]), font);
          else if (+x[3] < -180 && line && line[line.length - 1] !== " ") line += " ";
        }
      } else if (m[6] !== undefined) { font = await fontFor(pdf, st, pageDict, m[6]); size = Math.abs(+m[7]) || 1; }
      else if (m[8] !== undefined) {
        if (Math.abs(+m[9]) > 0.5) flush();
        else if (line && line[line.length - 1] !== " ") line += " ";
      } else if (m[10] !== undefined) {
        // a new text matrix: the same line when y stays (PDFs that place every glyph or word on its own); a gap wider
        // than about half a character between the end of the last run and this one is a space
        const t = m[10].trim().split(/\s+/).map(Number);
        const y = t[5], x = t[4], em = Math.abs(t[0] || t[3] || 1) * size;
        if (lastY === null || Math.abs(y - lastY) > 0.3 * em) flush();
        else if (line && line[line.length - 1] !== " " && x > lastX + (line.length - runStart) * 0.45 * lastEm + 0.25 * em) line += " ";
        lastY = y; lastX = x; lastEm = em; runStart = line.length;
      } else if (m[0][0] === "T") flush();
    }
    flush();
    OP_BT.lastIndex = et + 2;
    const bm = et < 0 ? null : OP_BT.exec(s);
    bt = bm ? bm.index + bm[0].length - 2 : -1;
  }
  st.lastFont = font;
}

// bytes: Uint8Array of the PDF (perhaps cut short); "" when no text was found
export async function pdfText(bytes) {
  if (!bytes || bytes.length < 50 || bytes[0] !== 37 || bytes[1] !== 80 || bytes[2] !== 68 || bytes[3] !== 70) return "";
  const pdf = index(bytes);
  if (pdf.encrypted) return "";
  const st = { bytes, inflated: 0, fonts: new Map(), len: 0, read: 0 };
  let pages = [...pdf.objs].filter(([, o]) => /\/Type\s*\/Page(?![s\w])/.test(o.dict));
  if (!pages.length) {
    await expandObjectStreams(pdf, st);
    pages = [...pdf.objs].filter(([, o]) => /\/Type\s*\/Page(?![s\w])/.test(o.dict));
  }
  // page order: the order of the Kids arrays of the page tree, else the numbers of the objects
  const kids = [];
  for (const [, o] of pdf.objs) if (/\/Type\s*\/Pages\b/.test(o.dict)) for (const r of (/\/Kids\s*\[([^\]]*)\]/.exec(o.dict) || ["", ""])[1].matchAll(/(\d+)\s+\d+\s+R/g)) kids.push(+r[1]);
  const rank = new Map(kids.map((k, i) => [k, i]));
  pages.sort((a, b) => (rank.has(a[0]) ? rank.get(a[0]) : 1e6 + a[0]) - (rank.has(b[0]) ? rank.get(b[0]) : 1e6 + b[0]));
  const out = [];
  for (const [num, o] of pages) {
    if (st.len >= MAX_TEXT || st.read >= MAX_CONTENT) break;
    // the page's fonts: /Resources << /Font << ... >> >>, or /Resources n 0 R, or /Font n 0 R (inherited: the parent's)
    let res = o.dict, chain = 0, parent;
    const pageDict = { res: String(num), fontDict: "" };
    while (chain++ < 6) {
      const rr = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(res);
      const rd = rr ? (pdf.objs.get(+rr[1]) || {}).dict || "" : res;
      const fm = /\/Font\s*<<([\s\S]*?)>>/.exec(rd);
      const fr = /\/Font\s+(\d+)\s+\d+\s+R/.exec(rd);
      if (fm || fr) { pageDict.fontDict = fm ? fm[1] : (pdf.objs.get(+fr[1]) || {}).dict || ""; pageDict.res = rr ? rr[1] : String(num); break; }
      parent = /\/Parent\s+(\d+)\s+\d+\s+R/.exec(res);
      if (!parent) break;
      res = (pdf.objs.get(+parent[1]) || {}).dict || "";
    }
    const c = /\/Contents\s*(?:(\d+)\s+\d+\s+R|\[([^\]]*)\])/.exec(o.dict);
    if (!c) continue;
    const refs = c[1] ? [+c[1]] : [...c[2].matchAll(/(\d+)\s+\d+\s+R/g)].map(r => +r[1]);
    // the parts of a page's contents form one stream
    let s = "";
    for (const r of refs) s += ((await streamOf(pdf, pdf.objs.get(r), st)) || "") + "\n";
    st.read += s.length;
    if (s.indexOf("BT") >= 0) await contentText(pdf, st, pageDict, s.slice(0, MAX_CONTENT), out);
  }
  return out.join("\n").replace(/ /g, " ").replace(/[ \t]{2,}/g, " ").slice(0, MAX_TEXT);
}
