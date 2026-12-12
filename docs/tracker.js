/* Still Open: application tracker on the bookmarks page (11.12.2026, Dan 17:59). For each bookmarked call (and the
   calls someone adds by hand): status (planning / submitted / accepted / rejected / withdrawn), deadline, the date
   the decision is expected (from the call where it says one: tracker-data.json), the event dates, notes; warnings
   when events overlap, three deadlines fall in one week, a deadline is days away or a decision is late. Everything
   stays in this browser (localStorage "so-tracker", Dan's pick 18:03: browser first, sync later; every item keeps
   its change time "u" and removed items a tombstone in "del", so a sync can merge them later). CSV out and in,
   .ics for a calendar.
   Second part (11.12.2026, Dan 20:52): what changed on Still Open since the visitor first saw a call (so-trk-seen,
   shared with trk-note.js, the note on every page); a checklist of what the call asks for (from its text:
   tracker_reqs.py) with the reference letters asked / received and a word counter for the abstract; the next call
   of an annual programme after a rejection or a missed deadline; this week's dates; submission number and portal;
   visa (set by the visitor) and trip costs; the acceptance rate where the journal publishes one. */
(function () {
  var main = document.querySelector("main.bm-page"), list = document.getElementById("bm-list");
  if (!main || !list || document.getElementById("tr-box")) return;
  if (/[?&]calls=/.test(location.search)) return;  /* a list someone shared: the cards only */
  var KEY = "so-tracker", BKEY = "saved-calls", VKEY = "so-bm-view";
  var ID = /^[0-9a-f]{12}$/, UID = /^u[0-9a-z]{6,20}$/, ext = /[.]html$/.test(location.pathname) ? ".html" : "";
  var ST = [["planning", "Planning"], ["submitted", "Submitted"], ["review", "Under review"], ["revise", "Revise & resubmit"],
            ["accepted", "Accepted"], ["rejected", "Rejected"], ["withdrawn", "Withdrawn"]];
  function waiting(st) { return st === "submitted" || st === "review"; }  /* sent, the answer is theirs to give */
  var STN = {}; ST.forEach(function (s) { STN[s[0]] = s[1]; });
  var KN = { conferences: "Conference", journals: "Journal", funding: "Funding", schools: "School", other: "Other" };
  var KNI = { conferences: 1, journals: 1, funding: 1, schools: 1, jobs: 1, other: 1 };  /* the kinds' icons (tracker.css .tk-*) */
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var D = {}, T = loadT(), filter = "", editing = null, msg = "", msgAct = null, ready = false, dateOrder = "dmy";
  var cellEd = null;  /* "id|ev" or "id|mo": the dates-and-place or fee-and-support cell being filled in */
  var SORTK = "so-trk-sort", SORTS = [["status", "Status"], ["deadline", "Deadline"], ["decision", "Decision date"], ["kind", "Kind"], ["title", "Title"]];
  var sortBy = String(getJ(SORTK, "status")), query = "";  /* Dan 12.12 14:35: sort and search the list */
  if (!SORTS.some(function (x) { return x[0] === sortBy; })) sortBy = "status";
  var SEEN = "so-trk-seen", CUR = "so-trk-cur", NX = {}, dOk = false, openCl = null, flushAb = null, clFocus = false, scrolled = false;
  /* the site's data could not be loaded (dFail); the copy from the last good load in use, made at dFrom (see getData) */
  var DC = "so-trk-dc", dFail = false, dFrom = "";
  /* what a call asks for (tracker_reqs.py): the item, and the length limit that goes with it */
  var ML = { abstract: "Abstract", bio: "Short bio", cv: "CV", refs: "Reference letters", supervisor: "Letter from the supervisor",
             motivation: "Motivation or cover letter", proposal: "Research proposal", budget: "Budget", transcript: "Transcripts",
             sample: "Writing sample", fullpaper: "Full paper" };
  var MLIM = { abstract: "abstract", bio: "bio", cv: "cv", proposal: "proposal", motivation: "letter", fullpaper: "paper" };
  var LN = { abstract: "Abstract", proposal: "Proposal", paper: "Paper", bio: "Bio", letter: "Letter", cv: "CV" };
  var VS = [["", "—"], ["needed", "Needed"], ["applied", "Applied for"], ["got", "Got it"]], VSN = {};
  VS.forEach(function (v) { VSN[v[0]] = v[1]; });
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isoOf(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  var today = isoOf(new Date()), thisYear = today.slice(0, 4);
  function okIso(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function addDays(iso, n) { var d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return isoOf(d); }
  function days(a, b) { return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5); }
  function fmt(iso, year) {
    if (!okIso(iso)) return "";
    var y = iso.slice(0, 4);
    return (+iso.slice(8, 10)) + " " + MON[+iso.slice(5, 7) - 1] + (year || y !== thisYear ? " " + y : "");
  }
  function decFmt(r, year) {  /* "early Jan 2027" when the call gives only a part of a month */
    if (!r.decP || !okIso(r.dec)) return fmt(r.dec, year);
    var y = r.dec.slice(0, 4);
    return (r.decP === "month" ? "" : r.decP + " ") + MON[+r.dec.slice(5, 7) - 1] + (year || y !== thisYear ? " " + y : "");
  }
  function ringEl(d) {  /* the cards' deadline ring: a 90-day clock (ringFraction of the lists) */
    var C = 100.53, f = 0.04 + 0.79 * (1 - Math.min(Math.max(d, 0), 90) / 90), r = el("span", "ring");
    r.setAttribute("role", "img"); r.setAttribute("aria-label", d === 0 ? "Last day" : d + (d === 1 ? " day left" : " days left"));
    r.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle class="ring-track" cx="24" cy="24" r="16"/>' +
      '<circle class="ring-arc" cx="24" cy="24" r="16" transform="rotate(-90 24 24)" stroke-dasharray="' + (f * C).toFixed(2) + " " + C + '"/></svg>';
    var n = el("span", "ring-n" + (d >= 100 ? " n3" : ""), d ? String(d) : ""); n.setAttribute("aria-hidden", "true"); r.appendChild(n);
    return r;
  }
  function fitSt(s) {  /* the status pill as wide as its word (a select is as wide as its longest choice) */
    try {
      var cs = getComputedStyle(s), cx = fitSt.c || (fitSt.c = document.createElement("canvas").getContext("2d"));
      cx.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
      var o = s.options[s.selectedIndex], w = cx.measureText(o ? o.text : "").width;
      if (w > 0) s.style.width = Math.ceil(w + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 2) + "px";
    } catch (e) {}
  }
  function range(a, b) {
    if (!okIso(a)) return "";
    if (!okIso(b) || b <= a) return fmt(a);
    if (a.slice(0, 7) === b.slice(0, 7)) return (+a.slice(8, 10)) + "–" + fmt(b);
    if (a.slice(0, 4) === b.slice(0, 4)) return fmt(a, false).replace(/ \d{4}$/, "") + " – " + fmt(b);
    return fmt(a, true) + " – " + fmt(b, true);
  }

  function num(x) {  /* "1,200", "1.200", "1 200 €", "12,5" -> a number; nothing or below 0 -> null */
    var t = String(x == null ? "" : x).replace(/[\s\u00a0\u202f]/g, "").replace(/[^\d.,-]/g, "");
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
    else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(",", ".");
    var n = parseFloat(t); return isFinite(n) && n >= 0 ? n : null;
  }
  function money(n) { return Math.round(n).toLocaleString("en-US"); }
  function lim(l) {  /* [min, max, unit] -> "up to 300 words", "300–500 words", "at least 1,500 characters" */
    if (!l) return "";
    var u = l[2], a = l[0], b = l[1];
    if (a != null && b != null) return money(a) + "–" + money(b) + " " + u;
    if (b != null) return "up to " + money(b) + " " + (b === 1 && u === "pages" ? "page" : u);
    return a != null ? "at least " + money(a) + " " + u : "";
  }
  function getJ(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } }
  function putJ(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---- storage ---- */
  function loadT() {
    try {
      var o = JSON.parse(localStorage.getItem(KEY) || "null");
      if (o && o.items && typeof o.items === "object")
        return { v: 1, items: o.items, del: o.del && typeof o.del === "object" ? o.del : {}, since: o.since || "", chg: o.chg || "", exp: o.exp || "" };
    } catch (e) {}
    return { v: 1, items: {}, del: {}, since: "", chg: "", exp: "" };
  }
  /* Safari may clear a site's storage after 7 days without a visit (not in the home-screen app, whose storage is its
     own): ask the browser to keep it, and remind to save a copy (backupNote) */
  var askedKeep = false;
  function keep() {
    if (askedKeep) return; askedKeep = true;
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}
  }
  function saveT() {
    try { localStorage.setItem(KEY, JSON.stringify(T)); return true; }
    catch (e) {
      try {  /* storage full: the copy of the site's data (so-trk-dc) goes first, the visitor's own data stays */
        if (localStorage.getItem(DC) != null) { localStorage.removeItem(DC); localStorage.setItem(KEY, JSON.stringify(T)); return true; }
      } catch (e2) {}
      msg = "Could not save: this browser does not let the page store data (private mode?)."; return false;
    }
  }
  function loadB() {
    try { return [].concat(JSON.parse(localStorage.getItem(BKEY) || "[]") || []).map(String).filter(function (x) { return ID.test(x); }); }
    catch (e) { return []; }
  }
  function storeB(ids) { try { localStorage.setItem(BKEY, JSON.stringify(ids)); } catch (e) {} }
  function now() { return new Date().toISOString(); }
  function setItem(id, ch) {
    var it = T.items[id] || {};
    for (var k in ch) { if (ch[k] === undefined) delete it[k]; else it[k] = ch[k]; }
    var d = D[id];
    if (d && !it.c) { it.t = d.t; it.k = d.k; }  /* the title stays readable if the call leaves the site */
    it.u = now();
    T.items[id] = it; delete T.del[id];
    T.chg = it.u; if (!T.since) T.since = it.u;
    keep();
    return saveT();
  }
  function removeItem(id) {
    delete T.items[id]; T.del[id] = now();
    saveT();
    var b = loadB(), i = b.indexOf(id);
    if (i >= 0) { b.splice(i, 1); storeB(b); }
  }

  /* ---- rows ---- */
  function eff(it, d, f, df) { return Object.prototype.hasOwnProperty.call(it, f) ? it[f] : (d ? d[df || f] : "") || ""; }
  function rows() {
    var ids = loadB(), seen = {}, out = [];
    Object.keys(T.items).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    ids.forEach(function (id) {
      if (seen[id]) return; seen[id] = 1;
      var it = T.items[id] || {}, d = it.c ? null : D[id] || null;
      if (!it.c && !ID.test(id)) return;
      /* nod: a call of the site whose data did not load (Dan 12.12 15:53): not "gone", only unknown for now */
      var nod = !it.c && !d && !dOk;
      var r = {
        id: id, it: it, d: d, own: !!it.c, nod: nod,
        title: it.c ? it.t || "Untitled" : d ? d.t : it.t || (NX[id] && NX[id][1]) || (nod ? "A saved call (its details did not load)" : "A call no longer on Still Open"),
        kind: it.c ? it.k || "other" : d ? d.k : it.k || "other",
        loc: eff(it, d, "loc"), cty: eff(it, d, "cty"), fee: eff(it, d, "fee"), aid: eff(it, d, "aid"), dl: eff(it, d, "dl"), es: eff(it, d, "es"), ee: eff(it, d, "ee"),
        dec: eff(it, d, "d", "dec"), st: STN[it.s] ? it.s : "planning", sd: it.sd || "", rd: it.rd || "", dd: it.dd || "", n: it.n || "",
        url: it.c ? (/^https?:\/\//.test(it.url || "") ? it.url : "") : d || nod ? "call-" + id + ext : "",
        sid: it.sid || "", pu: /^https?:\/\//.test(it.pu || "") ? it.pu : "", vs: VSN[it.vs] ? it.vs : "", tc: num(it.tc), ts: num(it.ts),
        cu: it.cu || "", ar: !!it.ar, est: it.est === 2 ? 2 : it.est ? 1 : 0, rq: d && d.rq || null, nx: d && d.nx || (!it.c && NX[id]) || null, acc: d && d.acc || null
      };
      r.decSrc = Object.prototype.hasOwnProperty.call(it, "d") ? (it.d ? "mine" : "") : d && d.dec ? "call" : "";
      r.decP = r.decSrc === "call" && /^(early|mid|late|month)$/.test(d.dp || "") ? d.dp : "";  /* "early January": dec is its last day */
      if (!okIso(r.ee) || r.ee < r.es) r.ee = r.es;
      r.missed = r.st === "planning" && okIso(r.dl) && r.dl < today;
      out.push(r);
    });
    var RANK = { accepted: 2, rejected: 4, withdrawn: 5 };
    function key(r) {
      if (r.st === "planning") return r.missed ? [3, r.dl] : [0, r.dl || "9999"];
      if (r.st === "revise") return [0, r.rd || "9999"];  /* the author's move, like a plan */
      if (waiting(r.st)) return [1, r.dec || "9999"];
      if (r.st === "accepted") return [2, r.es || "9999"];
      return [RANK[r.st], r.dd ? String(99999999 - +r.dd.replace(/-/g, "")) : "9"];
    }
    out.sort(function (a, b) { var x = key(a), y = key(b); return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0); });
    return out;
  }

  /* ---- the checklist of a call: what the call asks for (rq.m, read from its text), the visitor's own items (cx),
     ticks (ck), the reference letters (rf: "" not asked yet, "asked", "got"), items marked not needed (hx) ---- */
  var INV = { abstract: "abstract", bio: "bio", cv: "cv", proposal: "proposal", letter: "motivation", paper: "fullpaper" };
  var MO = ["abstract", "bio", "cv", "refs", "supervisor", "motivation", "proposal", "budget", "transcript", "sample", "fullpaper"];
  function callMats(r) {  /* the call's list, plus what a length limit implies (an abstract of 300 words is asked for) */
    if (!r.rq) return [];
    var got = {}, l = r.rq.l || {};
    (r.rq.m || []).forEach(function (m) { if (Array.isArray(m) && ML[m[0]]) got[m[0]] = m; });
    ["abstract", "bio", "cv", "proposal"].forEach(function (k) { if (l[k] && !got[k]) got[k] = [k, null]; });
    return MO.filter(function (k) { return got[k]; }).map(function (k) { return got[k]; });
  }
  function clItems(r) {
    var it = r.it, hx = [].concat(it.hx || []), ck = it.ck || {}, out = [];
    callMats(r).forEach(function (m) {
      var k = m[0]; if (hx.indexOf(k) >= 0) return;
      var doc = MLIM[k], l = doc && r.rq.l ? r.rq.l[doc] || null : null;
      out.push({ k: k, n: m[1] || 0, t: ML[k], lim: l, q: l && r.rq.lq ? r.rq.lq[doc] || "" : "", call: true,
                 done: k === "refs" ? it.rf === "got" : !!ck[k] });
    });
    [].concat(it.cx || []).forEach(function (c) {
      if (Array.isArray(c) && typeof c[0] === "string" && typeof c[1] === "string") out.push({ k: c[0], t: c[1], done: !!ck[c[0]], own: true });
    });
    return out;
  }
  function clHidden(r) { var hx = [].concat(r.it.hx || []); return callMats(r).filter(function (m) { return hx.indexOf(m[0]) >= 0; }); }
  function otherLims(r) {  /* lengths the call gives for things that are not in its list (a full paper's pages, say) */
    var l = r.rq && r.rq.l || {}, have = {};
    callMats(r).forEach(function (m) { have[m[0]] = 1; });
    return Object.keys(l).filter(function (doc) { return LN[doc] && !have[INV[doc]]; }).map(function (doc) { return [doc, l[doc]]; });
  }
  function touched(it) { return !!(Object.keys(it.ck || {}).length || it.rf || (it.cx || []).length); }
  /* two pages of the design kit's Research Planner (design-kit/research-planner): "Back from the deadline" and "Before
     I go". Their ticks are ck keys p-… and g-…, so the CSV keeps them; a g- key in hx is a step marked not needed */
  var PLAN = [["p-draft", "Draft ready", 14], ["p-fb", "Feedback from a colleague", 10], ["p-final", "Final read", 3], ["p-send", "Send", 1]];
  var GO = [["g-reg", "Registration paid"], ["g-travel", "Travel booked"], ["g-stay", "Place to stay"], ["g-ins", "Travel insurance"],
            ["g-slides", "Slides or poster ready"], ["g-leave", "Leave approved"], ["g-rcpt", "Receipts kept"], ["g-claim", "Costs claimed back"]];
  var GOK = {}; GO.forEach(function (g) { GOK[g[0]] = g[1]; });
  function planSteps(r) {
    if (r.st !== "planning" || r.est || !okIso(r.dl) || r.dl < today) return [];
    var ck = r.it.ck || {};
    return PLAN.map(function (p) { return { k: p[0], t: p[1], date: addDays(r.dl, -p[2]), done: !!ck[p[0]] }; });
  }
  function nextStep(r) { return planSteps(r).filter(function (x) { return !x.done && x.date >= today; })[0] || null; }
  function trip(r) { return r.st === "accepted" && (r.kind === "conferences" || r.kind === "schools"); }
  function goItems(r) {
    if (!trip(r)) return [];
    var ck = r.it.ck || {}, hx = [].concat(r.it.hx || []);
    return GO.filter(function (g) { return hx.indexOf(g[0]) < 0; }).map(function (g) { return { k: g[0], t: g[1], done: !!ck[g[0]] }; });
  }
  function goTouched(it) { return Object.keys(it.ck || {}).some(function (k) { return !!GOK[k]; }); }
  function abLim(r) { var a = num(r.it.al); return a ? [null, Math.round(a), "words"] : r.rq && r.rq.l && r.rq.l.abstract || null; }
  function asks(r) {  /* "abstract (up to 300 words), short bio, CV, 2 reference letters" */
    return clItems(r).filter(function (x) { return x.call; }).map(function (x) {
      var t = x.k === "refs" && x.n ? x.n + " reference " + (x.n === 1 ? "letter" : "letters") : x.k === "cv" ? "CV" : x.t.toLowerCase();
      return x.lim ? t + " (" + lim(x.lim) + ")" : t;
    }).join(", ");
  }

  /* ---- what changed on Still Open since the visitor first saw a call: so-trk-seen keeps "deadline|event start" as
     first seen (trk-note.js keeps it too, on every page, with the same rules). A call gone from the site counts
     only when its deadline was still ahead: calls leave the site when their deadline passes ---- */
  function seenVal(d) { return (d.dl || "") + "|" + (d.es || ""); }
  function changes(rs) {
    if (!dOk) return [];  /* without the site's data every call would look gone */
    var seen = getJ(SEEN, {}) || {}, out = [], dirty = false;
    rs.forEach(function (r) {
      if (r.own || r.st === "rejected" || r.st === "withdrawn") return;
      var cur = r.d ? seenVal(r.d) : null, was = seen[r.id];
      if (was == null) { if (cur != null) { seen[r.id] = cur; dirty = true; } return; }
      was = String(was);
      if (cur === was) return;
      if (cur == null && (was === "gone" || !(was.split("|")[0] >= today))) return;
      out.push({ r: r, was: was, cur: cur });
    });
    if (dirty) putJ(SEEN, seen);
    return out;
  }
  function ackChange(ids) {
    var seen = getJ(SEEN, {}) || {};
    ids.forEach(function (id) { var d = D[id]; seen[id] = d ? seenVal(d) : "gone"; });
    putJ(SEEN, seen);
  }
  function chText(c) {
    var w = c.was.split("|"), parts = [];
    if (c.cur == null) return "no longer on Still Open, although its deadline (" + fmt(w[0], true) + ") has not passed: the call may have been withdrawn, or we found a problem with it. Check its official page.";
    var n = c.cur.split("|");
    if ((w[0] || "") !== (n[0] || "")) {
      if (!n[0]) parts.push("the deadline (" + fmt(w[0], true) + ") is no longer given");
      else if (!w[0]) parts.push("deadline now given: " + fmt(n[0], true));
      else parts.push((n[0] > w[0] ? "deadline extended: " : "deadline moved earlier: ") + fmt(w[0], true) + " → " + fmt(n[0], true));
    }
    if ((w[1] || "") !== (n[1] || "")) {
      if (!n[1]) parts.push("the start date (" + fmt(w[1], true) + ") is no longer given");
      else if (!w[1]) parts.push("start date now given: " + fmt(n[1], true));
      else parts.push("starts " + fmt(n[1], true) + " instead of " + fmt(w[1], true));
    }
    var t = parts.length ? parts.join("; ") + "." : "its dates were updated.";
    if (Object.prototype.hasOwnProperty.call(c.r.it, "dl") && c.r.it.dl && (w[0] || "") !== (n[0] || ""))
      t += " The tracker keeps the deadline you set (" + fmt(c.r.it.dl, true) + "): change it under Edit if needed.";
    return t;
  }

  function agenda(rs) {  /* today and the next six days */
    var end = addDays(today, 6), a = [];
    function add(date, what, r) { if (okIso(date) && date >= today && date <= end) a.push([date, what, r]); }
    rs.forEach(function (r) {
      if (r.st === "planning" && !r.est) add(r.dl, "Deadline", r);
      if (r.st === "planning" && touched(r.it)) { var ns = nextStep(r); if (ns) add(ns.date, ns.t + " (your plan)", r); }
      if (r.st === "revise") add(r.rd, "Revision due", r);
      if (waiting(r.st)) add(r.dec, "Decision expected" + (r.decP ? " (" + decFmt(r) + ")" : ""), r);
      if (r.st === "accepted" && r.kind !== "journals") add(r.es, r.kind === "funding" ? "Starts" : "Begins", r);
    });
    a.sort(function (x, y) { return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0; });
    return a;
  }

  /* ---- warnings ---- */
  function warnings(rs) {
    var w = [], live = rs.filter(function (r) { return (r.st === "planning" && !r.missed) || waiting(r.st) || r.st === "revise" || r.st === "accepted"; });
    /* events at the same time (journals have no event to be at) */
    var ev = live.filter(function (r) { return okIso(r.es) && r.ee >= today && r.kind !== "journals"; });
    ev.sort(function (a, b) { return a.es < b.es ? -1 : 1; });
    var pairs = [];
    for (var i = 0; i < ev.length; i++) for (var j = i + 1; j < ev.length; j++) {
      if (ev[j].es > ev[i].ee) break;
      pairs.push([ev[i], ev[j]]);
    }
    pairs.forEach(function (p, k) {
      p[0].clash = p[1].clash = true;
      if (k >= 5) return;
      var both = p[0].st === p[1].st ? ", both " + STN[p[0].st].toLowerCase() : "";
      w.push(["clash", "Dates overlap: ", p[0].title + " (" + range(p[0].es, p[0].ee) + ") and " + p[1].title + " (" +
              range(p[1].es, p[1].ee) + ")" + both + "."]);
    });
    if (pairs.length > 5) w.push(["clash", "", (pairs.length - 5) + " more overlaps are marked ⚠ in the table."]);
    /* three or more deadlines in seven days */
    var dl = live.filter(function (r) { return r.st === "planning" && !r.est && okIso(r.dl) && r.dl >= today; });
    dl.sort(function (a, b) { return a.dl < b.dl ? -1 : 1; });
    for (var a = 0; a < dl.length;) {
      var end = addDays(dl[a].dl, 6), grp = dl.filter(function (r, x) { return x >= a && r.dl <= end; });
      if (grp.length >= 3) {
        w.push(["week", grp.length + " deadlines in one week ", "(" + range(grp[0].dl, grp[grp.length - 1].dl) + "): " +
                grp.map(function (r) { return r.title; }).join("; ") + "."]);
        a += grp.length;
      } else a++;
    }
    /* deadlines and revisions due in a few days are in "This week" (agenda) */
    function inDays(n) { return n === 0 ? "today" : "in " + n + (n === 1 ? " day" : " days"); }
    live.forEach(function (r) {
      if (waiting(r.st) && okIso(r.dec) && r.dec < today)
        w.push(["late", "Decision expected by " + decFmt(r) + ": ", r.title + ". If you have heard back, set its status."]);
      if (r.st === "planning" && !r.est && okIso(r.dl) && r.dl >= today) {
        var n = days(today, r.dl), cl = clItems(r), refs = cl.filter(function (x) { return x.k === "refs"; })[0];
        if (refs && !r.it.rf && n <= 28)
          w.push(["refs", "Reference letters: ", r.title + " asks for " + (refs.n ? refs.n + (refs.n === 1 ? " letter" : " letters") : "reference letters") +
                  " and the deadline is " + inDays(n) + ". Ask your referees now, then mark the letters as asked in its checklist."]);
        else if (refs && r.it.rf === "asked" && n <= 7)
          w.push(["refs", "Reference letters: ", "check that the letters for " + r.title + " have arrived (deadline " + inDays(n) + ")."]);
        var todo = cl.filter(function (x) { return !x.done && x.k !== "refs"; });
        if (n <= 7 && todo.length && touched(r.it))
          w.push(["todo", "Not ready yet: ", r.title + ": " + todo.map(function (x) { return x.own ? x.t : x.k === "cv" ? "CV" : x.t.toLowerCase(); }).join(", ") + " (deadline " + inDays(n) + ")."]);
      }
      if (trip(r) && okIso(r.es) && r.es >= today && goTouched(r.it)) {
        var nb = days(today, r.es), nt = goItems(r).filter(function (x) { return !x.done && (x.k === "g-reg" || x.k === "g-travel" || x.k === "g-stay"); });
        if (nb <= 14 && nt.length)
          w.push(["todo", "Before you go: ", r.title + " starts " + inDays(nb) + "; not ticked yet: " + nt.map(function (x) { return x.t.toLowerCase(); }).join(", ") + "."]);
      }
      if (r.vs && r.kind !== "journals" && okIso(r.es) && r.es >= today) {
        var ne = days(today, r.es);
        if (r.vs === "needed" && ne <= 90)
          w.push(["visa", "Visa: ", "apply now for " + r.title + " (starts " + inDays(ne) + "): appointments and checks can take weeks."]);
        else if (r.vs === "applied" && ne <= 21)
          w.push(["visa", "Visa: ", "not received yet for " + r.title + ", which starts " + inDays(ne) + "."]);
      }
    });
    return w;
  }

  /* ---- drawing ---- */
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function small(text, title) { var s = el("span", "tr-src", text); if (title) s.title = title; return s; }
  function btn(text, cls, fn) { var b = el("button", cls || "pill", text); b.type = "button"; b.addEventListener("click", fn); return b; }

  var box = el("div", "tr-box"); box.id = "tr-box";
  var tabs = el("div", "tr-tabs"); tabs.setAttribute("role", "tablist");
  var tA = btn("Applications", "pill", function () { view("apps"); }), tC = btn("Cards", "pill", function () { view("cards"); });
  [tA, tC].forEach(function (t) { t.setAttribute("role", "tab"); tabs.appendChild(t); });
  var bar = document.getElementById("bm-bar");
  main.insertBefore(tabs, bar || list);
  list.parentNode.insertBefore(box, list.nextSibling);

  function view(v) {
    var apps = v === "apps";
    main.classList.toggle("tr-on", apps);
    tA.classList.toggle("on", apps); tC.classList.toggle("on", !apps);
    tA.setAttribute("aria-selected", String(apps)); tC.setAttribute("aria-selected", String(!apps));
    try { localStorage.setItem(VKEY, v); } catch (e) {}
    if (apps) draw();
  }

  function statusSel(r) {
    var s = el("select", "st st-" + r.st); s.setAttribute("aria-label", "Status of " + r.title);
    ST.forEach(function (o) {
      if (o[0] === "revise" && r.kind !== "journals" && r.kind !== "other" && r.st !== "revise") return;  /* R&R: journals */
      var op = el("option", "", o[1]); op.value = o[0]; s.appendChild(op);
    });
    s.value = r.st;
    s.addEventListener("change", function () {
      var v = s.value, ch = { s: v };
      if (waiting(v) && !r.sd) ch.sd = today;
      if ((v === "accepted" || v === "rejected") && !r.dd) ch.dd = today;
      if (v === "planning" || waiting(v) || v === "revise") ch.dd = undefined;
      if (v === "planning") ch.sd = undefined;
      else ch.est = undefined;
      var saved = setItem(r.id, ch); draw();
      if (v === "accepted" && saved) cheer(r);
      if ((v === "rejected" || v === "withdrawn") && saved && !r.ar) askArchive(r, v);
    });
    return s;
  }

  /* Dan 11.12 21:28: congratulations when a call is set to Accepted, with a short burst of confetti (none with Reduce
     motion); the note stays 10 seconds, or until closed */
  function cheer(r) {
    var old = document.getElementById("tr-cheer"); if (old) old.remove();
    var t = el("div", "tr-cheer"), tx = el("div", "tr-cheer-t"); t.id = "tr-cheer"; t.setAttribute("role", "status");
    var what = r.kind === "journals" ? "Your paper was accepted" : r.kind === "funding" ? "Your application was successful"
      : r.kind === "schools" ? "You were accepted" : "Your proposal was accepted";
    tx.appendChild(el("b", "", "🎉 Congratulations! " + what + ": "));
    var ct = r.title.length > 110 ? r.title.slice(0, 105).replace(/\s+\S*$/, "").replace(/[\s,;:.\u2013\u2014-]+$/, "") + "…" : r.title.replace(/\s+$/, "");
    tx.appendChild(document.createTextNode(/[.!?…]$/.test(ct) ? ct : ct + "."));
    if (r.kind !== "journals" && r.kind !== "funding") {
      var nx = el("span", "tr-cheer-n", "Next: registration, travel and, if you need one, a visa. ");
      nx.appendChild(btn("Open its checklist", "tr-ed", function () {
        openCl = r.id; t.remove(); draw();
        var c = box.querySelector("tr.tr-cl"); if (c) c.scrollIntoView({ block: "center" });
      }));
      tx.appendChild(nx);
    }
    var x = btn("×", "trk-x", function () { bye(t); }); x.setAttribute("aria-label", "Close");
    t.appendChild(tx); t.appendChild(x); document.body.appendChild(t);
    autoHide(t, 7000);
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var cf = el("div", "tr-cf"); cf.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 28; i++) {
      var pc = el("i", "c" + (i % 5)), a = Math.PI * (0.15 + 0.7 * Math.random()), v = 140 + Math.random() * 120;
      pc.style.setProperty("--dx", Math.round(Math.cos(a) * v * (Math.random() < .5 ? -1 : 1)) + "px");
      pc.style.setProperty("--dy", Math.round(Math.sin(a) * v * .35) + "px");  /* the toast is at the top now: out of its lower edge, down */
      pc.style.setProperty("--r", Math.round(360 + Math.random() * 540) + "deg");
      pc.style.animationDelay = Math.round(Math.random() * 120) + "ms";
      cf.appendChild(pc);
    }
    t.appendChild(cf);
    setTimeout(function () { cf.remove(); }, 1900);
  }

  /* Dan 12.12 14:04: an archive instead of deleting. Archived: out of the table, the bookmarks and the warnings, with its
     dates, notes and checklist kept (and its line in the CSV); Restore brings it back. Delete (for good) only there */
  /* Dan 12.12 14:15: the toasts sit at the top and go away by themselves, as toasts do elsewhere: 6-8 s, a thin line
     shows the time left; the time stops while the pointer is over it or a button in it has the focus; Esc closes it */
  function bye(t) {
    if (!t || !t.isConnected || t.dataset.out) return;
    t.dataset.out = "1"; clearTimeout(t._tm); t.removeAttribute("id");  /* gone at once for the page; it only fades out */
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) { t.remove(); return; }
    t.classList.add("out"); setTimeout(function () { t.remove(); }, 220);
  }
  function autoHide(t, ms) {
    var left = ms, t0 = 0, over = false, line = el("i", "tr-tl");
    line.setAttribute("aria-hidden", "true"); line.style.animationDuration = ms + "ms"; t.appendChild(line);
    function go() { clearTimeout(t._tm); t0 = Date.now(); t._tm = setTimeout(function () { bye(t); }, left); t.classList.remove("held"); }
    function hold() { if (t.classList.contains("held")) return; clearTimeout(t._tm); left = Math.max(left - (Date.now() - t0), 0); t.classList.add("held"); }
    function free() { if (over || t.contains(document.activeElement)) return; left = Math.max(left, 2500); go(); }
    t.addEventListener("mouseenter", function () { over = true; hold(); });
    t.addEventListener("mouseleave", function () { over = false; free(); });
    t.addEventListener("focusin", hold);
    t.addEventListener("focusout", function () { setTimeout(free, 0); });
    t.addEventListener("keydown", function (e) { if (e.key === "Escape") bye(t); });
    go();
  }
  function toast(cls, head, text, acts) {
    var old = document.getElementById("tr-cheer"); if (old) old.remove();
    var t = el("div", "tr-cheer " + cls), tx = el("div", "tr-cheer-t"); t.id = "tr-cheer"; t.setAttribute("role", "status");
    if (head) tx.appendChild(el("b", "", head));
    tx.appendChild(document.createTextNode(text));
    if (acts && acts.length) {
      var row = el("span", "tr-cheer-n");
      acts.forEach(function (a) { row.appendChild(btn(a[0], a[2] || "tr-ed", function () { bye(t); a[1](); })); });
      tx.appendChild(row);
    }
    var x = btn("×", "trk-x", function () { bye(t); }); x.setAttribute("aria-label", "Close");
    t.appendChild(tx); t.appendChild(x); document.body.appendChild(t);
    autoHide(t, acts && acts.length ? 8000 : 6000);
    return t;
  }
  function short(title) { return title.length > 90 ? title.slice(0, 85).replace(/\s+\S*$/, "").replace(/[\s,;:.\u2013\u2014-]+$/, "") + "…" : title; }
  function archive(r) {
    var ch = { ar: 1 }; if (!T.items[r.id]) ch.s = r.st;
    setItem(r.id, ch);
    var b = loadB(), i = b.indexOf(r.id); if (i >= 0) { b.splice(i, 1); storeB(b); }
    if (openCl === r.id) openCl = null;
    if (editing === r.id) editing = null;
    draw();
    toast("tr-bye", "", "Moved to the archive: " + short(r.title) + ". The chip “Archive” above the table shows it.", [["Undo", function () { restore(r.id); }]]);
  }
  function restore(id) {
    setItem(id, { ar: undefined });
    if (ID.test(id)) { var b = loadB(); if (b.indexOf(id) < 0) { b.push(id); storeB(b); } }  /* back in the bookmarks */
    if (filter === "ar" && !rows().some(function (r) { return r.ar; })) filter = "";
    draw();
  }
  function delForGood(r) {
    var keepIt = T.items[r.id] ? JSON.parse(JSON.stringify(T.items[r.id])) : null, bi = loadB().indexOf(r.id);
    removeItem(r.id);
    if (filter === "ar" && !rows().some(function (x) { return x.ar; })) filter = "";
    draw();
    toast("tr-bye", "", "Deleted: " + short(r.title) + ".", [["Undo", function () {
      if (keepIt) { T.items[r.id] = keepIt; delete T.del[r.id]; saveT(); }
      if (bi >= 0) { var b = loadB(); if (b.indexOf(r.id) < 0) { b.splice(Math.min(bi, b.length), 0, r.id); storeB(b); } }
      draw();
    }]]);
  }
  /* after Rejected or Withdrawn: offer the archive (Dan 12.12 14:03) */
  function askArchive(r, v) {
    toast("tr-bye", v === "rejected" ? "Not this time. " : "Withdrawn. ",
          short(r.title) + ": move it to the archive? It keeps its dates, notes and checklist, and you can bring it back.",
          [["Move to the archive", function () { archive(r); }, "pill tr-arc"], ["Keep it in the list", function () {}]]);
  }
  /* ---- Dan 12.12 14:10: Safari's calendar is small and its size cannot be set: on a computer the date fields open our
     own, larger calendar (days of 40 px, weeks from Monday, "31 Jan 2027" as on the site); phones keep their own picker.
     The native field stays (hidden) as the value the rest of the code reads and its change event ---- */
  var FINE = !!(window.matchMedia && matchMedia("(hover:hover) and (pointer:fine)").matches);
  var MONL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var cal = null;
  function calClose(back) {
    if (!cal) return;
    var b = cal._btn; cal.remove(); cal = null;
    document.removeEventListener("mousedown", calOut, true); window.removeEventListener("scroll", calScroll, true); window.removeEventListener("resize", calShut);
    if (back && b && b.isConnected) b.focus();
  }
  function calShut() { calClose(false); }
  function calOut(e) { if (cal && !cal.contains(e.target) && e.target !== cal._btn && !cal._btn.contains(e.target)) calClose(false); }
  function calScroll(e) { if (cal && e.target !== document && e.target !== document.documentElement && !cal.contains(e.target)) calClose(false); }
  function calOpen(b, value, pick, o) {
    calClose(false);
    var c = el("div", "tr-cal"); c.setAttribute("role", "dialog"); c.setAttribute("aria-label", o.title || "Choose a date"); c._btn = b;
    var sel = okIso(value) ? value : "", base = sel || (okIso(o.near) ? o.near : today), y = +base.slice(0, 4), m = +base.slice(5, 7) - 1, focusIso = sel || (okIso(o.near) && o.near.slice(0, 7) === base.slice(0, 7) ? o.near : today);
    var head = el("div", "tr-cal-h"), mt = el("b", "tr-cal-m"), grid = el("div", "tr-cal-g"), foot = el("div", "tr-cal-f");
    var pv = btn("‹", "tr-cal-nav", function () { shift(-1); }), nx = btn("›", "tr-cal-nav", function () { shift(1); });
    pv.setAttribute("aria-label", "Previous month"); nx.setAttribute("aria-label", "Next month");
    mt.setAttribute("aria-live", "polite");
    head.appendChild(pv); head.appendChild(mt); head.appendChild(nx);
    grid.setAttribute("role", "grid");
    function shift(k) { m += k; while (m < 0) { m += 12; y--; } while (m > 11) { m -= 12; y++; } var f = new Date(y, m, Math.min(+focusIso.slice(8, 10), new Date(y, m + 1, 0).getDate()), 12); focusIso = isoOf(f); paint(); }
    function paint(focus) {
      mt.textContent = MONL[m] + " " + y; grid.replaceChildren();
      ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].forEach(function (w) { var h = el("span", "tr-cal-wd", w); h.setAttribute("aria-hidden", "true"); grid.appendChild(h); });
      var first = new Date(y, m, 1, 12), lead = (first.getDay() + 6) % 7, d0 = new Date(y, m, 1 - lead, 12);
      for (var i = 0; i < 42; i++) {
        var d = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i, 12), iso = isoOf(d), out = d.getMonth() !== m;
        if (i === 35 && out) break;  /* five weeks are enough this month */
        var db = el("button", "tr-cal-d" + (out ? " out" : "") + (iso === today ? " today" : "") + (iso === sel ? " sel" : ""), String(d.getDate()));
        db.type = "button"; db.dataset.iso = iso; db.tabIndex = iso === focusIso ? 0 : -1;
        db.setAttribute("aria-label", d.getDate() + " " + MONL[d.getMonth()] + " " + d.getFullYear() + (iso === today ? ", today" : ""));
        if (iso === sel) db.setAttribute("aria-pressed", "true");
        grid.appendChild(db);
      }
      if (focus) { var f = grid.querySelector('[data-iso="' + focusIso + '"]'); if (f) f.focus(); }
    }
    grid.addEventListener("click", function (e) { var t = e.target.closest(".tr-cal-d"); if (t) { calClose(true); pick(t.dataset.iso); } });
    c.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); calClose(true); return; }
      if (e.key === "Tab") {  /* the focus stays in the calendar */
        var fs = [].filter.call(c.querySelectorAll("button"), function (x) { return x.tabIndex >= 0; });
        if (!fs.length) return;
        var i = fs.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); fs[fs.length - 1].focus(); } else if (!e.shiftKey && i === fs.length - 1) { e.preventDefault(); fs[0].focus(); }
        return;
      }
      var t = e.target.closest && e.target.closest(".tr-cal-d"); if (!t) return;
      var k = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (k) { e.preventDefault(); focusIso = addDays(t.dataset.iso, k); y = +focusIso.slice(0, 4); m = +focusIso.slice(5, 7) - 1; paint(true); }
      else if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); focusIso = t.dataset.iso; shift(e.key === "PageUp" ? -1 : 1); paint(true); }
    });
    var tb = btn("Today", "tr-cal-b", function () { calClose(true); pick(today); }); foot.appendChild(tb);
    if (o.reset) foot.appendChild(btn(o.reset[0], "tr-cal-b", function () { calClose(true); pick(o.reset[1] || ""); }));
    else if (sel && o.clear !== false) foot.appendChild(btn("Clear", "tr-cal-b", function () { calClose(true); pick(""); }));
    c.appendChild(head); c.appendChild(grid); c.appendChild(foot);
    paint(); document.body.appendChild(c); cal = c;
    var r = b.getBoundingClientRect(), w = c.offsetWidth, h = c.offsetHeight, vw = document.documentElement.clientWidth;
    var left = Math.min(Math.max(8, r.left), vw - w - 8), top = r.bottom + 6;
    if (top + h > innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6;  /* no room below: above the field */
    c.style.left = Math.round(left + scrollX) + "px"; c.style.top = Math.round(top + scrollY) + "px";
    document.addEventListener("mousedown", calOut, true); window.addEventListener("scroll", calScroll, true); window.addEventListener("resize", calShut);
    var f0 = grid.querySelector('[data-iso="' + focusIso + '"]') || grid.querySelector(".tr-cal-d:not(.out)"); if (f0) { f0.tabIndex = 0; f0.focus(); }
  }
  /* a date field: on a computer a button with the date ("31 Jan 2027") that opens the calendar; elsewhere the field itself */
  function dateBtn(i, o) {
    o = o || {};
    if (!FINE) return i;
    var w = el("span", "tr-dp"), b = el("button", "tr-dp-b"); b.type = "button"; b.setAttribute("aria-haspopup", "dialog");
    var ic = el("i", "so-ci so-i-date"); ic.setAttribute("aria-hidden", "true");
    var tx = el("span", "tr-dp-t");
    function label() {
      var ok = okIso(i.value); tx.textContent = ok ? fmt(i.value, true) : o.ph || "Set a date"; b.classList.toggle("ph", !ok);
      b.setAttribute("aria-label", (i.getAttribute("aria-label") || o.name || "Date") + ": " + (ok ? fmt(i.value, true) : "not set") + ". Opens a calendar");
    }
    b.appendChild(ic); b.appendChild(tx);
    i.classList.add("tr-dp-i");  /* hidden: the button shows it */
    b.addEventListener("click", function () {
      if (cal && cal._btn === b) { calClose(true); return; }
      calOpen(b, i.value, function (v) { if (v === i.value) return; i.value = v; label(); i.dispatchEvent(new Event("change", { bubbles: true })); },
              { near: typeof o.near === "function" ? o.near() : o.near, reset: o.reset, clear: o.clear, title: i.getAttribute("aria-label") || o.name });
    });
    w.appendChild(i); w.appendChild(b); label(); w._label = label;
    return w;
  }
  function dateFields(root) {  /* every date field in a form (the edit form, the place-and-dates form) */
    if (!FINE) return;
    [].forEach.call(root.querySelectorAll('input[type="date"]:not(.tr-dp-i)'), function (i) {
      var p = i.parentNode, nx = i.nextSibling, lb = i.closest("label");
      var w = dateBtn(i, { name: lb ? (lb.firstChild && lb.firstChild.textContent) : "" }); p.insertBefore(w, nx);
    });
  }
  /* ---- Dan 12.12 14:10: where Still Open has no dates, place, fee or support for a call, the visitor fills them in, in
     the cell itself. Only what the call lacks (the call's own values keep flowing); saved over it as es, ee, loc, fee,
     aid, like the edit form, so they count in the overlap warning, This week, the .ics and the CSV ---- */
  function lacks(r, which) {
    var d = r.d || {}, o = {};
    if (which === "ev") { o.dates = !d.es; o.place = !(d.loc || d.cty); }
    else { o.fee = !d.fee; o.aid = !d.aid; }
    return o;
  }
  function cellBtn(r, which, text) {
    var b = btn(text, "tr-add", function () { cellEd = r.id + "|" + which; draw(); });
    var what = which === "ev" ? (text === "+ Dates" ? "the dates" : text === "+ Place" ? "the place" : text === "Change" ? "your dates and place" : "the dates and place")
                              : (text === "+ Fee" ? "the fee" : text === "+ Support" ? "the support" : text === "Change" ? "your fee and support" : "the fee and support");
    b.title = (text === "Change" ? "Change " : "Add ") + what + " (Still Open has none for this call)";
    b.setAttribute("aria-label", b.title.replace(/ \(.*$/, "") + ": " + r.title);
    return b;
  }
  function cellForm(r, which) {
    var f = el("form", "tr-cform"), it = r.it, lk = lacks(r, which), ins = {};
    f.setAttribute("aria-label", (which === "ev" ? "Dates and place of " : "Fee and support of ") + r.title);
    function add(label, name, type, val, ph) {
      var l = el("label"), i = el("input", "tr-cin"); l.appendChild(el("span", "", label));
      i.type = type; i.name = name; i.value = val || ""; if (ph) i.placeholder = ph; if (type === "text") i.maxLength = 120;
      i.setAttribute("aria-label", label + ", " + r.title);
      l.appendChild(i); f.appendChild(l); ins[name] = i; return i;
    }
    if (which === "ev") {
      if (lk.dates) {
        add(r.kind === "funding" ? "Starts" : "From", "es", "date", okIso(it.es) ? it.es : "");
        add(r.kind === "funding" ? "Ends" : "To", "ee", "date", okIso(it.ee) && it.ee !== it.es ? it.ee : "");
      }
      if (lk.place) add("Place", "loc", "text", [it.loc, it.cty].filter(Boolean).join(", "), "City, country or Online");
    } else {
      if (lk.fee) add("Fee", "fee", "text", it.fee, "e.g. €120 or free");
      if (lk.aid) add("Support", "aid", "text", it.aid, "e.g. travel grants");
    }
    var a = el("div", "tr-cacts"), sv = el("button", "pill tr-save", "Save"); sv.type = "submit"; a.appendChild(sv);
    a.appendChild(btn("Cancel", "pill", function () { cellEd = null; draw(); }));
    f.appendChild(a);
    f.addEventListener("keydown", function (e) { if (e.key === "Escape" && !cal) { cellEd = null; draw(); } });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var ch = {}, v = {};
      Object.keys(ins).forEach(function (k) { v[k] = ins[k].value.trim(); });
      if ("es" in v) {
        var es = okIso(v.es) ? v.es : okIso(v.ee) ? v.ee : "", ee = okIso(v.ee) && v.ee > es ? v.ee : "";
        ch.es = es || undefined; ch.ee = ee || undefined;
      }
      if ("loc" in v) { ch.loc = v.loc ? v.loc.slice(0, 120) : undefined; ch.cty = undefined; }
      if ("fee" in v) ch.fee = v.fee ? v.fee.slice(0, 120) : undefined;
      if ("aid" in v) ch.aid = v.aid ? v.aid.slice(0, 120) : undefined;
      if (!T.items[r.id]) {
        if (!Object.keys(ch).some(function (k) { return ch[k] !== undefined; })) { cellEd = null; draw(); return; }  /* nothing typed */
        ch.s = r.st;
      }
      setItem(r.id, ch); cellEd = null; draw();
    });
    dateFields(f);
    setTimeout(function () { var x = f.querySelector("input:not(.tr-dp-i),.tr-dp-b"); if (x && FINE) x.focus(); }, 0);
    return f;
  }
  /* ---- Dan 12.12 14:35: sort (by status as before, deadline, decision date, kind, title) and search the list ---- */
  function norm(x) { return String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
  function hit(r, words) {
    if (!words.length) return true;
    var h = norm([r.title, r.n, r.loc, r.cty, r.fee, r.aid, KN[r.kind], STN[r.st], r.sid].join(" "));
    return words.every(function (w) { return h.indexOf(w) >= 0; });
  }
  var KORD = { conferences: 0, journals: 1, funding: 2, schools: 3, jobs: 4, other: 5 };
  function dueOf(r) { return r.st === "revise" && okIso(r.rd) ? r.rd : okIso(r.dl) ? r.dl : ""; }
  function byDue(a, b) {  /* coming deadlines first (soonest on top), then none, then passed ones (latest first) */
    var x = dueOf(a), y = dueOf(b), gx = !x ? 1 : x >= today ? 0 : 2, gy = !y ? 1 : y >= today ? 0 : 2;
    if (gx !== gy) return gx - gy;
    return gx === 0 ? (x < y ? -1 : x > y ? 1 : 0) : gx === 2 ? (x > y ? -1 : x < y ? 1 : 0) : 0;
  }
  function decOf(r) { return r.st === "accepted" || r.st === "rejected" ? [1, r.dd] : r.st === "withdrawn" ? [2, ""] : [0, r.dec]; }
  function sortRows(list) {
    if (sortBy === "status") return list;  /* rows() order: by status, then dates */
    var idx = new Map(); list.forEach(function (r, i) { idx.set(r, i); });
    var f = sortBy === "deadline" ? byDue
      : sortBy === "decision" ? function (a, b) {  /* answers still to come first (soonest on top), then the ones that came, then none */
          var x = decOf(a), y = decOf(b), ex = okIso(x[1]) ? 0 : 1, ey = okIso(y[1]) ? 0 : 1;
          return ex - ey || x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0);
        }
      : sortBy === "kind" ? function (a, b) { return (KORD[a.kind] == null ? 9 : KORD[a.kind]) - (KORD[b.kind] == null ? 9 : KORD[b.kind]) || byDue(a, b); }
      : function (a, b) { return a.title.localeCompare(b.title, "en", { sensitivity: "base", numeric: true }); };
    return list.slice().sort(function (a, b) { return f(a, b) || idx.get(a) - idx.get(b); });
  }
  function toolsRow() {
    var row = el("div", "tr-tools"), fw = el("label", "tr-find"), fi = el("input", "tr-find-in");
    var ic = el("i", "tr-find-ic"); ic.setAttribute("aria-hidden", "true"); fw.appendChild(ic);
    fi.type = "search"; fi.value = query; fi.placeholder = "Search your list"; fi.autocomplete = "off"; fi.spellcheck = false;
    fi.setAttribute("aria-label", "Search the calls you track (title, notes, place, fee)");
    function again(pos) { draw(); var n = box.querySelector(".tr-find-in"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} } }
    fi.addEventListener("input", function () { query = fi.value; again(fi.selectionStart); });
    fi.addEventListener("keydown", function (e) { if (e.key === "Escape" && fi.value) { e.preventDefault(); query = ""; again(0); } });
    fw.appendChild(fi); row.appendChild(fw);
    var sl = el("label", "sort tr-sort"); sl.appendChild(document.createTextNode("Sort "));
    var ss = el("select", "tr-sort-sel");
    SORTS.forEach(function (o) { var op = el("option", "", o[1]); op.value = o[0]; ss.appendChild(op); });
    ss.value = sortBy;
    ss.addEventListener("change", function () { sortBy = ss.value; putJ(SORTK, sortBy); draw(); var n = box.querySelector(".tr-sort-sel"); if (n) n.focus(); });
    sl.appendChild(ss); row.appendChild(sl);
    return row;
  }
  var COLS_N = 8;  /* columns of the table (Dan 12.12: no column of its own for Edit) */
  /* Dan 12.12: the expected decision date is a field in the table. Saved on change; the table is drawn again when
     the field is left (Safari changes the value at every part of the date typed: drawing then would drop the focus) */
  function decInput(r) {
    var w = el("div", "tr-decw"), i = el("input", "tr-dec-in"), dirty = false;
    i.type = "date"; i.value = okIso(r.dec) ? r.dec : "";
    i.setAttribute("aria-label", "Date the decision is expected for " + r.title);
    i.addEventListener("change", function () {
      var v = okIso(i.value) ? i.value : "", site = r.d && r.d.dec || "", ch = {};
      if (i.value && !v) return;
      ch.d = !v || (r.d && v === site) ? undefined : v;  /* empty, or the call's own date: the call's date (if any) again */
      if (!T.items[r.id]) ch.s = r.st;
      setItem(r.id, ch); dirty = true;
      if (document.activeElement !== i) { dirty = false; draw(); }
    });
    i.addEventListener("blur", function () { if (dirty) { dirty = false; setTimeout(draw, 0); } });
    w.appendChild(dateBtn(i, { ph: "Set a date", near: okIso(r.dl) && r.dl > today ? r.dl : today,
                               reset: r.d && r.d.dec && r.decSrc === "mine" ? ["The call's date (" + fmt(r.d.dec, true) + ")", ""] : null }));
    var q = r.d && r.d.dq ? "The call says: " + r.d.dq : "";
    if (r.decSrc === "call") w.appendChild(r.decP ? small("the call says " + decFmt(r), q) : small("from the call", q));
    else if (r.decSrc === "mine") w.appendChild(small("your date"));
    else w.appendChild(small(r.own || !r.d ? "when they will answer" : "not in the call"));
    return w;
  }
  function grow(t) { t.style.height = "auto"; t.style.height = Math.max(t.scrollHeight + 3, 36) + "px"; }
  function noteInput(r) {  /* Dan 12.12: a text field instead of the Edit button; saved as it is typed */
    var t = el("textarea", "tr-note-in"), tmr = null;
    t.rows = 1; t.maxLength = 2000; t.value = r.n || ""; t.placeholder = "Add a note";
    t.setAttribute("aria-label", "Notes on " + r.title);
    function flush() {
      clearTimeout(tmr); tmr = null; if (flushAb === flush) flushAb = null;
      var v = t.value.trim(), ch = { n: v ? v : undefined };
      if ((T.items[r.id] || {}).n === ch.n || (!T.items[r.id] && !v)) return;
      if (!T.items[r.id]) ch.s = r.st;
      setItem(r.id, ch);
    }
    t.addEventListener("input", function () { grow(t); clearTimeout(tmr); flushAb = flush; tmr = setTimeout(flush, 600); });
    t.addEventListener("blur", function () { if (flushAb === flush) flush(); });
    return t;
  }
  function editRow(r, cols) {
    var tr = el("tr", "tr-edit"), td = el("td"); td.colSpan = cols; tr.appendChild(td);
    var f = el("form", "tr-form"); td.appendChild(f);
    function field(label, name, type, value, wide, opts) {
      var l = el("label", wide ? "wide" : ""), s = el("span", "", label), i;
      if (type === "textarea") { i = el("textarea"); i.rows = 3; }
      else if (type === "select") {
        i = el("select");
        (opts || Object.keys(KN).map(function (k) { return [k, KN[k]]; })).forEach(function (o) { var op = el("option", "", o[1]); op.value = o[0]; i.appendChild(op); });
      } else { i = el("input"); i.type = type; if (type === "number") { i.min = "0"; i.step = "any"; i.inputMode = "decimal"; } }
      i.name = name; i.value = value || "";
      l.appendChild(s); l.appendChild(i); f.appendChild(l);
      return i;
    }
    if (r.own) {
      field("Title", "t", "text", r.own ? r.it.t : r.title, true).required = true;
      field("Kind", "k", "select", r.kind);
      field("Link", "url", "url", r.it.url || "");
      field("City", "loc", "text", r.loc);
      field("Country", "cty", "text", r.cty);
      field("Fee", "fee", "text", r.fee);
      field("Financial support", "aid", "text", r.aid);
    }
    field("Deadline", "dl", "date", r.dl).parentNode.classList.add("nl");  /* the dates, then the submission and the trip, each from a new line */
    field("Submitted on", "sd", "date", r.sd);
    if (r.st === "revise") field("Revision due", "rd", "date", r.rd);
    field("Decision expected", "d", "date", r.dec);
    if (r.st === "accepted" || r.st === "rejected") field("Decided on", "dd", "date", r.dd);
    field(r.kind === "funding" ? "Starts" : "Event starts", "es", "date", r.es);
    field(r.kind === "funding" ? "Ends" : "Event ends", "ee", "date", r.ee === r.es && !(r.it.ee) ? "" : r.ee);
    var sidI = field("Submission no.", "sid", "text", r.sid); sidI.maxLength = 80; sidI.parentNode.classList.add("nl");
    field("Submission portal (link)", "pu", "url", r.it.pu || "");
    if (r.kind !== "journals") {
      field("Visa", "vs", "select", r.vs, false, VS);
      field("Trip costs (travel, stay, fee)", "tc", "number", r.tc == null ? "" : String(r.tc));
      field("Support received", "ts", "number", r.ts == null ? "" : String(r.ts));
      var cuI = field("Currency", "cu", "text", r.cu || getJ(CUR, "") || "EUR"); cuI.maxLength = 8; cuI.setAttribute("autocapitalize", "characters");
    }
    if (r.own && !T.items[r.id]) field("Notes", "n", "textarea", r.n, true);  /* a new call of one's own; the others: Notes in the table */
    if (r.d && r.d.dq) f.appendChild(el("p", "tr-q", "The call says: " + r.d.dq + (r.decP ? (/[.!?…]$/.test(r.d.dq) ? " " : ". ") + "No exact day, so the decision date above is the end of " + decFmt(r, true) + "." : "")));
    var acts = el("div", "tr-facts");
    var save = el("button", "pill tr-save", "Save"); save.type = "submit"; acts.appendChild(save);
    acts.appendChild(btn("Cancel", "pill", function () { editing = null; draw(); }));
    f.appendChild(acts);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = {}; [].forEach.call(f.elements, function (x) { if (x.name) v[x.name] = x.value.trim(); });
      var ch = {}, d = r.d;
      ["dl", "d", "es", "ee", "loc", "cty", "fee", "aid"].forEach(function (k) {
        if (!(k in v)) return;
        var site = d ? (k === "d" ? d.dec : d[k]) || "" : "";
        if (k === "ee" && !v.ee && v.es) { ch.ee = undefined; if (!d) return; }
        ch[k] = d && v[k] === site ? undefined : v[k];  /* same as the call: the site's value keeps flowing */
        if (!d && !v[k]) ch[k] = undefined;
      });
      if (okIso(v.es) && okIso(v.ee) && v.ee < v.es) ch.ee = undefined;
      ch.sd = v.sd || undefined;
      if ("rd" in v) ch.rd = v.rd || undefined;
      if ("dd" in v) ch.dd = v.dd || undefined;
      if ("n" in v) ch.n = v.n || undefined;
      ch.sid = v.sid ? v.sid.slice(0, 80) : undefined;
      ch.pu = /^https?:\/\//.test(v.pu || "") ? v.pu : undefined;
      if ("vs" in v) {
        var tc = num(v.tc), ts = num(v.ts), cu = (v.cu || "").toUpperCase().slice(0, 8);
        ch.vs = v.vs && VSN[v.vs] ? v.vs : undefined;
        ch.tc = tc == null ? undefined : tc; ch.ts = ts == null ? undefined : ts;
        ch.cu = (tc != null || ts != null) && cu ? cu : undefined;
        if (ch.cu) putJ(CUR, ch.cu);
      }
      if (r.est && v.dl !== r.dl) ch.est = undefined;  /* the visitor's own date now, not the estimate */
      if (r.own) { ch.c = 1; ch.t = v.t || "Untitled"; ch.k = v.k || "other"; ch.url = /^https?:\/\//.test(v.url) ? v.url : undefined; }
      if (!r.own && !T.items[r.id] && !ch.s) ch.s = r.st;
      setItem(r.id, ch); editing = null; draw();
    });
    dateFields(f);
    if (FINE)  /* a phone would open its keyboard or date wheel */
      setTimeout(function () { var x = f.querySelector("input:not(.tr-dp-i),textarea,.tr-dp-b"); if (x) x.focus(); }, 0);
    else setTimeout(function () { tr.scrollIntoView({ block: "nearest" }); }, 0);
    return tr;
  }

  /* ---- the checklist under a row: what the call asks for, own items, the reference letters, a word counter ---- */
  function clRow(r, cols) {
    var tr = el("tr", "tr-cl"), td = el("td"); td.colSpan = cols; tr.appendChild(td);
    var it = r.it, items = clItems(r);
    function cur() { return T.items[r.id] || {}; }
    function save(ch) { if (!T.items[r.id] && !ch.s) ch.s = r.st; return setItem(r.id, ch); }
    function tick(k, on) {
      var ck = {}, o = cur().ck || {}; Object.keys(o).forEach(function (x) { ck[x] = 1; });
      if (on) ck[k] = 1; else delete ck[k];
      save({ ck: Object.keys(ck).length ? ck : undefined }); draw();
    }
    if (trip(r)) {  /* the planner's "Before I go", for a conference or a school one was accepted to */
      var gw = el("div", "tr-gob"), gh = el("p", "tr-cl-h"), gl = el("ul", "tr-cl-list");
      gh.appendChild(el("b", "", "Before you go"));
      gh.appendChild(document.createTextNode(okIso(r.es) && r.es >= today ? " – it starts " + fmt(r.es, true) : " – tick what is done"));
      gw.appendChild(gh);
      goItems(r).forEach(function (x) {
        var li = el("li", x.done ? "done" : ""), lab = el("label", "tr-cl-t"), cb = el("input"); cb.type = "checkbox"; cb.checked = x.done;
        cb.addEventListener("change", function () { tick(x.k, cb.checked); });
        lab.appendChild(cb); lab.appendChild(document.createTextNode(" " + x.t)); li.appendChild(lab);
        li.appendChild(btn("Not needed", "tr-x", function () { save({ hx: [].concat(cur().hx || [], [x.k]) }); draw(); }));
        gl.appendChild(li);
      });
      var vli = el("li", r.vs === "got" ? "done" : ""), vsel = el("select", "tr-rf");  /* the same visa field as under Edit */
      vli.appendChild(el("span", "tr-cl-t", "Visa")); vsel.setAttribute("aria-label", "Visa for " + r.title);
      VS.forEach(function (v) { var op = el("option", "", v[1]); op.value = v[0]; vsel.appendChild(op); });
      vsel.value = r.vs || "";
      vsel.addEventListener("change", function () { save({ vs: vsel.value || undefined }); draw(); });
      vli.appendChild(vsel); gl.appendChild(vli);
      gw.appendChild(gl);
      var gx = [].concat(it.hx || []).filter(function (k) { return GOK[k]; });
      if (gx.length) {
        var gp = el("p", "tr-cl-note", "Marked as not needed: " + gx.map(function (k) { return GOK[k]; }).join(", ") + ". ");
        gp.appendChild(btn("Show again", "tr-ed", function () {
          var hx = [].concat(cur().hx || []).filter(function (k) { return !GOK[k]; }); save({ hx: hx.length ? hx : undefined }); draw();
        }));
        gw.appendChild(gp);
      }
      gw.appendChild(el("p", "tr-cl-note", "Trip costs and the support you received go under Edit; the totals per year are under the table."));
      td.appendChild(gw);
    }
    td.appendChild(el("p", "tr-cl-h", r.rq ? "What the call asks for, read from its text by our program: check the call itself before you send."
      : r.own ? "Your checklist for this call." : "Our program found no list of documents in this call's text: add what it asks for."));
    var ul = el("ul", "tr-cl-list");
    items.forEach(function (x) {
      var li = el("li", x.done ? "done" : "");
      if (x.k === "refs") {
        li.appendChild(el("span", "tr-cl-t", x.n ? x.n + " reference " + (x.n === 1 ? "letter" : "letters") : "Reference letters"));
        var sel = el("select", "tr-rf"); sel.setAttribute("aria-label", "Reference letters for " + r.title);
        [["", "Not asked yet"], ["asked", "Asked"], ["got", "Received"]].forEach(function (o) { var op = el("option", "", o[1]); op.value = o[0]; sel.appendChild(op); });
        sel.value = it.rf === "asked" || it.rf === "got" ? it.rf : "";
        sel.addEventListener("change", function () { save({ rf: sel.value || undefined }); draw(); });
        li.appendChild(sel);
      } else {
        var lab = el("label", "tr-cl-t"), cb = el("input"); cb.type = "checkbox"; cb.checked = x.done;
        cb.addEventListener("change", function () {
          var ck = {}, o = cur().ck || {}; Object.keys(o).forEach(function (k) { ck[k] = 1; });
          if (cb.checked) ck[x.k] = 1; else delete ck[x.k];
          save({ ck: Object.keys(ck).length ? ck : undefined }); draw();
        });
        lab.appendChild(cb); lab.appendChild(document.createTextNode(" " + x.t)); li.appendChild(lab);
        if (x.lim) li.appendChild(small(lim(x.lim), x.q ? "The call says: " + x.q : ""));
      }
      li.appendChild(btn(x.call ? "Not needed" : "Remove", "tr-x", function () {
        var o = cur();
        if (x.call) save({ hx: [].concat(o.hx || [], [x.k]) });
        else {
          var ck = {}; Object.keys(o.ck || {}).forEach(function (k) { if (k !== x.k) ck[k] = 1; });
          var cx = [].concat(o.cx || []).filter(function (c) { return !(Array.isArray(c) && c[0] === x.k); });
          save({ cx: cx.length ? cx : undefined, ck: Object.keys(ck).length ? ck : undefined });
        }
        draw();
      }));
      ul.appendChild(li);
    });
    if (items.length) td.appendChild(ul);
    var hid = clHidden(r);
    if (hid.length) {
      var hp = el("p", "tr-cl-note", "Marked as not needed: " + hid.map(function (m) { return ML[m[0]]; }).join(", ") + ". ");
      hp.appendChild(btn("Show again", "tr-ed", function () {
        var hx = [].concat(cur().hx || []).filter(function (k) { return GOK[k]; }); save({ hx: hx.length ? hx : undefined }); draw();
      }));
      td.appendChild(hp);
    }
    var ol = otherLims(r);
    if (ol.length) td.appendChild(el("p", "tr-cl-note", "Lengths the call also gives: " + ol.map(function (x) { return LN[x[0]] + " " + lim(x[1]); }).join("; ") + "."));
    var af = el("form", "tr-cl-add"), ai = el("input"); ai.type = "text"; ai.maxLength = 120;
    ai.placeholder = "Add an item, e.g. a poster"; ai.setAttribute("aria-label", "Add an item to the checklist of " + r.title);
    var ab = el("button", "tr-go", "Add"); ab.type = "submit";
    af.appendChild(ai); af.appendChild(ab);
    af.addEventListener("submit", function (e) {
      e.preventDefault();
      var t = ai.value.trim(), cx = [].concat(cur().cx || []);
      if (!t || cx.length >= 30) return;
      cx.push(["x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), t.slice(0, 120)]);
      save({ cx: cx }); clFocus = true; draw();
    });
    td.appendChild(af);
    var ps = planSteps(r);
    if (ps.length) {  /* the planner's "Back from the deadline": four steps counted back from the deadline */
      var pw = el("div", "tr-plan"), ph = el("p", "tr-cl-h"), pol = el("ol", "tr-cl-list tr-plan-l");
      ph.appendChild(el("b", "", "Plan back from the deadline"));
      ph.appendChild(document.createTextNode(" – " + fmt(r.dl, true) + "; tick a step when it is done"));
      pw.appendChild(ph);
      ps.forEach(function (x) {
        var past = !x.done && x.date < today;
        var li = el("li", x.done ? "done" : past ? "past" : ""), lab = el("label", "tr-cl-t"), cb = el("input"); cb.type = "checkbox"; cb.checked = x.done;
        cb.addEventListener("change", function () { tick(x.k, cb.checked); });
        lab.appendChild(cb); lab.appendChild(document.createTextNode(" " + x.t)); li.appendChild(lab);
        li.appendChild(small("by " + WD[new Date(x.date + "T12:00:00").getDay()] + " " + fmt(x.date) + (past ? ", passed" : x.date === today ? ", today" : "")));
        pol.appendChild(li);
      });
      pw.appendChild(pol); td.appendChild(pw);
    }
    /* the word counter: the abstract stays in this browser, saved as it is typed */
    var al = abLim(r), wrap = el("div", "tr-ab");
    var asksAb = items.some(function (x) { return x.k === "abstract"; });
    /* the look of the site's own text boxes (Find calls for my paper): a bold label with a dash, the hint inside */
    var isAb = asksAb || !!(r.rq && r.rq.l && r.rq.l.abstract), tid = "tr-ab-" + r.id;
    var head = el("label", "tr-ab-h"); head.htmlFor = tid;
    head.appendChild(el("b", "", isAb ? "Your abstract" : "Word counter"));
    head.appendChild(document.createTextNode(isAb ? " – paste it to count its words; it stays in this browser"
      : " – for an abstract, a summary or a statement; the text stays in this browser"));
    var ta = el("textarea"); ta.id = tid; ta.rows = 5; ta.maxLength = 20000; ta.value = typeof it.ab === "string" ? it.ab : "";
    ta.placeholder = isAb ? "e.g. This paper examines…" : "Paste the text here";
    wrap.appendChild(head); wrap.appendChild(ta);
    var out = el("p", "tr-ab-n"); out.setAttribute("aria-live", "polite"); wrap.appendChild(out);
    function count() {
      var t = ta.value, w = (t.match(/\S+/g) || []).length, c = t.length, unit = al ? al[2] : "words";
      var val = unit === "characters" ? c : w, txt = money(w) + (w === 1 ? " word" : " words") + " · " + money(c) + " characters with spaces";
      var over = !!(al && unit !== "pages" && al[1] != null && val > al[1]), under = !!(al && unit !== "pages" && al[0] != null && t.trim() && val < al[0]);
      if (al) txt += " · limit: " + lim(al) + (r.it.al ? " (yours)" : "");
      if (over) txt += " · " + money(val - al[1]) + " too many";
      if (under) txt += " · " + money(al[0] - val) + " too few";
      out.textContent = txt; out.classList.toggle("over", over || under);
    }
    count();
    var tmr = null;
    function flush() { clearTimeout(tmr); tmr = null; if (flushAb === flush) flushAb = null; save({ ab: ta.value ? ta.value : undefined }); }
    ta.addEventListener("input", function () { count(); clearTimeout(tmr); flushAb = flush; tmr = setTimeout(flush, 700); });
    ta.addEventListener("blur", function () { if (flushAb === flush) flush(); });
    var lw = el("label", "tr-ab-l"), li2 = el("input"); li2.type = "number"; li2.min = "1"; li2.max = "20000"; li2.step = "1"; li2.inputMode = "numeric"; li2.placeholder = "e.g. 250";
    li2.value = num(it.al) ? String(Math.round(num(it.al))) : "";
    lw.appendChild(document.createTextNode(r.rq && r.rq.l && r.rq.l.abstract ? "Another word limit: " : "Word limit: "));
    lw.appendChild(li2);
    li2.addEventListener("change", function () { var n = Math.round(num(li2.value) || 0); save({ al: n >= 1 && n <= 20000 ? n : undefined }); draw(); });
    wrap.appendChild(lw);
    td.appendChild(wrap);
    if (clFocus) { clFocus = false; setTimeout(function () { ai.focus(); }, 0); }
    return tr;
  }
  function clBtn(r) {
    var g = trip(r), cl = g ? goItems(r) : clItems(r), done = cl.filter(function (x) { return x.done; }).length;
    var b = btn((openCl === r.id ? "Close the checklist" : g ? "Before you go" : "Checklist") + (cl.length ? " " + done + "/" + cl.length : ""), "tr-ed tr-clb", function () {
      openCl = openCl === r.id ? null : r.id; draw();
    });
    b.setAttribute("aria-expanded", String(openCl === r.id));
    return b;
  }
  /* the next call of an annual programme (annual.py's estimate) as an item of one's own, with the date marked ≈ */
  function trackNext(r) {
    var nx = r.nx, id = "u" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    var page = location.origin + location.pathname.replace(/[^/]*$/, "") + nx[4] + ext + "#s-" + nx[0];
    var kd = { annual: "conferences", "annual-funding": "funding", "annual-schools": "schools" }[nx[4]] || r.kind;
    setItem(id, { c: 1, t: String(nx[1] || r.title).slice(0, 200), k: kd, url: page, dl: nx[2], est: nx[3] === "month" ? 2 : 1, s: "planning",
                  n: "Next call expected from the dates of the past calls of this programme (Still Open's estimate). Set the real deadline when the call opens." });
    setItem(r.id, { nxt: id });
    msg = "Added the next call of this programme, with its expected date (≈).";
    draw();
  }
  function nextLine(r) {
    var nx = r.nx;
    if (!nx || !okIso(nx[2]) || nx[2] < today || !(r.st === "rejected" || r.st === "withdrawn" || r.missed)) return null;
    var p = el("span", "tr-nx", "Next call expected " + (nx[3] === "month" ? "in " + MON[+nx[2].slice(5, 7) - 1] + " " + nx[2].slice(0, 4) : "around " + fmt(nx[2], true)) + ". ");
    if (r.it.nxt && T.items[r.it.nxt]) p.appendChild(document.createTextNode("In your list."));
    else p.appendChild(btn("Track it", "tr-ed", function () { trackNext(r); }));
    return p;
  }

  function backupNote() {  /* changes not in a saved copy, and the last copy (or the first change) a week old or more */
    if (!Object.keys(T.items).length || !T.chg || (T.exp && T.exp >= T.chg)) return null;
    var base = (T.exp || T.since || T.chg).slice(0, 10);
    if (!okIso(base) || days(base, today) < 7) return null;
    var p = el("p", "tr-backup", T.exp ? "Your last saved copy is from " + fmt(base) + " and you have changed things since. "
      : "You have not saved a copy of your list yet. ");
    p.appendChild(document.createTextNode("Browsers can clear a site's data (Safari does after a week without a visit), so keep a copy: "));
    p.appendChild(btn("Download the CSV", "tr-ed", exportCsv));
    return p;
  }
  function exportCsv() {
    download("\ufeff" + csv(rows()), "still-open-applications-" + today + ".csv", "text/csv");
    T.exp = now(); saveT(); draw();
  }

  /* ---- the site's data (tracker-data.json). Dan 12.12 15:53: one failed request made every saved call read "A call
     no longer on Still Open" (a plain bookmark keeps only its id). Now: a second try past the browser's cache, then the
     copy of the saved calls' entries from the last good load (so-trk-dc), and "no longer on Still Open" only after a
     good load. The copy never feeds the "changed on Still Open" notes (dOk stays false), and nothing of the visitor's
     own data is written while the site's data is missing ---- */
  function savedIds() {
    var ids = loadB();
    Object.keys(T.items).forEach(function (id) { if (!T.items[id].c && ID.test(id) && ids.indexOf(id) < 0) ids.push(id); });
    return ids;
  }
  function keepData() {
    var o = { at: now(), d: {}, nx: {} };
    savedIds().slice(0, 500).forEach(function (id) { if (D[id]) o.d[id] = D[id]; if (NX[id]) o.nx[id] = NX[id]; });
    putJ(DC, o);
  }
  function fromCopy() {
    var c = getJ(DC, null);
    if (!c || !c.d || typeof c.d !== "object" || Array.isArray(c.d)) return false;
    D = c.d; NX = c.nx && typeof c.nx === "object" && !Array.isArray(c.nx) ? c.nx : {}; dFrom = typeof c.at === "string" ? c.at : "";
    return true;
  }
  function getData(fresh) {
    if (!window.fetch) return Promise.reject(0);
    return fetch(window.SO_TRK || "tracker-data.json", fresh ? { cache: "reload" } : {})
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (j) {
        if (!j || typeof j !== "object" || Array.isArray(j)) throw 0;
        NX = j["~nx"] && typeof j["~nx"] === "object" ? j["~nx"] : {}; delete j["~nx"];  /* past calls off the site: their next call */
        D = j; dOk = true; dFail = false; dFrom = "";
        keepData();
      });
  }
  function whenTxt(s) {  /* "12 Dec, 15:40" in the visitor's time */
    var t = new Date(s); if (!s || isNaN(t.getTime())) return "";
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return fmt(t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate())) + ", " + p(t.getHours()) + ":" + p(t.getMinutes());
  }
  function noData() {
    var p = el("p", "tr-msg tr-nodata"), w = whenTxt(dFrom);
    p.appendChild(el("b", "", "Could not reach Still Open just now. "));
    p.appendChild(document.createTextNode((dFrom ? "The titles and dates of the calls are from your last visit" + (w ? " (" + w + ")" : "") + ". "
      : "The titles and dates of the calls did not load. ") + "Your statuses, dates and notes are safe in this browser. "));
    var b = btn("Try again", "tr-ed", function () {
      b.disabled = true; b.textContent = "Trying…";
      getData(true).then(null, function () { msg = "Still no answer from Still Open. Check the connection and try again."; })
        .then(function () { draw(); });
    });
    p.appendChild(b);
    return p;
  }
  /* a redraw that does not pull a field from under the visitor's fingers: the second try may end while they type */
  var drawLater = false;
  function busy() {
    var a = document.activeElement;
    return editing != null || cellEd != null ||
      !!(a && box.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !a.classList.contains("tr-find-in"));
  }
  function drawSoon() {
    if (!main.classList.contains("tr-on")) return;  /* the Applications view draws when it is opened */
    if (!busy()) { draw(); return; }
    if (drawLater) return; drawLater = true;
    box.addEventListener("focusout", function f() {
      setTimeout(function () {
        if (busy()) return;
        box.removeEventListener("focusout", f); drawLater = false;
        if (main.classList.contains("tr-on")) draw();
      }, 0);
    });
  }

  function draw() {
    if (flushAb) flushAb();  /* an abstract being typed is saved before the table is drawn again */
    box.replaceChildren();
    if (!ready) { box.appendChild(el("p", "bm-empty", "Loading…")); return; }
    /* Dan 12.12 14:35: a short line on what this is */
    var intro = el("p", "tr-intro"); intro.appendChild(el("b", "", "Your application tracker. "));
    intro.appendChild(document.createTextNode("Every call you bookmark appears here. Mark where each application stands, tick off what the call " +
      "asks for and when the answer is due; the tracker reminds you of close deadlines, overlapping dates and late answers."));
    box.appendChild(intro);
    var allR = rows(), rs = allR.filter(function (r) { return !r.ar; }), arc = allR.filter(function (r) { return r.ar; }), w = warnings(rs);
    if (msg) {
      var mp = el("p", "tr-msg", msg + " ");
      if (msgAct) mp.appendChild(btn(msgAct[0], "tr-ed", msgAct[1]));
      box.appendChild(mp); msg = ""; msgAct = null;
    }
    if (dFail) box.appendChild(noData());
    var bn = backupNote(); if (bn) box.appendChild(bn);
    if (Object.keys(T.items).length) keep();
    var chs = changes(rs), chIds = {};
    if (chs.length) {
      var cb = el("div", "tr-chg"); cb.id = "changes";
      var chh = el("p", "tr-chg-h");
      chh.appendChild(el("b", "", chs.length === 1 ? "Changed on Still Open since you saved it" : chs.length + " calls changed on Still Open since you saved them"));
      if (chs.length > 1) chh.appendChild(btn("Mark all as seen", "tr-ed", function () { ackChange(chs.map(function (c) { return c.r.id; })); draw(); }));
      cb.appendChild(chh);
      var cul = el("ul");
      chs.forEach(function (c) {
        chIds[c.r.id] = 1;
        var li = el("li");
        if (c.r.url) { var ca = el("a", "", c.r.title); ca.href = c.r.url; li.appendChild(ca); } else li.appendChild(el("b", "", c.r.title));
        li.appendChild(document.createTextNode(": " + chText(c) + " "));
        li.appendChild(btn("Seen", "tr-ed", function () { ackChange([c.r.id]); draw(); }));
        cul.appendChild(li);
      });
      cb.appendChild(cul); box.appendChild(cb);
    }
    var ag = agenda(rs);
    if (ag.length) {
      var wk = el("div", "tr-week"), wl = el("ul");
      wk.appendChild(el("b", "", "This week"));
      ag.forEach(function (x) {
        var n = days(today, x[0]), li = el("li", n <= 3 && x[1] !== "Begins" && x[1] !== "Starts" && x[1].indexOf("Decision expected") !== 0 ? "soon" : "");
        li.appendChild(el("span", "tr-wd", n === 0 ? "Today" : n === 1 ? "Tomorrow" : WD[new Date(x[0] + "T12:00:00").getDay()] + " " + (+x[0].slice(8, 10))));
        li.appendChild(document.createTextNode(x[1] + ": " + x[2].title));
        wl.appendChild(li);
      });
      wk.appendChild(wl); box.appendChild(wk);
    }
    if (w.length) {
      var wb = el("div", "tr-warn"), ul = el("ul");
      wb.appendChild(el("b", "", "⚠ " + (w.length === 1 ? "1 thing" : w.length + " things") + " to look at"));
      w.forEach(function (x) { var li = el("li", "w-" + x[0]); if (x[1]) li.appendChild(el("b", "", x[1])); li.appendChild(document.createTextNode(x[2])); ul.appendChild(li); });
      wb.appendChild(ul); box.appendChild(wb);
    }
    var cnt = {}; rs.forEach(function (r) { cnt[r.st] = (cnt[r.st] || 0) + 1; });
    if (filter === "ar" ? !arc.length : filter && !cnt[filter]) filter = "";
    if (rs.length || arc.length) {
      var sum = el("div", "tr-sum");
      var all = btn("All " + rs.length, "chip" + (filter ? "" : " on"), function () { filter = ""; draw(); });
      sum.appendChild(all);
      ST.forEach(function (s) {
        if (!cnt[s[0]]) return;
        sum.appendChild(btn(s[1] + " " + cnt[s[0]], "chip c-" + s[0] + (filter === s[0] ? " on" : ""), function () { filter = filter === s[0] ? "" : s[0]; draw(); }));
      });
      if (arc.length) sum.appendChild(btn("Archive " + arc.length, "chip c-ar" + (filter === "ar" ? " on" : ""), function () { filter = filter === "ar" ? "" : "ar"; draw(); }));
      var next = rs.filter(function (r) { return waiting(r.st) && okIso(r.dec) && r.dec >= today; })
        .sort(function (a, b) { return a.dec < b.dec ? -1 : 1; })[0];
      if (next) { var nx = el("span", "tr-next", "Next decision: " + decFmt(next)); nx.title = next.title; sum.appendChild(nx); }
      box.appendChild(sum);
      /* a short line of numbers: how long the answers took, how many wait */
      var dec = allR.filter(function (r) { return r.st === "accepted" || r.st === "rejected"; });  /* the archive counts too */
      var waits = dec.filter(function (r) { return okIso(r.sd) && okIso(r.dd) && r.dd >= r.sd; }).map(function (r) { return days(r.sd, r.dd); });
      var nw = rs.filter(function (r) { return waiting(r.st); }).length, parts = [];
      /* no share of accepted applications (Dan 11.12 22:08: it can discourage) */
      if (waits.length) { var avg = Math.round(waits.reduce(function (a, b) { return a + b; }, 0) / waits.length); parts.push("answers took " + avg + (avg === 1 ? " day" : " days") + " on average"); }
      if (nw) parts.push(nw + " waiting for an answer");
      if (parts.length) { var pj = parts.join(" · "); box.appendChild(el("p", "tr-stats", pj.charAt(0).toUpperCase() + pj.slice(1))); }
      /* trip budget per year and currency, from the costs and support the visitor typed */
      var bud = {};
      rs.forEach(function (r) {
        if ((r.tc == null && r.ts == null) || r.st === "rejected" || r.st === "withdrawn") return;
        var y = (okIso(r.es) ? r.es : okIso(r.dl) ? r.dl : okIso(r.sd) ? r.sd : today).slice(0, 4), k = y + "|" + r.cu;
        var b = bud[k] || (bud[k] = { y: y, cu: r.cu ? " " + r.cu : "", go: 0, sup: 0, pend: 0 });
        if (r.st === "accepted") { b.go += r.tc || 0; b.sup += r.ts || 0; } else b.pend += r.tc || 0;
      });
      var bl = Object.keys(bud).sort().map(function (k) {
        var b = bud[k], t = b.y + ": ", net = b.go - b.sup, bits = [];
        if (b.go || b.sup) bits.push("accepted " + money(b.go) + b.cu + (b.sup ? ", support " + money(b.sup) + b.cu + (net > 0 ? ", you pay " + money(net) + b.cu : ", covered by support") : ""));
        if (b.pend) bits.push(money(b.pend) + b.cu + " more if the others are accepted");
        return t + bits.join("; ");
      });
      if (bl.length) box.appendChild(el("p", "tr-stats tr-bud", "Trip costs · " + bl.join(" · ")));
      var words = norm(query).split(/\s+/).filter(Boolean), base = filter === "ar" ? arc : rs;
      var shown = sortRows(base.filter(function (r) { return (!filter || filter === "ar" || r.st === filter) && hit(r, words); }));
      if (rs.length + arc.length > 1 || query) box.appendChild(toolsRow());
      var tb = el("table", "tr-tbl"), th = el("thead"), hr = el("tr");
      /* Dan 11.12 22:08: icons in the column names as on the cards; "To send" as its own column */
      [["Call", "so-i-type"], ["Status", "tr-i-st"], ["Deadline", "tr-i-dl"], ["To send", "tr-i-send"], ["Decision date", "tr-i-dec"],
       ["When and where", "so-i-date"], ["Fee and support", "so-i-fee"], ["Notes", "tr-i-note"]].forEach(function (h) {
        var c = el("th");
        if (h[0] === "Decision date") c.title = "When the answer is expected (or came), not the answer itself";
        if (h[1]) { var ic = el("i", "so-ci " + h[1]); ic.setAttribute("aria-hidden", "true"); c.appendChild(ic); }
        c.appendChild(document.createTextNode(h[0])); hr.appendChild(c);
      });
      th.appendChild(hr); tb.appendChild(th);
      var body = el("tbody");
      if (filter === "ar") box.appendChild(el("p", "tr-stats", "The archive: calls you moved out of the list and the bookmarks. Restore brings one back."));
      shown.forEach(function (r) {
        var tr = el("tr", "st-row-" + r.st + (r.missed ? " missed" : ""));
        var c1 = el("td", "c-call");
        /* Dan 12.12 14:10: the kind first, with its icon, above the title */
        var kd = el("span", "tr-kind"), kic = el("i", "so-ci tr-ki tk-" + (KNI[r.kind] ? r.kind : "other")); kic.setAttribute("aria-hidden", "true");
        kd.appendChild(kic); kd.appendChild(document.createTextNode(KN[r.kind] || (r.kind === "jobs" ? "Job" : "Other")));
        if (r.own) kd.appendChild(el("span", "tr-kind-x", r.est ? " · next call, expected" : " · added by you"));
        if (!r.nod || r.it.k) c1.appendChild(kd);  /* no data: no guessed "Other" */
        if (r.url) { var a = el("a", "", r.title); a.href = r.url; if (r.own) { a.target = "_blank"; a.rel = "noopener"; } c1.appendChild(a); }
        else c1.appendChild(el("span", "ttl", r.title));
        var kl = el("span", "tr-k");
        var eb = btn(editing === r.id ? "Close" : "Edit", "tr-ed tr-edb", function () { editing = editing === r.id ? null : r.id; draw(); });
        eb.setAttribute("aria-label", (editing === r.id ? "Close the details of " : "Edit the dates and details of ") + r.title);
        eb.setAttribute("aria-expanded", String(editing === r.id));
        if (!r.nod) kl.appendChild(eb);  /* without the call's data the form would show its dates as empty and saving would drop them */
        if (r.ar) {
          var rb = btn("Restore", "tr-ed tr-edb", function () { restore(r.id); }); rb.setAttribute("aria-label", "Bring back to the list: " + r.title); kl.appendChild(rb);
          var db = btn("Delete", "tr-ed tr-edb tr-del", function () {
            if (!db.dataset.sure) { db.dataset.sure = "1"; db.textContent = "Delete for good?"; setTimeout(function () { if (db.isConnected) { delete db.dataset.sure; db.textContent = "Delete"; } }, 4000); return; }
            delForGood(r);
          });
          db.setAttribute("aria-label", "Delete for good: " + r.title); kl.appendChild(db);
        } else {
          var ab = btn("Archive", "tr-ed tr-edb", function () { archive(r); }); ab.setAttribute("aria-label", "Move to the archive: " + r.title); kl.appendChild(ab);
        }
        c1.appendChild(kl);
        if (r.acc && (r.acc[0] != null || r.acc[1] != null)) {  /* only where the journal publishes its figures */
          var ap = [];
          if (r.acc[0] != null) ap.push(r.acc[0] + "% of submissions accepted");
          if (r.acc[1] != null) ap.push("first decision after review in about " + r.acc[1] + " days");
          var as = small(ap.join(", ") + (r.acc[2] ? " (" + r.acc[2] + ")" : ""), "The journal's own figures" + (r.acc[2] ? " for " + r.acc[2] : "") + ", desk rejections included");
          as.classList.add("tr-acc"); c1.appendChild(as);
        }
        var nl = nextLine(r); if (nl) c1.appendChild(nl);
        tr.appendChild(c1);
        var c2 = el("td", "c-st"); c2.dataset.l = "Status"; c2.appendChild(statusSel(r));
        if (r.st !== "planning" && r.sd) c2.appendChild(small("sent " + fmt(r.sd)));
        if (r.sid) c2.appendChild(small("No. " + r.sid));
        if (r.pu) { var pa = el("a", "tr-portal", "Portal ↗"); pa.href = r.pu; pa.target = "_blank"; pa.rel = "noopener"; c2.appendChild(pa); }
        tr.appendChild(c2);
        var c3 = el("td", "c-dl"); c3.dataset.l = "Deadline";
        if (r.st === "revise" && okIso(r.rd)) {
          var nr = days(today, r.rd);
          c3.appendChild(document.createTextNode(fmt(r.rd)));
          c3.appendChild(small("revision due" + (nr < 0 ? ", passed" : nr === 0 ? " today" : " in " + nr + (nr === 1 ? " day" : " days"))));
          if (nr >= 0 && nr <= 7) c3.classList.add("soon");
        } else if (okIso(r.dl)) {
          var dlw = c3;
          if (r.st === "planning" && !r.est && r.dl >= today) {  /* the deadline ring of the cards (Dan 11.12 22:08: "our symbol") */
            var nd = days(today, r.dl), rg = el("span", "tr-ring u-" + (nd <= 3 ? "soon" : nd <= 14 ? "near" : "open"));
            rg.appendChild(ringEl(nd)); var rwr = el("div", "tr-dlw"); rwr.appendChild(rg); c3.appendChild(rwr);
            dlw = el("span", "tr-dlt"); rwr.appendChild(dlw);
          }
          dlw.appendChild(document.createTextNode(r.est ? "≈ " + (r.est === 2 ? MON[+r.dl.slice(5, 7) - 1] + " " + r.dl.slice(0, 4) : fmt(r.dl)) : fmt(r.dl)));
          if (r.st === "planning") {
            var n = days(today, r.dl);
            if (r.est) dlw.appendChild(small(n < 0 ? "expected, not seen yet" : "expected", "Estimated from the past calls of this programme"));
            else {
              dlw.appendChild(small(n < 0 ? "passed" : n === 0 ? "today" : "in " + n + (n === 1 ? " day" : " days")));
              if (n >= 0 && n <= 3) c3.classList.add("soon");
            }
          }
        } else c3.textContent = "—";
        if (chIds[r.id]) {
          var cmk = el("a", "tr-chg-m"), ex = el("i", "tr-ex", "!"); ex.setAttribute("aria-hidden", "true");
          cmk.appendChild(ex); cmk.appendChild(document.createTextNode("changed")); cmk.href = "#changes";
          cmk.title = "Its dates changed on Still Open since you saved it"; (c3.querySelector(".tr-dlt") || c3).appendChild(cmk);
        }
        tr.appendChild(c3);
        /* what to send: the call's list with ticks, then the checklist (was "Asks for:" under the title) */
        var cs = el("td", "c-send"); cs.dataset.l = "To send";
        if (r.st === "planning" && !r.missed) {
          var its = clItems(r);
          if (its.length) {
            var ul = el("ul", "tr-send");
            its.forEach(function (x) {
              var li = el("li", x.done ? "done" : ""), tk = el("span", "tr-tick", x.done ? "✓" : "");
              tk.setAttribute("aria-label", x.done ? "ready" : "not ready"); li.appendChild(tk);
              li.appendChild(el("span", "tr-it", x.k === "refs" && x.n ? x.n + " reference " + (x.n === 1 ? "letter" : "letters") : x.k === "cv" ? "CV" : x.t));
              if (x.lim) li.appendChild(el("span", "tr-lim", lim(x.lim)));
              ul.appendChild(li);
            });
            cs.appendChild(ul);
          } else if (r.d) cs.appendChild(small("the call names nothing"));
          var nst = touched(r.it) ? nextStep(r) : null;
          if (nst) {  /* the next step of the plan back from the deadline (in the checklist) */
            var nsp = el("span", "tr-step"); nsp.appendChild(el("b", "", "Next: "));
            nsp.appendChild(document.createTextNode(nst.t.toLowerCase() + (nst.date === today ? " today" : " by " + fmt(nst.date))));
            if (nst.date <= addDays(today, 2)) nsp.classList.add("soon");
            cs.appendChild(nsp);
          }
        }
        if (trip(r)) cs.dataset.l = "Before you go";
        if (r.st !== "rejected" && r.st !== "withdrawn" || openCl === r.id) cs.appendChild(clBtn(r));
        if (!cs.childNodes.length) { cs.textContent = "—"; cs.classList.add("empty"); }
        tr.appendChild(cs);
        var c4 = el("td", "c-dec"); c4.dataset.l = "Decision date";
        if (r.st === "accepted" || r.st === "rejected") {
          c4.appendChild(document.createTextNode(okIso(r.dd) ? fmt(r.dd) : "—"));
          c4.appendChild(small(okIso(r.dd) ? "the answer came" : "date not set"));
        } else if (r.st === "withdrawn") c4.textContent = "—";
        else c4.appendChild(decInput(r));
        if (waiting(r.st) && okIso(r.dec) && r.dec < today) c4.classList.add("late");
        tr.appendChild(c4);
        /* dates and place in one column, as the cards' date line ("20–21 May 2027 · flag Regensburg, Germany") */
        var c5 = el("td", "c-ev"); c5.dataset.l = r.kind === "funding" ? "Runs" : "When and where";
        var lkE = lacks(r, "ev"), editE = cellEd === r.id + "|ev";
        if (editE) c5.appendChild(cellForm(r, "ev"));
        else if (okIso(r.es)) {
          var evd = el("span", "tr-evd" + (r.clash ? " clash" : ""), range(r.es, r.ee) + (r.clash ? " ⚠" : ""));
          if (r.clash) evd.title = "Overlaps with another call in this list";
          c5.appendChild(evd);
        }
        var place = r.loc && r.cty && r.loc.toLowerCase().indexOf(r.cty.toLowerCase()) < 0 ? r.loc + ", " + r.cty : r.loc || r.cty;
        if (place && !editE) {
          var pl = el("span", "tr-pl");
          if (r.d && r.d.fl && /^[a-z]{2}(-[a-z]+)?$/.test(r.d.fl) && r.cty === r.d.cty) {  /* the card's flag */
            var fg = el("img", "cflag"); fg.src = "flags/" + r.d.fl + ".png"; fg.alt = ""; fg.width = 16; fg.height = 12; pl.appendChild(fg);
          }
          pl.appendChild(document.createTextNode(place)); c5.appendChild(pl);
        }
        if (r.vs && !editE) { var vsp = small("Visa: " + VSN[r.vs].toLowerCase()); vsp.classList.add("v-" + r.vs); c5.appendChild(vsp); }
        if (!editE && r.st !== "withdrawn" && r.st !== "rejected" && !r.ar && !r.nod) {  /* fill in what the call does not say */
          var needD = lkE.dates && !okIso(r.es), needP = lkE.place && !place;
          if (needD || needP) c5.appendChild(cellBtn(r, "ev", needD && needP ? "+ Add" : needD ? "+ Dates" : "+ Place"));
          else if ((lkE.dates && okIso(r.es)) || (lkE.place && place)) c5.appendChild(cellBtn(r, "ev", "Change")).classList.add("tr-chg-b");
        }
        if (!c5.childNodes.length) { c5.textContent = "—"; c5.classList.add("empty"); }
        tr.appendChild(c5);
        var cm = el("td", "c-mo"); cm.dataset.l = "Fee and support";
        var lkM = lacks(r, "mo"), editM = cellEd === r.id + "|mo";
        if (editM) cm.appendChild(cellForm(r, "mo"));
        else if (r.fee) cm.appendChild(document.createTextNode(/^free/i.test(r.fee) ? "Free to attend" : /^fee\b/i.test(r.fee) ? r.fee : "Fee " + r.fee));
        if (r.aid && !editM) { var ai = el("span", "tr-aid", r.aid); cm.appendChild(ai); }
        if ((r.tc != null || r.ts != null) && !editM) {
          var cu0 = r.cu ? " " + r.cu : "";
          cm.appendChild(small([r.tc != null ? "trip " + money(r.tc) + cu0 : "", r.ts != null ? "support received " + money(r.ts) + cu0 : ""].filter(Boolean).join(", ")));
        }
        if (!editM && r.st !== "withdrawn" && r.st !== "rejected" && !r.ar && !r.nod) {
          var needF = lkM.fee && !r.fee, needA = lkM.aid && !r.aid;
          if (needF || needA) cm.appendChild(cellBtn(r, "mo", needF && needA ? "+ Add" : needF ? "+ Fee" : "+ Support"));
          else if ((lkM.fee && r.fee) || (lkM.aid && r.aid)) cm.appendChild(cellBtn(r, "mo", "Change")).classList.add("tr-chg-b");
        }
        if (!cm.childNodes.length) { cm.textContent = "—"; cm.classList.add("empty"); }
        tr.appendChild(cm);
        var c6 = el("td", "c-n"); c6.dataset.l = "Notes"; c6.appendChild(noteInput(r));
        tr.appendChild(c6);
        body.appendChild(tr);
        if (openCl === r.id) body.appendChild(clRow(r, COLS_N));
        if (editing === r.id) body.appendChild(editRow(r, COLS_N));
      });
      if (editing && /^u/.test(editing) && !T.items[editing]) {  /* a new call of your own */
        body.insertBefore(editRow({ id: editing, it: {}, d: null, own: true, title: "", kind: "conferences", loc: "", dl: "", es: "", ee: "",
                                    dec: "", st: "planning", sd: "", dd: "", n: "", cty: "", fee: "", aid: "", sid: "", vs: "", tc: null, ts: null, cu: "", est: 0 }, COLS_N), body.firstChild);
      }
      tb.appendChild(body);
      var tw = el("div", "tr-tw"); tw.appendChild(tb);  /* a narrow window scrolls the table, not the page */
      if (body.childNodes.length) box.appendChild(tw);
      else if (words.length) {
        var nm = el("p", "bm-empty", "Nothing in " + (filter === "ar" ? "the archive" : "your list") + " matches “" + query.trim() + "”. ");
        nm.appendChild(btn("Clear the search", "tr-ed", function () { query = ""; draw(); })); box.appendChild(nm);
      }
      else box.appendChild(el("p", "bm-empty", "Nothing in the list now. Bookmark calls on the lists, or open the archive to bring one back."));
      tb.querySelectorAll("select.st").forEach(fitSt);
      tb.querySelectorAll("textarea.tr-note-in").forEach(grow);
      if (document.fonts && document.fonts.ready && !fitSt.f) { fitSt.f = 1; document.fonts.ready.then(function () { document.querySelectorAll(".tr-tbl select.st").forEach(fitSt); }); }
    } else {
      box.appendChild(el("p", "bm-empty", "Nothing to track yet. Bookmark calls on the lists and they appear here, or add a call that is not on Still Open."));
      if (editing && /^u/.test(editing)) {
        var t0 = el("table", "tr-tbl tr-only-form"), b0 = el("tbody");
        b0.appendChild(editRow({ id: editing, it: {}, d: null, own: true, title: "", kind: "conferences", loc: "", dl: "", es: "", ee: "",
                                 dec: "", st: "planning", sd: "", dd: "", n: "", cty: "", fee: "", aid: "", sid: "", vs: "", tc: null, ts: null, cu: "", est: 0 }, COLS_N));
        t0.appendChild(b0); box.appendChild(t0);
      }
    }
    var acts = el("div", "tr-acts");
    acts.appendChild(btn("＋ Add a call that is not on Still Open", "pill", function () {
      editing = "u" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); draw();
    }));
    if (rs.length) {
      acts.appendChild(btn("📅 Add to my calendar (.ics)", "pill", function () { download(ics(rows().filter(function (r) { return !r.ar; })), "still-open-applications.ics", "text/calendar"); }));
      acts.appendChild(btn("⬇ Download for Excel (.xlsx)", "pill", exportXlsx));
      acts.appendChild(btn("⬇ Download as CSV", "pill", exportCsv));
      var gs = btn("Copy for Google Sheets", "pill", copySheets); gs.title = "Copies the list as a table: paste it into a new Google Sheet (or any spreadsheet)"; acts.appendChild(gs);
    }
    var imp = btn("⬆ Import a sheet (Excel or CSV)", "pill", function () { file.click(); });
    imp.title = "A CSV this page made, or your own sheet (.xlsx or CSV) with columns like Title, Status, Deadline, Decision, Start, End, Country, Notes";
    acts.appendChild(imp);
    box.appendChild(acts);
    /* Dan 12.12 14:10 ("looks strange"): this line under the buttons it is about, not above the list */
    box.appendChild(el("p", "tr-priv", "Statuses, dates and notes stay in this browser only. To move them to another device, " +
      "download the CSV and import it there."));
    if (!scrolled && dOk && location.hash === "#changes") {
      scrolled = true;
      var cg = document.getElementById("changes");
      if (cg) setTimeout(function () { cg.scrollIntoView({ block: "start" }); }, 0);
    }
  }

  /* ---- files ---- */
  function download(text, name, type) {
    var b = text instanceof Blob ? text : new Blob([text], { type: type + ";charset=utf-8" }), u = URL.createObjectURL(b), a = el("a");
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
  }
  var COLS = ["id", "title", "kind", "status", "submitted_on", "deadline", "decision_expected", "decided_on", "revision_due", "event_start",
              "event_end", "location", "country", "fee", "support", "notes", "link", "submission_id", "portal", "visa", "trip_costs",
              "support_received", "currency", "checklist", "extra"];
  function q(v) { v = String(v == null ? "" : v); return /[",\r\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function absUrl(r) { return r.own ? r.url : r.url ? location.origin + location.pathname.replace(/[^/]*$/, "") + r.url : ""; }
  function csv(rs) {
    var out = [COLS.join(",")];
    rs.forEach(function (r) {
      var x = {}, it = r.it;  /* the checklist, the abstract and the rest, so that an import gives them back */
      ["ck", "cx", "rf", "hx", "ab", "al", "est", "nxt", "ar"].forEach(function (k) { if (it[k] != null && it[k] !== "") x[k] = it[k]; });
      var cl = clItems(r).concat(goItems(r)).map(function (c) { return (c.done ? "[x] " : "[ ] ") + (c.k === "refs" && c.n ? c.n + " reference letters" : c.t); }).join("; ");
      out.push([r.id, r.title, KN[r.kind] || r.kind, STN[r.st], r.sd, r.dl, r.dec, r.dd, r.rd, r.es, r.es ? r.ee : "", r.loc, r.cty, r.fee, r.aid, r.n, absUrl(r),
                r.sid, r.pu, r.vs ? VSN[r.vs] : "", r.tc == null ? "" : r.tc, r.ts == null ? "" : r.ts, r.cu, cl, Object.keys(x).length ? JSON.stringify(x) : ""].map(q).join(","));
    });
    return out.join("\r\n") + "\r\n";
  }
  /* ---- Dan 12.12 14:35: a real Excel file (.xlsx: bold header row that stays on top, filters, dates as dates, links)
     and a copy for Google Sheets (a table on the clipboard: paste it into a new sheet). The .xlsx can be imported here
     again: its headers are the ones the import knows, and two hidden columns keep the id and the rest ---- */
  var CRC = null;
  function crc32(u) {
    if (!CRC) { CRC = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    var x = 0xFFFFFFFF; for (var i = 0; i < u.length; i++) x = CRC[(x ^ u[i]) & 255] ^ (x >>> 8);
    return (x ^ 0xFFFFFFFF) >>> 0;
  }
  function zipBlob(files, type) {  /* [[name, text]] -> a zip with the files stored as they are */
    var enc = new TextEncoder(), parts = [], cd = [], off = 0, t = new Date();
    var tm = ((t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1)) & 0xFFFF;
    var dm = (((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate()) & 0xFFFF;
    files.forEach(function (f) {
      var nm = enc.encode(f[0]), data = enc.encode(f[1]), crc = crc32(data), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, tm, true); h.setUint16(12, dm, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, tm, true); c.setUint16(14, dm, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      parts.push(new Uint8Array(h.buffer), nm, data); cd.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + data.length;
    });
    var cdLen = cd.reduce(function (a, x) { return a + x.length; }, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdLen, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(cd, [new Uint8Array(e.buffer)]), { type: type });
  }
  function xe(v) { return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function clText(r) { return clItems(r).concat(goItems(r)).map(function (c) { return (c.done ? "[x] " : "[ ] ") + (c.k === "refs" && c.n ? c.n + " reference letters" : c.t); }).join("; "); }
  function extraOf(r) { var x = {}, it = r.it; ["ck", "cx", "rf", "hx", "ab", "al", "est", "nxt", "ar"].forEach(function (k) { if (it[k] != null && it[k] !== "") x[k] = it[k]; }); return Object.keys(x).length ? JSON.stringify(x) : ""; }
  /* [header, width, value, type]: s text, w wrapped text, d date, n number, l link; h = hidden */
  var XC = [["Title", 48, function (r) { return r.title; }, "w"], ["Kind", 12, function (r) { return KN[r.kind] || (r.kind === "jobs" ? "Job" : "Other"); }],
    ["Status", 17, function (r) { return STN[r.st]; }], ["Deadline", 13, "dl", "d"], ["Decision expected", 13, "dec", "d"], ["Submitted on", 13, "sd", "d"],
    ["Decided on", 13, "dd", "d"], ["Revision due", 13, "rd", "d"], ["Event start", 13, "es", "d"], ["Event end", 13, function (r) { return r.es ? r.ee : ""; }, "d"],
    ["Place", 22, "loc"], ["Country", 16, "cty"], ["Fee", 18, "fee", "w"], ["Support", 22, "aid", "w"], ["Notes", 40, "n", "w"], ["Checklist", 40, clText, "w"],
    ["Link", 34, function (r) { return absUrl(r); }, "l"], ["Submission no.", 14, "sid"], ["Portal", 28, "pu", "l"], ["Visa", 11, function (r) { return r.vs ? VSN[r.vs] : ""; }],
    ["Trip costs", 11, "tc", "n"], ["Support received", 11, "ts", "n"], ["Currency", 9, "cu"], ["In the archive", 10, function (r) { return r.ar ? "yes" : ""; }],
    ["id", 14, "id", "h"], ["extra", 14, extraOf, "h"]];
  function xval(c, r) { var v = typeof c[2] === "function" ? c[2](r) : r[c[2]]; return v == null ? "" : v; }
  function colName(i) { var s = ""; i++; while (i) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function xlsx(rs) {
    var rowsX = [], last = colName(XC.length - 1), n = rs.length + 1;
    rowsX.push('<row r="1">' + XC.map(function (c, i) { return '<c r="' + colName(i) + '1" t="inlineStr" s="1"><is><t>' + xe(c[0]) + "</t></is></c>"; }).join("") + "</row>");
    rs.forEach(function (r, k) {
      var y = k + 2, cells = "";
      XC.forEach(function (c, i) {
        var v = xval(c, r), ref = colName(i) + y, t = c[3] || "s";
        if (v === "" || v == null) return;
        if (t === "d" && okIso(v)) { var a = v.split("-"); cells += '<c r="' + ref + '" s="2"><v>' + Math.round((Date.UTC(+a[0], +a[1] - 1, +a[2]) - Date.UTC(1899, 11, 30)) / 864e5) + "</v></c>"; return; }
        if (t === "n" && typeof v === "number" && isFinite(v)) { cells += '<c r="' + ref + '"><v>' + v + "</v></c>"; return; }
        v = String(v).slice(0, 32000);
        if (t === "l" && /^https?:\/\/\S+$/.test(v) && v.length <= 250) { cells += '<c r="' + ref + '" t="str" s="4"><f>' + xe('HYPERLINK("' + v.replace(/"/g, '""') + '")') + "</f><v>" + xe(v) + "</v></c>"; return; }
        cells += '<c r="' + ref + '" t="inlineStr" s="' + (t === "w" ? 3 : 0) + '"><is><t xml:space="preserve">' + xe(v) + "</t></is></c>";
      });
      rowsX.push('<row r="' + y + '">' + cells + "</row>");
    });
    var NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet ' + NS + ">" +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="15"/><cols>' + XC.map(function (c, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + c[1] + '" customWidth="1"' + (c[3] === "h" ? ' hidden="1"' : "") + "/>"; }).join("") + "</cols>" +
      "<sheetData>" + rowsX.join("") + "</sheetData>" + '<autoFilter ref="A1:' + last + n + '"/></worksheet>';
    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="d mmm yyyy"/></numFmts>' +
      '<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
      '<font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/><family val="2"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE7EEF8"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
      '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook ' + NS + '><sheets><sheet name="Applications" sheetId="1" r:id="rId1"/></sheets>' +
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Applications!$A$1:$' + last + "$" + n + "</definedName></definedNames></workbook>";
    var RT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    return zipBlob([
      ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="' + RT + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ["xl/workbook.xml", wb],
      ["xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="' + RT + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + RT + '/styles" Target="styles.xml"/></Relationships>'],
      ["xl/styles.xml", styles],
      ["xl/worksheets/sheet1.xml", sheet]
    ], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  }
  function forExport() { var a = rows(); return a.filter(function (r) { return !r.ar; }).concat(a.filter(function (r) { return r.ar; })); }
  function exportXlsx() {
    download(xlsx(forExport()), "still-open-applications-" + today + ".xlsx");
    T.exp = now(); saveT(); draw();
  }
  function copySheets() {
    var vis = XC.filter(function (c) { return c[3] !== "h"; }), list = forExport();
    var tsv = [vis.map(function (c) { return c[0]; })].concat(list.map(function (r) {
      return vis.map(function (c) { var v = xval(c, r); return String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ").trim(); });
    })).map(function (l) { return l.join("\t"); }).join("\n");
    function done() {
      toast("tr-bye", "Copied " + list.length + (list.length === 1 ? " row. " : " rows. "), "Open a new Google Sheet and paste (⌘V or Ctrl+V) into cell A1.",
            [["Open Google Sheets", function () { window.open("https://sheets.new", "_blank", "noopener"); }, "pill tr-arc"]]);
    }
    function fallback() {
      var ta = el("textarea"); ta.value = tsv; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand("copy"); } catch (e) {} ta.remove();
      if (ok) done(); else toast("tr-bye", "", "This browser did not allow copying. Download for Excel instead: Google Sheets opens .xlsx files (File › Import).");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(tsv).then(done, fallback); else fallback();
  }
  function icsEsc(s) { return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
  function fold(line) {  /* lines of at most 75 bytes (RFC 5545), never inside a character */
    var o = "", n = 0, max = 74;
    for (var i = 0; i < line.length; i++) {
      var c = line.charCodeAt(i), w = c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? 4 : 3, ch = line[i];
      if (w === 4) ch += line[++i];
      if (n + w > max) { o += "\r\n "; n = 1; max = 74; }
      o += ch; n += w;
    }
    return o;
  }
  function ics(rs) {
    var stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z"), L = ["BEGIN:VCALENDAR", "VERSION:2.0",
      "PRODID:-//Still Open//Application tracker//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:My applications (Still Open)"];
    function ev(uid, start, end, summary, r, alarm, alarmText) {
      L.push("BEGIN:VEVENT", "UID:" + uid + "@stillopen.org", "DTSTAMP:" + stamp, "DTSTART;VALUE=DATE:" + start.replace(/-/g, ""),
             "DTEND;VALUE=DATE:" + addDays(end, 1).replace(/-/g, ""), fold("SUMMARY:" + icsEsc(summary)));
      var u = absUrl(r); if (u) L.push(fold("URL:" + u));
      var desc = [STN[r.st], r.n].filter(Boolean).join(". "); if (desc) L.push(fold("DESCRIPTION:" + icsEsc(desc)));
      if (alarm) L.push("BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:" + alarm, fold("DESCRIPTION:" + icsEsc(alarmText)), "END:VALARM");
      L.push("END:VEVENT");
    }
    rs.forEach(function (r) {
      if (r.st === "rejected" || r.st === "withdrawn") return;
      if (r.st === "planning" && okIso(r.dl) && r.dl >= today) {
        if (r.est) ev(r.id + "-dl", r.dl, r.dl, "Expected call (estimate): " + r.title, r, "-P30D", "Check whether the call is open: " + r.title);
        else ev(r.id + "-dl", r.dl, r.dl, "Deadline: " + r.title, r, "-P3D", "Deadline in 3 days: " + r.title);
        var refs = r.est ? null : clItems(r).filter(function (x) { return x.k === "refs"; })[0];
        if (refs && !r.it.rf) { var rd0 = addDays(r.dl, -28); if (rd0 < today) rd0 = today; ev(r.id + "-refs", rd0, rd0, "Ask for reference letters: " + r.title, r, "PT9H", "Ask for reference letters: " + r.title); }
      }
      if (r.vs === "needed" && okIso(r.es) && r.es > today && r.kind !== "journals" && !r.missed) {
        var vd = addDays(r.es, -90); if (vd < today) vd = today;
        ev(r.id + "-visa", vd, vd, "Apply for a visa: " + r.title, r, "PT9H", "Apply for a visa: " + r.title);
      }
      if (r.st === "revise" && okIso(r.rd) && r.rd >= today) ev(r.id + "-rd", r.rd, r.rd, "Revision due: " + r.title, r, "-P3D", "Revision due in 3 days: " + r.title);
      if (waiting(r.st) && okIso(r.dec) && r.dec >= today) ev(r.id + "-dec", r.dec, r.dec, "Decision expected" + (r.decP ? " (" + decFmt(r, true) + ")" : "") + ": " + r.title, r, "PT9H", (r.decP ? "Decision expected by today: " : "Decision expected today: ") + r.title);
      if (okIso(r.es) && r.ee >= today && r.kind !== "journals") ev(r.id + "-ev", r.es, r.ee, r.title, r);
    });
    L.push("END:VCALENDAR");
    return L.join("\r\n") + "\r\n";
  }

  /* import: this page's CSV, or a sheet of one's own saved as CSV (comma, semicolon or tab) */
  function parseCsv(text) {
    text = text.replace(/^\ufeff/, "");
    var first = text.split(/\r?\n/)[0] || "", dl = ",";
    [";", "\t"].forEach(function (c) { if (first.split(c).length > first.split(dl).length) dl = c; });
    var out = [], row = [], cell = "", i = 0, inq = false;
    for (; i < text.length; i++) {
      var ch = text[i];
      if (inq) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inq = false; }
        else cell += ch;
      } else if (ch === '"' && cell === "") inq = true;
      else if (ch === dl) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); out.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); out.push(row); }
    return out.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
  }
  var HEAD = {
    id: ["id"], t: ["title", "name", "call", "conference", "event", "opportunity", "programme", "program", "название", "конференция", "мероприятие"],
    k: ["kind", "type", "тип", "вид"], s: ["status", "stage", "статус"],
    sd: ["submittedon", "submitted", "submissiondate", "applied", "appliedon", "датаподачи", "подано", "подал"],
    dl: ["deadline", "submissiondeadline", "duedate", "due", "дедлайн", "срокподачи"],
    d: ["decisionexpected", "decision", "notification", "notificationdate", "decisiondate", "results", "решение", "уведомление", "результаты"],
    dd: ["decidedon", "decided", "answeredon", "ответполучен"],
    rd: ["revisiondue", "resubmitby", "resubmissiondeadline", "revisiondeadline", "срокдоработки"],
    es: ["eventstart", "start", "startdate", "from", "begins", "dates", "eventdates", "начало", "даты", "датапроведения"],
    ee: ["eventend", "end", "enddate", "to", "ends", "конец", "окончание"],
    loc: ["location", "place", "city", "venue", "место", "город"],
    cty: ["country", "страна"], fee: ["fee", "fees", "cost", "registrationfee", "price", "взнос", "оргвзнос", "стоимость"],
    aid: ["support", "financialsupport", "funding", "travelgrant", "travelgrants", "grant", "grants", "bursary", "поддержка", "финподдержка", "финансоваяподдержка", "грант"],
    n: ["notes", "note", "comments", "comment", "remarks", "заметки", "комментарий", "комментарии", "примечания"],
    url: ["link", "url", "website", "site", "ссылка", "сайт"],
    sid: ["submissionid", "submissionno", "submissionnumber", "applicationid", "applicationno", "applicationnumber", "paperid", "номерзаявки"],
    pu: ["portal", "submissionportal", "submissionlink", "портал"],
    vs: ["visa", "виза"], tc: ["tripcosts", "tripcost", "travelcosts", "travelcost", "расходы", "расходынапоездку"],
    ts: ["supportreceived", "reimbursed", "reimbursement", "возмещение"], cu: ["currency", "валюта"], ex: ["extra"]
  };
  function headMap(h) {
    var m = {};
    h.forEach(function (x, i) {
      var k = String(x).toLowerCase().replace(/[^a-zа-яё]/g, "");
      Object.keys(HEAD).forEach(function (f) { if (m[f] == null && HEAD[f].indexOf(k) >= 0) m[f] = i; });
    });
    return m;
  }
  var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function mk(y, m, d) {
    y = +y; m = +m; d = +d; if (y < 100) y += 2000;
    var t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? isoOf(t) : "";
  }
  function pDate(s) {  /* the first date in a cell: 2027-03-08, 08.03.2027, 8/3/2027 (see dateOrder), 8 March 2027, March 8, 2027, an Excel day number */
    s = String(s || "").trim(); if (!s) return "";
    var m;
    if ((m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) return mk(m[1], m[2], m[3]);
    if ((m = s.match(/(\d{1,2})([./-])(\d{1,2})\2(\d{2,4})/))) {  /* 08.03.2027 is always 8 March; 08/03/2027 as dateOrder says */
      var a = +m[1], b = +m[3], mdy = m[2] !== "." && dateOrder === "mdy";
      if (a > 12 && b <= 12) mdy = false; else if (b > 12 && a <= 12) mdy = true;
      return mdy ? mk(m[4], a, b) : mk(m[4], b, a);
    }
    if ((m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/))) return MONTHS[m[2].toLowerCase()] ? mk(m[3], MONTHS[m[2].toLowerCase()], m[1]) : "";
    if ((m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) return MONTHS[m[1].toLowerCase()] ? mk(m[3], MONTHS[m[1].toLowerCase()], m[2]) : "";
    if ((m = s.match(/^(\d{5})(?:[.,]\d+)?$/)) && +m[1] > 30000 && +m[1] < 80000) { var t = new Date(Date.UTC(1899, 11, 30) + +m[1] * 864e5); return t.toISOString().slice(0, 10); }
    return "";
  }
  function pStatus(s) {
    s = String(s || "").toLowerCase();
    if (/reject|declin|not accept|unsuccess|отказ|отклон|не принят|не прош/.test(s)) return "rejected";
    if (/withdr|cancel|отозв|отмен/.test(s)) return "withdrawn";
    if (/revis|r ?& ?r\b|resubmi|доработ|правк/.test(s)) return "revise";
    if (/accept|approved|success|принят|одобр|прош/.test(s)) return "accepted";
    if (/review|рецензи/.test(s)) return "review";
    if (/submit|applied|sent|wait|pending|подал|подан|отправ|жду|ожида/.test(s)) return "submitted";
    return s ? "planning" : "";
  }
  function pKind(s) {
    s = String(s || "").toLowerCase();
    return /journal|special issue|book|журнал/.test(s) ? "journals" : /fund|grant|fellow|award|грант|стипенд/.test(s) ? "funding"
      : /school|школ/.test(s) ? "schools" : /conf|workshop|symposi|congress|конф|семинар/.test(s) ? "conferences" : "other";
  }
  function pVisa(s) {
    s = String(s || "").toLowerCase().trim();
    if (!s || /not\s*need|not\s*required|^no$|^n$|не\s*нуж|^нет$|^[-—–]$/.test(s)) return "";
    if (/got|granted|issued|received|получ|выдан|есть/.test(s)) return "got";
    if (/appl|pending|submit|подан|подал|жду/.test(s)) return "applied";
    return /need|requir|yes|^y$|нуж|^да$/.test(s) ? "needed" : "";
  }
  function pExtra(t, ch) {  /* the "extra" column of this page's CSV */
    var o; try { o = JSON.parse(t); } catch (e) { return; }
    if (!o || typeof o !== "object" || Array.isArray(o)) return;
    if (o.ck && typeof o.ck === "object") {
      var ck = {}; Object.keys(o.ck).slice(0, 60).forEach(function (k) { if (o.ck[k]) ck[String(k).slice(0, 24)] = 1; });
      if (Object.keys(ck).length) ch.ck = ck;
    }
    if (Array.isArray(o.cx)) {
      var cx = o.cx.filter(function (c) { return Array.isArray(c) && typeof c[0] === "string" && typeof c[1] === "string" && c[1].trim(); })
        .slice(0, 30).map(function (c) { return [c[0].slice(0, 24), c[1].slice(0, 120)]; });
      if (cx.length) ch.cx = cx;
    }
    if (o.rf === "asked" || o.rf === "got") ch.rf = o.rf;
    if (Array.isArray(o.hx)) { var hx = o.hx.filter(function (k) { return ML[k] || GOK[k]; }); if (hx.length) ch.hx = hx; }
    if (typeof o.ab === "string" && o.ab) ch.ab = o.ab.slice(0, 20000);
    var al = num(o.al); if (al && al <= 20000) ch.al = Math.round(al);
    if (o.est === 1 || o.est === 2) ch.est = o.est;
    if (typeof o.nxt === "string" && UID.test(o.nxt)) ch.nxt = o.nxt;
    if (o.ar === 1) ch.ar = 1;
  }
  var DATE_F = ["dl", "d", "sd", "dd", "rd", "es", "ee"];
  function detectOrder(rs, m) {
    /* the sheet's own dates decide: 25/03/2027 can only be day/month, 03/25/2027 only month/day. A sheet with neither
       (only dates like 08/03/2027) follows the browser's language (en-US: month/day), and the page offers to switch */
    var dmy = 0, mdy = 0, amb = 0;
    rs.slice(1).forEach(function (r) {
      DATE_F.forEach(function (f) {
        if (m[f] == null) return;
        String(r[m[f]] || "").replace(/(\d{1,2})([\/-])(\d{1,2})\2(\d{2,4})/g, function (x, a, sep, b) {
          a = +a; b = +b;
          if (a > 12 && b <= 12) dmy++; else if (b > 12 && a <= 12) mdy++; else if (a !== b) amb++;
          return x;
        });
      });
    });
    var lang = (navigator.languages && navigator.languages[0]) || navigator.language || "";
    var order = dmy && !mdy ? "dmy" : mdy && !dmy ? "mdy" : /^en-(US|PH)$/i.test(lang) ? "mdy" : "dmy";
    return { order: order, unsure: amb > 0 && !!dmy === !!mdy };
  }
  function importRows(rs) {
    if (rs.length < 2) { msg = "The file has no rows to import."; return; }
    var m = headMap(rs[0]);
    if (m.t == null && m.id == null) { msg = "Could not find a Title (or Name) column in the first row of the file, so nothing was imported."; return; }
    var det = detectOrder(rs, m), snapT = JSON.stringify(T), snapB = loadB();
    function run(order) {
      dateOrder = order;
      importOnce(rs, m);
      dateOrder = "dmy";
      if (!det.unsure) return;
      var other = order === "dmy" ? "mdy" : "dmy";
      msg += " Dates like 08/03/2027 were read as " + (order === "dmy" ? "8 March (day/month)." : "August 3 (month/day, as in the US).");
      msgAct = [order === "dmy" ? "Read them as month/day (US)" : "Read them as day/month", function () {
        T = JSON.parse(snapT); saveT(); storeB(snapB);  /* undo this import, then import again the other way */
        run(other); draw();
      }];
    }
    run(det.order);
  }
  function importOnce(rs, m) {
    if (m.t == null && m.id == null) { msg = "Could not find a Title (or Name) column in the first row of the file, so nothing was imported."; return; }
    var site = 0, own = 0, skipped = 0, bm = loadB(), owned = {};
    Object.keys(T.items).forEach(function (id) { var it = T.items[id]; if (it.c && it.t) owned[it.t.trim().toLowerCase()] = id; });
    rs.slice(1).forEach(function (r) {
      function g(f) { return m[f] == null ? "" : String(r[m[f]] || "").trim(); }
      var id = g("id"), url = g("url"), title = g("t"), mm;
      if (!ID.test(id) && (mm = url.match(/call-([0-9a-f]{12})/))) id = mm[1];
      var isSite = ID.test(id);
      if (!isSite && !title) { skipped++; return; }
      if (!isSite && !UID.test(id)) id = owned[title.toLowerCase()] || "u" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      var d = isSite ? D[id] : null, it = T.items[id] || {}, ch = {};
      var es = pDate(g("es")), ee = pDate(g("ee"));
      var dates = g("es").split(/\s+[-–—]\s+|\s*[-–—]\s*(?=\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]|\d{1,2}[./])/);  /* "24–27 June 2027" in one cell */
      if (!ee && dates.length === 2) {
        ee = pDate(dates[1]);
        var d0 = dates[0].trim(), e0 = pDate(d0);
        if (e0) es = e0;
        else if (ee && /^\d{1,2}$/.test(d0)) es = mk(ee.slice(0, 4), ee.slice(5, 7), d0);  /* "24" of "24–27 June 2027" */
        else if (ee && (mm = d0.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*$/)) && MONTHS[mm[2].toLowerCase()])
          es = mk(ee.slice(0, 4), MONTHS[mm[2].toLowerCase()], mm[1]);  /* "30 June – 2 July 2027" */
        if (es > ee) es = "";
      }
      var vals = { dl: pDate(g("dl")), d: pDate(g("d")), es: es, ee: ee, loc: g("loc"), cty: g("cty"), fee: g("fee"),
                   aid: /^(yes|y|true|да|есть|\+|1)$/i.test(g("aid")) ? "Financial support" : /^(no|n|false|нет|-|—|0)$/i.test(g("aid")) ? "" : g("aid") };
      Object.keys(vals).forEach(function (k) {
        if (!vals[k]) return;
        var sv = d ? (k === "d" ? d.dec : d[k]) || "" : "";
        if (vals[k] !== sv) ch[k] = vals[k];
      });
      var st = pStatus(g("s"));
      if (!g("s") && g("d") && !vals.d) { var s2 = pStatus(g("d")); if (s2 !== "planning") st = s2; }  /* a "Decision" column with accepted / rejected */
      if (st) ch.s = st;
      var sd = pDate(g("sd")); if (sd) ch.sd = sd;
      var dd = pDate(g("dd")); if (dd) ch.dd = dd;
      var rdd = pDate(g("rd")); if (rdd) ch.rd = rdd;
      var n = g("n"); if (n) ch.n = n;
      var sid = g("sid"); if (sid) ch.sid = sid.slice(0, 80);
      var pu = g("pu"); if (/^https?:\/\//.test(pu)) ch.pu = pu;
      var vs = pVisa(g("vs")); if (vs) ch.vs = vs;
      var tc = num(g("tc")), ts = num(g("ts")), cu = g("cu").toUpperCase().slice(0, 8);
      if (tc != null) ch.tc = tc; if (ts != null) ch.ts = ts;
      if (cu && (tc != null || ts != null)) ch.cu = cu;
      if (g("ex")) pExtra(g("ex"), ch);
      if (!isSite) { ch.c = 1; ch.t = title; ch.k = pKind(g("k")) === "other" && it.k ? it.k : pKind(g("k")); if (/^https?:\/\//.test(url)) ch.url = url; owned[title.toLowerCase()] = id; own++; }
      else { site++; if (bm.indexOf(id) < 0 && !ch.ar && !it.ar) bm.push(id); }  /* an archived call stays out of the bookmarks */
      if (!ch.s && !it.s) ch.s = "planning";
      setItem(id, ch);
    });
    storeB(bm);
    msg = "Imported " + (site + own) + (site + own === 1 ? " row" : " rows") + ": " + site + " Still Open " + (site === 1 ? "call" : "calls") +
      ", " + own + " of your own" + (skipped ? "; " + skipped + " without a title skipped" : "") + ".";
  }
  /* .xlsx: a zip of XML files; the first sheet is read in the browser (DecompressionStream). Dates there are day
     numbers, so they need no guessing */
  function zipDir(buf) {
    var u = new Uint8Array(buf), dv = new DataView(buf), e = -1, files = {};
    for (var i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) return null;
    var n = dv.getUint16(e + 10, true), p = dv.getUint32(e + 16, true), td = new TextDecoder();
    for (var k = 0; k < n && p + 46 <= u.length; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      files[td.decode(u.subarray(p + 46, p + 46 + nl))] = { meth: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
      p += 46 + nl + xl + cl;
    }
    return files;
  }
  function zipText(buf, f) {
    if (!f) return Promise.resolve("");
    var dv = new DataView(buf), o = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
    var data = new Uint8Array(buf, o, f.size);
    if (f.meth === 0) return Promise.resolve(new TextDecoder().decode(data));
    if (f.meth !== 8 || typeof DecompressionStream === "undefined") return Promise.reject(new Error("deflate"));
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  }
  function xlsxRows(buf) {
    var files = zipDir(buf);
    if (!files || !files["xl/workbook.xml"]) return Promise.reject(new Error("not xlsx"));
    var P = new DOMParser(), tag = function (d, n) { return [].slice.call(d.getElementsByTagNameNS("*", n)); };
    return Promise.all([zipText(buf, files["xl/workbook.xml"]), zipText(buf, files["xl/_rels/workbook.xml.rels"]),
                        zipText(buf, files["xl/sharedStrings.xml"])]).then(function (v) {
      var wb = P.parseFromString(v[0], "application/xml"), sh = tag(wb, "sheet")[0], target = "worksheets/sheet1.xml";
      if (sh && v[1]) {
        var rid = sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") || sh.getAttribute("r:id");
        tag(P.parseFromString(v[1], "application/xml"), "Relationship").forEach(function (r) { if (r.getAttribute("Id") === rid) target = r.getAttribute("Target"); });
      }
      target = /^\//.test(target) ? target.slice(1) : "xl/" + target;
      var ss = v[2] ? tag(P.parseFromString(v[2], "application/xml"), "si").map(function (si) {
        return tag(si, "t").filter(function (t) { return t.parentNode.localName !== "rPh"; }).map(function (t) { return t.textContent; }).join("");
      }) : [];
      return zipText(buf, files[target]).then(function (xml) {
        var out = [];
        tag(P.parseFromString(xml, "application/xml"), "row").forEach(function (row) {
          var arr = [];
          tag(row, "c").forEach(function (c) {
            var ref = (c.getAttribute("r") || "").match(/^[A-Z]+/), col = arr.length;
            if (ref) { col = 0; for (var i = 0; i < ref[0].length; i++) col = col * 26 + ref[0].charCodeAt(i) - 64; col--; }
            var t = c.getAttribute("t"), ve = tag(c, "v")[0], val = ve ? ve.textContent : "";
            if (t === "s") val = ss[+val] || "";
            else if (t === "inlineStr") val = tag(c, "t").map(function (x) { return x.textContent; }).join("");
            else if (t === "b") val = val === "1" ? "TRUE" : "FALSE";
            arr[col] = val;
          });
          for (var i = 0; i < arr.length; i++) if (arr[i] == null) arr[i] = "";
          out.push(arr);
        });
        return out.filter(function (r) { return r.some(function (x) { return String(x).trim(); }); });
      });
    });
  }
  var file = el("input"); file.type = "file"; file.hidden = true;
  file.accept = ".csv,text/csv,.tsv,.txt,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  file.addEventListener("change", function () {
    var f = file.files && file.files[0]; if (!f) return;
    file.value = "";
    if (/\.(xls|numbers|ods)$/i.test(f.name)) { msg = "This file type cannot be read here. Save it as .xlsx or CSV (File > Save As), then import that."; draw(); return; }
    var rd = new FileReader();
    rd.onerror = function () { msg = "Could not read the file."; draw(); };
    if (/\.xlsx$/i.test(f.name)) {
      rd.onload = function () {
        xlsxRows(rd.result).then(function (rs) { importRows(rs); draw(); }, function () {
          msg = "Could not read this Excel file in this browser. Save it as CSV (File > Save As > CSV) and import the CSV."; draw();
        });
      };
      rd.readAsArrayBuffer(f);
    } else {
      rd.onload = function () { importRows(parseCsv(String(rd.result || ""))); draw(); };
      rd.readAsText(f);
    }
  });

  document.body.appendChild(file);

  window.addEventListener("storage", function (e) { if (e.key === KEY || e.key === BKEY) { T = loadT(); if (flushAb) flushAb(); if (main.classList.contains("tr-on")) draw(); } });
  window.addEventListener("pagehide", function () { if (flushAb) flushAb(); });

  var v0 = "apps"; try { v0 = localStorage.getItem(VKEY) || "apps"; } catch (e) {}
  if (location.hash === "#changes") v0 = "apps";  /* opened from the note about changed dates */
  view(v0 === "cards" ? "cards" : "apps");
  getData(false).catch(function () {
    if (fromCopy()) { ready = true; drawSoon(); }  /* the last visit's titles and dates while the second try runs */
    return new Promise(function (ok) { setTimeout(ok, 1500); }).then(function () { return getData(true); });
  }).catch(function () { dFail = true; })
    .then(function () { ready = true; drawSoon(); });
})();
