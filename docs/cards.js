/* Still Open: one look for every card and the phone top (11.12.2026, Dan 02:04-03:24; the preview "Still Open: как
   будет выглядеть после изменений"). Icons on the card facts, the opened card without repeats, the filter icon, on a
   phone All filters + Sort beside the quick chips and the month / Filters / Sort bar, "Not open yet (N)" among the
   quick links, "All bookmarks" beside "Copy a link to these calls". Styles: DESIGN_CSS in style.css. */
(function () {
  if (window.soCards) return;
  var root = document.documentElement;

  function pick(t) {
    if (/^fee\b|free to attend|open access|no publication fee/i.test(t)) return "fee";
    if (/grants? available|covered|stipend|(US\$|€|£|¥|\$)\s?\d|\d[\d,]*\s?(CHF|CAD|SEK|INR|SGD)|^up to|^from /i.test(t)) return "aid";
    if (/members/i.test(t)) return "member";
    if (/nationalit|citizens|residents of|residence/i.test(t)) return "globe";
    if (/only|not open|asks for|researchers|students|postdocs/i.test(t)) return "who";
    if (/special issue|edited volume|topical collection|regular issue|fellowship|grant|award|prize/i.test(t)) return "type";
    if (/norwegian|doaj/i.test(t)) return "list";
    if (/issues? a year|continuous publication|month|year|week/i.test(t)) return "date";
    return null;
  }
  function ico(n) { var i = document.createElement("i"); i.className = "so-ci so-i-" + n; i.setAttribute("aria-hidden", "true"); return i; }

  /* Dan 03:05: an opened card ("Details and sources") must not repeat what the card already shows.
     A row goes when the date line, the facts or the deadline already say it; a row that adds something keeps
     only that part ("US$4,000; covers accommodation" -> "Covers accommodation"). The title is not counted:
     a title that names ICTP does not say that ICTP organizes it. */
  function norm(t) { return " " + String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " "; }
  var MON = { january: "jan", february: "feb", march: "mar", april: "apr", may: "may", june: "jun", july: "jul",
              august: "aug", september: "sep", october: "oct", november: "nov", december: "dec" };
  function sameDate(seg, when) {  /* "15 January 2027" against the card's "15 Jan 2027" or "15 Jan" */
    var m = seg.trim().match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/), w = when.trim().match(/^(\d{1,2}) ([A-Za-z]{3})(?: (\d{4}))?$/);
    return !!(m && w && m[1] === w[1] && MON[m[2].toLowerCase()] === w[2].toLowerCase() && (!w[3] || w[3] === m[3]));
  }
  function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  function dedupRows(c) {
    var rows = c.querySelectorAll("details.more .rows > .row"); if (!rows.length) return;
    /* the facts' spans touch without a space ("Fee €190–720Not open to..."): read them one by one */
    function txtOf(e) { return e.children.length ? [].map.call(e.children, function (x) { return x.textContent; }).join(" · ") + " · " + e.textContent : e.textContent; }
    var headTxt = ""; c.querySelectorAll(".body > p.ww, .body > p.facts").forEach(function (e) { headTxt += " · " + txtOf(e); });
    var factsEl = c.querySelector(".body > p.facts"), facts = factsEl ? txtOf(factsEl) : "";
    var wd = c.querySelector(".when .date"), when = wd ? wd.textContent : "";
    /* names and places (Organizer, Funder, Host, Publisher, Place) count as shown when the name line or the facts
       show them; anything else (Residence, Citizenship, Who can apply...) only when the facts do: "Residence:
       Baden-Württemberg" is a rule, even if the funder is called Kunststiftung Baden-Württemberg */
    var headAll = norm(headTxt), headFacts = norm(facts), head = headAll;
    function has(t) { var n = norm(t); return n.trim() !== "" && head.indexOf(n) >= 0; }
    function onCard(t) {  /* the whole text, or each of its comma parts ("Boston College, United States") */
      t = t.replace(/,\s*from the [a-z ]*(website|page|call)\.?$/i, "");  /* "€50–200, from the conference website" */
      if (has(t)) return true;
      var parts = t.split(/,\s*/).filter(function (x) { return x.trim(); });
      return parts.length > 1 && parts.every(has);
    }
    rows.forEach(function (r) {
      var v = r.querySelector(".value"), lab = r.querySelector(".label"); if (!v) return;
      var cl = " " + r.className + " ", txt = v.textContent.trim();
      /* a row with a link to a site (the journal's, the publisher's, the funder's) stays as it is: readers need it
         (Dan 11.12 03:42) */
      var link = v.querySelector('a[href^="http"]');
      head = /\br-(org|pub|loc|jrn)\b/.test(r.className) ? headAll : headFacts;
      if (cl.indexOf(" r-jrn ") >= 0) {  /* the journal's name is on the card: only its ISSN is new */
        var a = v.querySelector("a"), name = a ? a.textContent : txt.replace(/\s*\(ISSN[^)]*\)\s*$/, "");
        if (link || !has(name)) return;
        var iss = txt.match(/ISSN\s+([0-9Xx-]+(?:,\s*[0-9Xx-]+)*)/);
        if (iss && lab) { lab.textContent = "ISSN"; v.textContent = iss[1]; } else r.hidden = true;
        return;
      }
      if (cl.indexOf(" r-iss ") >= 0) { if (/issues? a year|continuous publication/i.test(facts)) r.hidden = true; return; }
      if (cl.indexOf(" r-idx ") >= 0) {
        if (/DOAJ/.test(txt) && /DOAJ/.test(facts)) { r.hidden = true; return; }
        var lv = txt.match(/^Level (\d) in \d{4}: /), t0 = v.firstChild;
        if (lv && new RegExp("level " + lv[1] + "\\b", "i").test(facts) && t0 && t0.nodeType === 3)
          t0.nodeValue = cap(t0.nodeValue.replace(/^Level \d in \d{4}: /, ""));  /* the meaning of the level stays */
        return;
      }
      if (cl.indexOf(" r-fee ") >= 0 && /^none\b/i.test(txt) && /no publication fee|free to attend/i.test(facts)) { r.hidden = true; return; }
      if (cl.indexOf(" fin ") >= 0 && cl.indexOf(" yes ") >= 0) {
        /* "Travel grants, bursaries or fee waivers offered" = the card's "Travel grants available": the quote from
           the call and "Show all calls that offer it" stay */
        if (!/grants?|covered|bursar|waiver|stipend/i.test(facts)) return;
        var n = v.firstChild, cut = [];
        while (n && !(n.nodeType === 1 && n.tagName === "BR")) { cut.push(n); n = n.nextSibling; }
        if (!n || !n.nextSibling) return;  /* nothing would be left */
        cut.push(n); cut.forEach(function (x) { x.remove(); });
        return;
      }
      if (!v.children.length) {  /* plain text: drop the parts the card shows */
        var segs = txt.split(/;\s*/), keep = segs.filter(function (x) { return !(onCard(x) || sameDate(x, when)); });
        if (!keep.length) { r.hidden = true; return; }
        var out = keep.join("; ");
        if (lab && /^Duration$/.test(lab.textContent.trim()) && /^starts /i.test(out)) {  /* "Duration: starts 1 October 2027" */
          lab.textContent = "Starts"; out = out.replace(/^starts /i, "");
        }
        if (out !== txt) v.textContent = cap(out);
        return;
      }
      if (!link && onCard(txt)) r.hidden = true;  /* a name the card already shows (with no link to a site) */
    });
    var box = c.querySelector("details.more .rows");
    if (box && !box.querySelector(".row:not([hidden])")) box.hidden = true;
  }

  /* the rows are looked at only when Details opens: nothing to do while the list loads */
  function dedup(c) { if (!c.dataset.soRows) { c.dataset.soRows = "1"; dedupRows(c); } }
  document.addEventListener("toggle", function (e) {
    var d = e.target;
    if (d && d.open && d.matches && d.matches("details.more")) { var c = d.closest("article.entry"); if (c) dedup(c); }
  }, true);

  function decorate(c) {
    if (c.dataset.so) return; c.dataset.so = "1";
    var dm = c.querySelector("details.more");
    if (dm && dm.open) dedup(c);  /* a call's own page: open from the start */
    c.querySelectorAll("p.facts > span").forEach(function (s) { var n = pick(s.textContent.trim()); if (n) s.insertBefore(ico(n), s.firstChild); });
    var w = c.querySelector("p.ww"); if (!w) return;
    var flag = w.querySelector("img.cflag"), txt = w.textContent.trim();
    var m = txt.match(/^(.*?\d{4})(?: in |, )(.*)$/);
    if (m && /^\d|^[A-Z][a-z]+ \d/.test(txt)) {
      w.textContent = "";
      w.appendChild(ico("date")); w.appendChild(document.createTextNode(m[1] + " · "));
      if (flag) w.appendChild(flag);
      w.appendChild(document.createTextNode(m[2]));
    } else if (/^\d/.test(txt)) {
      w.insertBefore(ico("date"), w.firstChild);
    } else {
      w.insertBefore(ico("org"), w.firstChild);
    }
  }

  function filtersIcon() {
    document.querySelectorAll("details.filters > summary").forEach(function (s) {
      if (s.querySelector(".so-fi")) return;
      var i = document.createElement("i"); i.className = "so-fi"; i.setAttribute("aria-hidden", "true"); s.insertBefore(i, s.firstChild);
    });
  }

  /* 1 (phone): All filters and Sort go into the row of quick chips, under the search field; back where they were
     when the window gets wider than a phone (a turned phone, a resized window) */
  var moved = null;
  function phoneTop() {
    var q = document.getElementById("qchips"), s = document.getElementById("sort-wrap"), f = document.querySelector("aside.sidebar");
    if (!q || q.hidden || !f || moved || !f.contains(document.querySelector("details.filters"))) return;  /* Match, Archive: no quick chips */
    moved = { f: [f, f.parentNode, f.nextSibling], s: s ? [s, s.parentNode, s.nextSibling] : null };
    q.classList.add("so-top");
    q.insertBefore(f, q.firstChild); if (s) q.insertBefore(s, f.nextSibling);
  }
  function phoneTopBack() {
    if (!moved) return;
    var q = document.getElementById("qchips");
    [moved.s, moved.f].forEach(function (m) { if (m) m[1].insertBefore(m[0], m[2] && m[2].parentNode === m[1] ? m[2] : null); });
    if (q) q.classList.remove("so-top");
    moved = null;
  }
  function annualLink() {  /* Dan 03:06: "31 annual conferences have no open call yet" -> "Not open yet (31)" in the quick links */
    var ql = document.querySelector("p.quick-links"), an = document.querySelector("p.annual-link");
    if (!ql || !an || ql.querySelector(".so-annual")) return;
    var a0 = an.querySelector("a"), n = (an.textContent.match(/(\d+)/) || [])[1];
    if (!a0 || !n) return;
    var a = document.createElement("a"); a.className = "so-annual"; a.href = a0.getAttribute("href"); a.textContent = "Not open yet (" + n + ")";
    a.title = an.textContent.trim();
    ql.appendChild(a); an.classList.add("so-moved");
    /* the site sets the row's edge fade on scroll / resize: let it see the longer row */
    ql.dispatchEvent(new Event("scroll")); window.dispatchEvent(new Event("resize"));
  }

  function stickyBar() {
    var d = document.querySelector("details.filters"); if (!d) return;
    var ctl = document.getElementById("qchips") && document.getElementById("qchips").contains(d) ? document.getElementById("qchips") : d;
    var bar = document.createElement("div"); bar.id = "so-bar";
    var m = document.createElement("span"); m.className = "m"; bar.appendChild(m);
    var fb = document.createElement("button"); fb.type = "button";
    var fi = document.createElement("i"); fi.className = "so-fi"; fb.appendChild(fi); fb.appendChild(document.createTextNode("Filters"));
    fb.addEventListener("click", function () {
      var y = ctl.getBoundingClientRect().top + window.scrollY - 70;
      window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
      setTimeout(function () { if (!d.open) d.querySelector("summary").click(); }, 350);
    });
    bar.appendChild(fb);
    var so = document.getElementById("sort");
    if (so) {
      var c = so.cloneNode(true); c.removeAttribute("id"); c.setAttribute("aria-label", "Sort");
      c.value = so.value;
      c.addEventListener("change", function () { so.value = c.value; so.dispatchEvent(new Event("change", { bubbles: true })); so.dispatchEvent(new Event("input", { bubbles: true })); });
      so.addEventListener("change", function () { c.value = so.value; });
      bar.appendChild(c);
    }
    document.body.appendChild(bar);
    var ticking = false;
    function upd() {
      ticking = false;
      var on = ctl.getBoundingClientRect().bottom < 0;
      bar.classList.toggle("on", on);
      if (!on) return;
      var hs = document.querySelectorAll(".mhead"), cur = null;
      for (var i = 0; i < hs.length; i++) { if (hs[i].offsetParent === null) continue; if (hs[i].getBoundingClientRect().top <= 64) cur = hs[i]; else break; }
      if (!cur) { for (var j = 0; j < hs.length; j++) { if (hs[j].offsetParent !== null) { cur = hs[j]; break; } } }
      if (cur) {
        var h = cur.querySelector("h2"), t = h ? h.textContent.trim() : "";
        /* short month ("Dec 2026"): the bar is narrow; count left out for the same reason */
        m.textContent = t.replace(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$/, "$1 $2");
      }
    }
    window.addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(upd); } }, { passive: true });
    upd();
  }


  /* "All bookmarks" beside "Copy a link to these calls" (Dan 03:24): the view buttons are drawn again at each change */
  function allBmLink(vb) {
    if (!vb || vb.id === "bm-bar" || vb.querySelector(".so-allbm")) return;  /* not on the bookmarks page itself */
    var copy = [].filter.call(vb.querySelectorAll(".pill"), function (b) { return /Copy a link to these calls/.test(b.textContent); })[0];
    if (!copy) return;
    var a = document.createElement("a"); a.className = "pill so-allbm"; a.href = BM_URL; a.textContent = "All bookmarks";
    a.title = "Your bookmarks of every kind on one page";
    copy.parentNode.insertBefore(a, copy.nextSibling);
  }
  var BM_URL = /[.]html$/.test(location.pathname) ? "bookmarks.html" : "bookmarks";

  function each(n) {
    if (n.nodeType !== 1) return;
    if (n.matches("article.entry")) decorate(n);
    else n.querySelectorAll("article.entry").forEach(decorate);
  }
  window.soCards = function (el) { each(el || document.body); };
  filtersIcon();
  /* the cards already on the page: the first screens now, the rest in small steps (a slow phone stays smooth) */
  var todo = [].slice.call(document.querySelectorAll("article.entry"));
  todo.splice(0, 16).forEach(decorate);
  (function step() {
    if (!todo.length) return;
    todo.splice(0, 25).forEach(decorate);
    setTimeout(step, 16);
  })();
  annualLink();
  var mq = window.matchMedia ? matchMedia("(max-width:480px)") : null;
  if (mq && mq.matches) { phoneTop(); stickyBar(); }
  if (mq) {
    var onMq = function () { if (mq.matches) phoneTop(); else phoneTopBack(); };
    if (mq.addEventListener) mq.addEventListener("change", onMq); else if (mq.addListener) mq.addListener(onMq);
  }
  new MutationObserver(function (ms) {
    ms.forEach(function (mu) {
      mu.addedNodes.forEach(each);
      var vb = mu.target.closest ? mu.target.closest(".viewbar") : null;
      if (vb) allBmLink(vb);
    });
  }).observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll(".viewbar").forEach(allBmLink);
})();
