// Поиск по сайту: лупа слева от «+». Индекс search-index.json – при первом открытии.
(function () {
  var opens = document.querySelectorAll("a.search-btn");
  if (!opens.length || !window.fetch || document.body.dataset.matcher === "inline") return;
  var plus = document.querySelector("a.add-call");
  var ext = plus && /[.]html$/.test(plus.getAttribute("href") || "") ? ".html" : "";
  var HOME = ext ? "index.html" : "./";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var COMB = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
  var PAGES = [
    ["Open calls", HOME, "open calls home list deadlines filters"],
    ["Match", "match" + ext, "match abstract paper topic keywords find conference"],
    ["Statistics", "stats" + ext, "statistics stats map numbers fees charts countries"],
    ["Sources", "stats" + ext + "#sources", "sources societies networks where data comes from"],
    ["Spot predatory calls", "guide" + ext, "predatory red flags fake scam warning signs guide"],
    ["Check a call", "guide" + ext + "#check", "check a call link predatory test website"],
    ["Archive", "archive" + ext, "archive past closed old calls"],
    ["Suggest a call", "suggest" + ext, "suggest submit add call missing send"]
  ];
  // строка для поиска: нижний регистр, без диакритики, всё кроме букв и цифр – пробел;
  // map – номер исходного знака для каждого знака результата (для подсветки)
  function fold(str, withMap) {
    var out = "", map = withMap ? [] : null;
    str = String(str || "");
    for (var i = 0; i < str.length; i++) {
      var ch = str[i], s;
      if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) s = ch;
      else {
        s = (ch.normalize ? ch.normalize("NFD").replace(COMB, "") : ch).toLowerCase();
        if (!s || !((s >= "0" && s <= "9") || s !== s.toUpperCase())) s = " ";
      }
      out += s;
      if (map) for (var j = 0; j < s.length; j++) map.push(i);
    }
    return withMap ? { t: out, map: map } : out;
  }
  var data = null, loading = null, sheet, input, list, status, opener = null, items = [];
  function load() {
    if (loading) return loading;
    loading = fetch("search-index.json").then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (d) {
      d.calls.forEach(function (c) {
        c._t = " " + fold(c.t) + " ";
        c._f = [[c._t, 10], [" " + fold(c.o) + " ", 6], [" " + fold(c.d.join(" | ")) + " ", 4],
                [" " + fold(c.k.join(" | ")) + " ", 3], [" " + fold(c.l + " | " + c.c) + " ", 3]];
      });
      d.fields.forEach(function (f) { f._t = " " + fold(f.l) + " "; });
      PAGES.forEach(function (p) { p._t = " " + fold(p[0] + " " + p[2]) + " "; });
      data = d;
      return d;
    });
    loading.catch(function () { loading = null; });
    return loading;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function day(iso) {
    var p = String(iso || "").split("-");
    return p.length === 3 ? (+p[2]) + " " + MON[+p[1] - 1] + " " + p[0] : "";
  }
  function build() {
    sheet = el("div", "sr-sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", "Search Still Open");
    sheet.hidden = true;
    var back = el("div", "sr-back");
    back.addEventListener("click", close);
    var box = el("div", "sr-box");
    var row = el("div", "sr-row");
    var field = el("label", "sr-field");
    field.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>';
    input = el("input");
    input.type = "search";
    input.placeholder = "Title, organiser, place, field…";
    input.setAttribute("aria-label", "Search calls and pages");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    input.setAttribute("enterkeyhint", "search");
    input.setAttribute("aria-controls", "sr-list");
    field.appendChild(input);
    var x = el("button", "sr-close", "Close");
    x.type = "button";
    x.addEventListener("click", close);
    row.appendChild(field);
    row.appendChild(x);
    status = el("p", "sr-status");
    status.setAttribute("aria-live", "polite");
    list = el("div", "sr-list");
    list.id = "sr-list";
    box.appendChild(row);
    box.appendChild(status);
    box.appendChild(list);
    sheet.appendChild(back);
    sheet.appendChild(box);
    document.body.appendChild(sheet);
    var timer = 0;
    input.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(run, 60); });
    sheet.addEventListener("keydown", keys);
  }
  // подсветка: начала слов, совпавшие с набранным
  function marked(text, toks) {
    var f = fold(text, true), on = [], i, k;
    for (k = 0; k < toks.length; k++) {
      var at = (" " + f.t).indexOf(" " + toks[k]);
      while (at !== -1) {
        for (i = at; i < at + toks[k].length && i < f.map.length; i++) on[f.map[i]] = true;
        at = (" " + f.t).indexOf(" " + toks[k], at + 1);
      }
    }
    var out = document.createDocumentFragment(), buf = "", cur = false;
    function flush() {
      if (!buf) return;
      out.appendChild(cur ? el("mark", null, buf) : document.createTextNode(buf));
      buf = "";
    }
    for (i = 0; i < text.length; i++) {
      var m = !!on[i];
      if (m !== cur) { flush(); cur = m; }
      buf += text[i];
    }
    flush();
    return out;
  }
  function score(fields, toks) {
    var total = 0;
    for (var k = 0; k < toks.length; k++) {
      var best = 0, t = " " + toks[k];
      for (var j = 0; j < fields.length; j++) {
        var at = fields[j][0].indexOf(t);
        if (at === -1) continue;
        var w = fields[j][1] + (fields[j][0].charAt(at + t.length) === " " ? 1 : 0);
        if (w > best) best = w;
      }
      if (!best) return 0;
      total += best;
    }
    return total;
  }
  function item(href, title, meta, toks, cls) {
    var a = el("a", "sr-item" + (cls ? " " + cls : ""));
    a.href = href;
    var t = el("span", "sr-t");
    t.appendChild(marked(title, toks));
    a.appendChild(t);
    if (meta) a.appendChild(el("span", "sr-m", meta));
    return a;
  }
  function run() {
    var q = input.value, toks = fold(q).split(" ").filter(Boolean);
    list.replaceChildren();
    items = [];
    if (!data) { status.textContent = "Loading…"; return; }
    var nCalls = data.calls.length;
    if (!toks.length || (toks.join("").length < 2 && !/[0-9]/.test(toks.join("")))) {
      status.textContent = "Search " + nCalls + " calls, open and past, by title, organiser, place, field or keyword.";
      return;
    }
    var pages = PAGES.filter(function (p) { return score([[p._t, 1]], toks); }).slice(0, 3);
    var fields = data.fields.filter(function (f) { return score([[f._t, 1]], toks); }).slice(0, 4);
    var rank = { open: 0, closed: 1, past: 2 };
    var calls = data.calls.map(function (c) { return [score(c._f, toks), c]; })
      .filter(function (x) { return x[0] > 0; })
      .sort(function (a, b) {
        return b[0] - a[0] || (rank[a[1].s] || 0) - (rank[b[1].s] || 0) ||
          (a[1].dl || "9999").localeCompare(b[1].dl || "9999");
      }).slice(0, 50).map(function (x) { return x[1]; });
    function group(name, nodes) {
      if (!nodes.length) return;
      var g = el("div", "sr-group");
      g.appendChild(el("p", "sr-h", name));
      nodes.forEach(function (n) { g.appendChild(n); items.push(n); });
      list.appendChild(g);
    }
    group("Pages", pages.map(function (p) { return item(p[1], p[0], "", toks, "sr-page"); }));
    group("Fields", fields.map(function (f) {
      return item("calls-" + f.s + ext, f.l, f.n === 1 ? "1 open call" : f.n + " open calls", toks, "sr-page");
    }));
    group("Calls", calls.map(function (c) {
      // сначала срок (на телефоне строка обрезается), потом организатор и место
      var meta = [c.s === "open" ? (c.dl ? "Deadline " + day(c.dl) : "Open, no deadline given")
                  : c.s === "closed" ? "Deadline passed" : (c.es ? "Took place " + day(c.es) : "Took place")];
      meta = meta.concat([c.o, [c.l, c.c].filter(Boolean).join(", ")].filter(Boolean));
      return item("call-" + c.id + ext, c.t, meta.join(" · "), toks);
    }));
    if (!items.length) {
      status.textContent = "Nothing found for “" + q.trim() + "”.";
      var hint = el("p", "sr-empty");
      hint.appendChild(document.createTextNode("To find calls by topic, paste your abstract or keywords on "));
      var m = el("a", null, "Match");
      m.href = "match" + ext;
      hint.appendChild(m);
      hint.appendChild(document.createTextNode(". Know a call we don’t list? "));
      var s = el("a", null, "Suggest it");
      s.href = "suggest" + ext;
      hint.appendChild(s);
      hint.appendChild(document.createTextNode("."));
      list.appendChild(hint);
    } else {
      status.textContent = calls.length === 50 ? "First 50 calls" :
        calls.length === 1 ? "1 call" : calls.length + " calls";
    }
  }
  function keys(ev) {
    if (ev.key === "Escape") { ev.preventDefault(); close(); return; }
    var i = items.indexOf(document.activeElement);
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      if (!items.length) return;
      ev.preventDefault();
      var n = ev.key === "ArrowDown" ? (i === -1 ? 0 : Math.min(i + 1, items.length - 1)) : i - 1;
      if (n < 0) input.focus(); else items[n].focus();
      return;
    }
    if (ev.key === "Enter" && document.activeElement === input && items.length) {
      ev.preventDefault();
      location.href = items[0].href;
      return;
    }
    if (ev.key === "Tab") {   // фокус не уходит из окна
      var f = [input, sheet.querySelector(".sr-close")].concat(items);
      var at = f.indexOf(document.activeElement);
      if (ev.shiftKey && at <= 0) { ev.preventDefault(); f[f.length - 1].focus(); }
      else if (!ev.shiftKey && at === f.length - 1) { ev.preventDefault(); f[0].focus(); }
    }
  }
  function open(ev, from) {
    if (ev) ev.preventDefault();
    if (!sheet) build();
    opener = from || document.activeElement;
    sheet.hidden = false;
    document.documentElement.classList.add("sr-lock");
    input.focus();
    input.select();
    run();
    load().then(run, function () {
      status.textContent = "Search isn’t available right now.";
    });
  }
  function close() {
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    document.documentElement.classList.remove("sr-lock");
    if (opener && opener.focus) opener.focus();
  }
  opens.forEach(function (a) {
    a.addEventListener("click", function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      open(ev, a);
    });
    a.addEventListener("pointerenter", load, { once: true });
  });
  document.addEventListener("keydown", function (ev) {
    if (sheet && !sheet.hidden) return;
    var t = ev.target, typing = t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));
    if ((ev.key === "/" && !typing && !ev.metaKey && !ev.ctrlKey && !ev.altKey) ||
        ((ev.metaKey || ev.ctrlKey) && (ev.key === "k" || ev.key === "K"))) open(ev, null);
  });
  window.addEventListener("pageshow", function (e) { if (e.persisted) close(); });
})();
