// Поиск по сайту: лупа слева от «+». Индекс search-index.json – при первом открытии.
// Ищет по началу слов; опечатки прощает (одна ошибка в слове из 4–6 букв, две – в длинном;
// короткие сокращения вроде «cls» – по буквам слова); если какое-то слово не нашлось нигде,
// показывает ближайшее по остальным словам.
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
    ["Is this call predatory?", "guide" + ext, "spot predatory calls red flags fake scam warning signs guide"],
    ["Check a call", "guide" + ext + "#check", "check a call link predatory test website"],
    ["Journal calls", "journals" + ext, "journals journal special issues calls for chapters edited volumes"],
    ["Check a journal", "guide-journals" + ext,
     "predatory journals hijacked journal check a journal issn doaj red flags"],
    ["Journal alerts", "alerts-journals" + ext,
     "journal alerts calendar deadlines special issues calls for chapters subscribe notify"],
    ["Summer and winter schools", "schools" + ext,
     "schools summer school winter school spring school training course methods phd students apply"],
    ["Check a school", "guide-schools" + ext,
     "predatory summer schools check a school fully funded fee certificate ects scam red flags"],
    ["School statistics", "stats-schools" + ext,
     "school statistics numbers summer schools winter schools countries fees length deadlines map"],
    ["School archive", "archive-schools" + ext,
     "school archive closed past summer schools winter schools took place previous editions"],
    ["Find a school", "match-schools" + ext,
     "match find a school what to learn methods skills course training summer school recommend"],
    ["Archive", "archive" + ext, "archive past closed old calls"],
    ["Alerts: email digest and calendar", "alerts" + ext,
     "alerts calendar deadlines filters subscribe email digest newsletter mailing list notify"],
    ["About Still Open", "about" + ext,
     "about who we are team people how it works method models sources screening license contact"],
    ["Suggest a call or a source", "suggest" + ext,
     "suggest submit add call missing send source society centre center aggregator listing network"]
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
  function words(str) { return fold(str).split(" ").filter(Boolean); }
  // расстояние с перестановкой соседних букв (OSA), не дальше lim
  function dist(a, b, lim) {
    if (Math.abs(a.length - b.length) > lim) return lim + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev.push(j);
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var best = i;
      for (j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur.push(v);
        if (v < best) best = v;
      }
      if (best > lim) return lim + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  function subseq(t, w) {
    var k = 0;
    for (var i = 0; i < w.length && k < t.length; i++) if (w[i] === t[k]) k++;
    return k === t.length;
  }
  // насколько слово набранного (t) подходит к слову страницы (w): 1 – целиком, 0,9 – начало
  // слова, 0,6 – с опечаткой, 0,5 – сокращение; 0 – не подходит
  function quality(t, w) {
    if (w === t) return 1;
    if (w.lastIndexOf(t, 0) === 0) return 0.9;
    if (/[0-9]/.test(t) || t.length < 3) return 0;
    if (t.length <= 4 && t[0] === w[0] && w.length <= t.length + 3 && subseq(t, w)) return 0.5;
    var lim = t.length >= 7 ? 2 : t.length >= 4 ? 1 : 0;
    if (!lim || t[0] !== w[0] && t[1] !== w[1]) return 0;
    for (var L = t.length - 1; L <= t.length + 1; L++) {
      if (L > w.length || L < 3) continue;
      if (dist(t, w.slice(0, L), lim) <= lim) return 0.6;
    }
    if (w.length < t.length - 1 && dist(t, w, lim) <= lim) return 0.6;
    return 0;
  }
  var data = null, loading = null, sheet, input, list, status, opener = null, items = [];
  function load() {
    if (loading) return loading;
    loading = fetch("search-index.json").then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (d) {
      d.calls.forEach(function (c) {
        c._f = [[words(c.t), 10], [words(c.o), 6], [words(c.d.join(" ")), 4],
                [words(c.k.join(" ")), 3], [words(c.l + " " + c.c), 3]];
      });
      d.fields.forEach(function (f) { f._f = [[words(f.l), 1]]; });
      PAGES.forEach(function (p) { p._f = [[words(p[0] + " " + p[2]), 1]]; });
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
  // подсветка: слова названия, которые подошли к набранному (начало слова – только начало)
  function marked(text, toks) {
    var f = fold(text, true), on = [], i = 0;
    while (i < f.t.length) {
      if (f.t[i] === " ") { i++; continue; }
      var j = i;
      while (j < f.t.length && f.t[j] !== " ") j++;
      var w = f.t.slice(i, j), len = 0;
      for (var k = 0; k < toks.length; k++) {
        var q = quality(toks[k], w);
        if (!q) continue;
        len = Math.max(len, q === 0.9 ? toks[k].length : w.length);
      }
      for (var m = i; m < i + len; m++) on[f.map[m]] = true;
      i = j;
    }
    var out = document.createDocumentFragment(), buf = "", cur = false;
    function flush() {
      if (!buf) return;
      out.appendChild(cur ? el("mark", null, buf) : document.createTextNode(buf));
      buf = "";
    }
    for (i = 0; i < text.length; i++) {
      var mk = !!on[i];
      if (mk !== cur) { flush(); cur = mk; }
      buf += text[i];
    }
    flush();
    return out;
  }
  // [сколько слов набранного нашлось, очки, худшее совпадение из найденных]
  function score(fields, toks) {
    var found = 0, total = 0, worst = 1;
    for (var k = 0; k < toks.length; k++) {
      var best = 0, bestQ = 0;
      for (var j = 0; j < fields.length; j++) {
        var ws = fields[j][0], w8 = fields[j][1];
        for (var n = 0; n < ws.length; n++) {
          var q = quality(toks[k], ws[n]);
          if (q && q * w8 > best) { best = q * w8; bestQ = q; }
        }
      }
      if (best) { found++; total += best; worst = Math.min(worst, bestQ >= 0.9 ? 1 : 0.6); }
    }
    return [found, total, worst];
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
  function rankList(arr, getF, toks, need) {
    return arr.map(function (x) { return [score(getF(x), toks), x]; })
      .filter(function (r) { return r[0][0] >= need; });
  }
  // the typed words as the whole title (+10 a word) or in a row in it (+3 a word, two words or more), 07.12.2026:
  // "Digital Humanities 2027" typed in full came second after a longer title with the same words
  function phrase(c, toks) {
    if (!c._t) c._t = " " + words(c.t).join(" ") + " ";
    var q = " " + toks.join(" ") + " ";
    if (c._t === q) return 10 * toks.length;
    if (toks.length >= 2 && c._t.indexOf(q) >= 0) return 3 * toks.length;
    return 0;
  }
  function run() {
    var q = input.value, toks = words(q);
    list.replaceChildren();
    items = [];
    if (!data) { status.textContent = "Loading…"; return; }
    if (!toks.length || (toks.join("").length < 2 && !/[0-9]/.test(toks.join("")))) {
      status.textContent = "Search " + data.calls.length + " calls, open and past, by title, organiser, place, field or keyword.";
      return;
    }
    // сначала – где нашлись все слова; если таких нет, где нашлись все, кроме одного
    var need = toks.length, rank = { open: 0, closed: 1, past: 2 };
    var calls, fields, pages;
    for (;;) {
      pages = rankList(PAGES, function (p) { return p._f; }, toks, need);
      fields = rankList(data.fields, function (f) { return f._f; }, toks, need);
      calls = rankList(data.calls, function (c) { return c._f; }, toks, need);
      if (pages.length + fields.length + calls.length || need <= 1 || need < toks.length) break;
      need--;
    }
    // разделы и дисциплины с опечаткой («stata» – Statistics) – только если призывов без
    // опечатки не нашлось
    if (calls.some(function (r) { return r[0][2] === 1; })) {
      pages = pages.filter(function (r) { return r[0][2] === 1; });
      fields = fields.filter(function (r) { return r[0][2] === 1; });
    }
    calls.forEach(function (r) { r[0][1] += phrase(r[1], toks); });
    var byScore = function (a, b) { return b[0][1] - a[0][1]; };
    pages = pages.sort(byScore).slice(0, 3).map(function (r) { return r[1]; });
    fields = fields.sort(byScore).slice(0, 4).map(function (r) { return r[1]; });
    calls = calls.sort(function (a, b) {
      return b[0][1] - a[0][1] || (rank[a[1].s] || 0) - (rank[b[1].s] || 0) ||
        (a[1].dl || "9999").localeCompare(b[1].dl || "9999");
    }).slice(0, 50).map(function (r) { return r[1]; });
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
      var meta = [c.s === "soon" ? "Not open yet, " + c.x : c.s === "open" ? (c.dl ? "Deadline " + day(c.dl) : "Open, no deadline given")
                  : c.s === "closed" ? "Deadline passed" : (c.es ? "Took place " + day(c.es) : "Took place")];
      meta = meta.concat([c.o, [c.l, c.c].filter(Boolean).join(", ")].filter(Boolean));
      return item(c.u ? c.u.replace(".html", ext) : "call-" + c.id + ext, c.t, meta.join(" · "), toks);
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
    } else if (need < toks.length) {
      status.textContent = "Nothing matches all of “" + q.trim() + "”. Closest results:";
    } else {
      status.textContent = !calls.length ? "No calls match “" + q.trim() + "”." : calls.length === 50 ? "First 50 calls" :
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
// Плитка призыва нажимается целиком (05.12, Дан): открывает страницу призыва, как и его название.
// Ссылки, кнопки, «Details and sources», закладка и выделение текста работают как раньше;
// с Cmd/Ctrl – в новой вкладке. С клавиатуры – Tab до названия и Enter.
(function () {
  var down = null;  // где нажали: если указатель сдвинулся (выделение, перетаскивание), это не нажатие
  document.addEventListener("pointerdown", function (ev) { down = [ev.clientX, ev.clientY]; }, true);
  document.addEventListener("click", function (ev) {
    if (ev.defaultPrevented || ev.button !== 0 || !ev.target.closest) return;
    if (down && Math.abs(ev.clientX - down[0]) + Math.abs(ev.clientY - down[1]) > 8) return;
    var card = ev.target.closest("article.entry");
    var a = card && card.querySelector("h2 > a.ttl");
    if (!a) return;
    if (ev.target.closest("a, button, input, select, textarea, label, summary, details, [role=button]")) return;
    if (String(window.getSelection ? window.getSelection() : "")) return;  // выделяли текст
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey) window.open(a.href, "_blank", "noopener");
    else location.href = a.href;
  });
})();
