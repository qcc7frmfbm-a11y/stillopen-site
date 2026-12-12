/* Still Open web app (11.12.2026). Made by build_site.py (WEBAPP_APP_JS): the service worker, the badge on the app
   icon, notifications (Alerts and Bookmarks), the offline page's list and the link Android's Share sends to Check. */
(function () {
  "use strict";
  var nav = navigator, LS = null;
  try { LS = window.localStorage; } catch (e) {}
  function get(k, d) { try { var v = JSON.parse(LS.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function put(k, v) { try { if (v == null) LS.removeItem(k); else LS.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function noop() {}
  var ID = /^[0-9a-f]{12}$/;
  function bms() {
    return [].concat(get("saved-calls", []) || []).map(String).filter(function (x) { return ID.test(x); });
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var standalone = !!((window.matchMedia && matchMedia("(display-mode: standalone)").matches) || nav.standalone === true);
  var iOS = /iP(hone|od|ad)/.test(nav.platform || "") || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  var swOk = "serviceWorker" in nav && window.isSecureContext && /^https?:$/.test(location.protocol);
  var pushOk = swOk && "PushManager" in window && "Notification" in window;
  var REG = null, KEY = null;
  var ready = new Promise(function (res) {
    if (!swOk) { res(null); return; }
    var go = function () {
      nav.serviceWorker.register("/sw.js", { scope: "/" }).then(function () { return nav.serviceWorker.ready; })
        .then(function (r) { REG = r; res(r); }, function () { res(null); });
    };
    if (document.readyState === "complete") go(); else window.addEventListener("load", go);
  });
  function tell(msg) { ready.then(function (r) { if (r && r.active) r.active.postMessage(msg); }); }

  // ---- bookmarks and this page for offline ----
  ready.then(function (r) {
    if (!r) return;
    tell({ type: "bm", ids: bms() });
    if (!document.getElementById("off-list")) tell({ type: "here", url: location.pathname });
  });

  // ---- badge: bookmarks whose deadline is within 7 days ----
  var DL = null;
  function deadlines() {
    if (!DL) DL = fetch("/app-deadlines.json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
    return DL;
  }
  function today() {
    var d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function dueSoon(d) {
    var c = (d && d.c) || {}, t = today(), n = 0;
    bms().forEach(function (id) {
      var x = c[id];
      if (!x || !x[0]) return;
      var days = Math.round((Date.parse(x[0] + "T00:00:00Z") - t) / 864e5);
      if (days >= 0 && days <= 7) n++;
    });
    return n;
  }
  function badge() {
    if (!("setAppBadge" in nav)) return;
    if (!bms().length) { nav.clearAppBadge().catch(noop); return; }
    deadlines().then(function (d) {
      var n = dueSoon(d);
      (n ? nav.setAppBadge(n) : nav.clearAppBadge()).catch(noop);
    });
  }
  badge();

  // ---- push ----
  var ST = get("so-push", null);  // {on, remind, news, q, h (bookmarks sent)}
  function b64(bytes) {
    var raw = atob(bytes.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((bytes.length + 3) % 4));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function tz() { return -new Date().getTimezoneOffset(); }
  function api(path, body, keepalive) {
    return fetch("/api/push/" + path, { method: "POST", headers: { "content-type": "application/json" },
                                        body: JSON.stringify(body), keepalive: !!keepalive })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: "http_" + r.status }; }); })
      .catch(function () { return { ok: false, error: "network" }; });
  }
  function store(s) {
    ST = s; put("so-push", s);
    tell({ type: "push", s: s && s.on ? { key: s.key || KEY, bm: bms(), tz: tz(), remind: s.remind, news: s.news, q: s.q } : null });
  }
  function sub() { return REG ? REG.pushManager.getSubscription() : Promise.resolve(null); }
  // the bookmarks changed since they were last sent: send them (on leaving the page too)
  function syncBm(leaving) {
    if (!ST || !ST.on) return;
    var ids = bms(), h = ids.join(",");
    if (h === ST.h) return;
    sub().then(function (s) {
      if (!s) { store(null); return; }
      ST.h = h; store(ST);
      api("save", { sub: s.toJSON(), bm: ids, tz: tz() }, leaving);
    });
  }
  ready.then(function () { syncBm(false); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") syncBm(true); else badge();
  });
  window.addEventListener("pagehide", function () { syncBm(true); });
  // a bookmark button pressed (any list or card): send the change at once, not only when the page closes
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest(".bm, [data-bm], .bookmark") : null;
    if (t) setTimeout(function () { syncBm(false); badge(); }, 400);
  }, true);
  window.addEventListener("storage", function (e) { if (e.key === "saved-calls") { syncBm(false); badge(); } });

  function alertsQuery() {
    var u = document.getElementById("al-cal-url"), t = u ? u.textContent || "" : "";
    var i = t.indexOf("?");
    return i >= 0 ? t.slice(i + 1) : "";
  }
  function why() {
    if (!pushOk) {
      if (iOS && !standalone) return "On iPhone and iPad, notifications work in the app: tap Share, then Add to Home Screen, " +
        "open Still Open from the Home Screen and turn them on there (iOS 16.4 or later).";
      return "This browser cannot show notifications from websites.";
    }
    if (Notification.permission === "denied") return "Notifications are blocked for this site in the browser's settings. " +
      "Allow them there, then come back.";
    return "";
  }
  function block(box) {
    var mode = box.getAttribute("data-mode") || "alerts";
    var msg = el("p", "so-msg"); msg.setAttribute("role", "status");
    var say = function (t) { msg.textContent = t || ""; };
    box.replaceChildren();
    if (mode === "alerts") {
      box.appendChild(el("h2", "", "Notifications on this device"));
      box.appendChild(el("p", "", "Your phone or computer tells you when a new call fits the filters above, and " +
        "7 days and 1 day before the deadlines of your bookmarks. Nothing but this device's notification address is kept."));
    }
    var w = why();
    if (w) {
      box.appendChild(el("p", "muted so-why", w));
      box.hidden = false;
      return;
    }
    var on = !!(ST && ST.on);
    var row = el("div", "so-row"), news = null, rem = null;
    if (mode === "alerts") {
      var opts = el("div", "so-opts");
      var mk = function (text, val) {
        var l = el("label"), c = document.createElement("input");
        c.type = "checkbox"; c.checked = val;
        l.appendChild(c); l.appendChild(document.createTextNode(" " + text)); opts.appendChild(l);
        return c;
      };
      news = mk("New calls that fit these filters", on ? !!ST.news : true);
      rem = mk("Deadlines of my bookmarks", on ? !!ST.remind : true);
      box.appendChild(opts);
    } else {
      row.appendChild(el("span", "so-lead", on && ST.remind ? "Deadline reminders are on on this device." :
        "Get a notification 7 days and 1 day before each deadline."));
    }
    var b = function (text, primary) { var x = el("button", "pill" + (primary ? " so-primary" : ""), text); x.type = "button"; row.appendChild(x); return x; };
    var settings = function () {
      return mode === "alerts" ? { remind: rem.checked, news: news.checked, q: alertsQuery() }
                               : { remind: true, news: !!(ST && ST.news), q: ST ? ST.q || "" : "" };
    };
    var save = function (s) {
      var set = settings();
      say("Saving…");
      return api("save", { sub: s.toJSON(), bm: bms(), tz: tz(), remind: set.remind, news: set.news, q: set.q })
        .then(function (r) {
          if (!r.ok) { say(r.error === "not_configured" ? "Notifications are not available yet." : "Could not save. Try again later."); return false; }
          store({ on: 1, key: KEY, remind: set.remind, news: !!r.news, q: set.q, h: bms().join(",") });
          return true;
        });
    };
    if (!on) {
      var go = b(mode === "alerts" ? "Turn on notifications" : "Turn on reminders", true);
      go.addEventListener("click", function () {
        if (mode === "alerts" && !rem.checked && !news.checked) { say("Tick at least one of the two."); return; }
        if (!REG || !KEY) { say("One moment: the page is still loading. Try again."); return; }
        go.disabled = true;
        // subscribe() in the click itself: Safari asks for permission only from a tap
        var opt = { userVisibleOnly: true, applicationServerKey: b64(KEY) };
        REG.pushManager.subscribe(opt).catch(function (err) {  // a subscription made with other keys: replace it
          return sub().then(function (s) { if (!s) throw err; return s.unsubscribe().then(function () { return REG.pushManager.subscribe(opt); }); });
        }).then(save, function () {
          say(Notification.permission === "denied" ? why() : "Notifications were not turned on.");
          return false;
        }).then(function (done) {
          go.disabled = false;
          if (done) { block(box); box.querySelector(".so-msg").textContent = "Notifications are on. Send a test to see one."; }
        });
      });
    } else {
      if (mode === "alerts") {
        var upd = b("Save changes", true);
        upd.addEventListener("click", function () {
          if (!rem.checked && !news.checked) { say("Tick at least one, or turn notifications off."); return; }
          sub().then(function (s) { if (!s) { store(null); block(box); return; } save(s).then(function (okk) { if (okk) say("Saved."); }); });
        });
      }
      if (mode === "bm" && !ST.remind) {
        var addRem = b("Turn on reminders", true);
        addRem.addEventListener("click", function () {
          sub().then(function (s) { if (!s) { store(null); block(box); return; } save(s).then(function (okk) { if (okk) block(box); }); });
        });
      }
      var test = b("Send a test");
      test.addEventListener("click", function () {
        sub().then(function (s) {
          if (!s) { store(null); block(box); return; }
          say("Sending…");
          api("test", { sub: s.toJSON() }).then(function (r) {
            say(r.ok ? "Sent: it should arrive in a few seconds." : r.error === "too_soon" ? "One test a minute: try again shortly." :
                r.error === "not_found" ? "This device is not on the list any more: turn notifications on again." :
                "The notification service did not take it. Try again later.");
            if (r.error === "not_found" || r.error === "gone") { store(null); block(box); }
          });
        });
      });
      var off = b("Turn off");
      off.addEventListener("click", function () {
        sub().then(function (s) {
          var done = function () { store(null); block(box); say("Notifications are off on this device."); };
          if (!s) { done(); return; }
          api("remove", { sub: s.toJSON() }).then(function () { return s.unsubscribe().catch(noop); }).then(done);
        });
      });
    }
    box.appendChild(row);
    box.appendChild(msg);
    if (mode === "alerts" && on) box.appendChild(el("p", "muted so-hint", "Changed the filters above? Press Save changes to use them here too."));
    box.hidden = false;
  }
  var box = document.getElementById("so-push");
  if (box && /^https?:$/.test(location.protocol)) {
    var show = function () {
      fetch("/api/push/key").then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
        .then(function (k) {
          if (!k || !k.ok || !k.key) return;  // the Worker has no keys yet: no block
          KEY = k.key;
          if (ST && ST.on && ST.key && ST.key !== KEY) store(null);  // new keys: subscribe again
          if (ST && ST.on && !ST.key) { ST.key = KEY; put("so-push", ST); }
          ready.then(function () {
            if (!ST || !ST.on || !REG) { block(box); return; }
            sub().then(function (s) { if (!s) store(null); block(box); });
          });
        });
    };
    show();
  }

  // ---- Android's Share sheet: /guide?url=... or ?text=... ----
  var form = document.getElementById("ck-form"), input = document.getElementById("ck-url");
  if (form && input && location.search) {
    var q = new URLSearchParams(location.search);
    var sharedUrl = q.get("url") || "", m = /https?:\/\/[^\s<>"]+/.exec((q.get("text") || "") + " " + (q.get("title") || ""));
    if (!sharedUrl && m) sharedUrl = m[0];
    if (sharedUrl) {
      history.replaceState(null, "", location.pathname + location.hash);
      input.value = sharedUrl.replace(/[).,;]+$/, "");
      var box2 = document.getElementById("check");
      if (box2) box2.hidden = false;
      setTimeout(function () {
        if (box2 && box2.scrollIntoView) box2.scrollIntoView({ block: "start" });
        if (form.requestSubmit) form.requestSubmit(); else document.getElementById("ck-go").click();
      }, 150);
    }
  }

  // ---- Bookmarks opened from a "new calls" notification ----
  if (/[?&]new=1\b/.test(location.search) && document.getElementById("bm-list")) {
    var fix = function () {
      var n = document.querySelector("#bm-bar .vb-note");
      if (n) n.textContent = n.textContent.replace(/someone shared with you\.?/, "that fit your filters, new since the last notification.");
    };
    fix(); setTimeout(fix, 0);
  }

  // ---- the offline page: what is saved on this device ----
  var list = document.getElementById("off-list");
  if (list && window.caches) {
    caches.match("/__so/meta").then(function (r) { return r ? r.json() : {}; }).catch(function () { return {}; }).then(function (m) {
      var ks = Object.keys(m || {}).filter(function (k) { return k.indexOf(location.origin + "/") === 0 && !/\/offline$/.test(k); });
      var bm = ks.filter(function (k) { return m[k].bm; }), rec = ks.filter(function (k) { return !m[k].bm; });
      rec.sort(function (a, b) { return (m[b].at || 0) - (m[a].at || 0); });
      bm.sort(function (a, b) { return String(m[a].t).localeCompare(String(m[b].t)); });
      list.replaceChildren();
      var group = function (title, keys) {
        if (!keys.length) return;
        var sec = el("section", "bm-group"), h = el("h2", "bm-kind", title + " "), ul = el("ul", "off-ul");
        h.appendChild(el("span", "bm-n", String(keys.length)));
        sec.appendChild(h);
        keys.forEach(function (k) {
          var li = el("li"), a = el("a", "", m[k].t || k.slice(location.origin.length));
          a.href = k.slice(location.origin.length) || "/";
          li.appendChild(a); ul.appendChild(li);
        });
        sec.appendChild(ul); list.appendChild(sec);
      };
      group("Your bookmarks", bm);
      group("Opened recently", rec);
      if (!bm.length && !rec.length) list.appendChild(el("p", "bm-empty", "Nothing is saved on this device yet. Pages you open " +
        "and the calls you bookmark are kept here for the next time you are offline."));
    });
  }
})();
