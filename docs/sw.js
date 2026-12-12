/* Still Open service worker (11.12.2026). Made by build_site.py (WEBAPP_SW_JS). Same-origin GET only; /api/,
   calendars and feeds are never touched. Pages: network first (6 s, then the saved copy), saved copies offline. */
"use strict";
var V = "20b3690ea752";
var SHELL = "so-shell-" + V, TOP = "so-top", PAGES = "so-pages", BM = "so-bm", ASSETS = "so-assets", META = "so-meta";
var PRE = ["/offline", "/bookmarks", "/style.css", "/cards.js", "/app.js", "/app-deadlines.json", "/bookmark-kinds.json",
           "/icon-192.png", "/favicon.svg"];
var MAX_TOP = 12, MAX_PAGES = 40, MAX_ASSETS = 80, WAIT_MS = 6000;
var CALL = /^\/call-([0-9a-f]{12})(?:\.html)?$/;
var ASSET = /\.(?:css|js|png|svg|ico|woff2?)$|^\/(?:app-deadlines|bookmark-kinds)\.json$/;
function key(u) {
  u = new URL(u, self.location.origin);
  var p = u.pathname.replace(/\.html$/, "");
  if (p === "/index") p = "/";
  return u.origin + p;
}
function noop() {}
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) {
    return Promise.all(PRE.map(function (u) {
      return fetch(u).then(function (r) { if (r.ok && r.type === "basic") return c.put(key(u), r); }).catch(noop);
    }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return /^so-shell-/.test(k) && k !== SHELL; })
                         .map(function (k) { return caches.delete(k); }));
  }).then(function () {
    return self.registration.navigationPreload ? self.registration.navigationPreload.enable().catch(noop) : null;
  }).then(function () { return self.clients.claim(); }));
});
/* titles of the saved pages, for /offline: {key: {t: title, at: time}} */
function meta() {
  return caches.open(META).then(function (c) { return c.match("/__so/meta"); })
    .then(function (r) { return r ? r.json() : {}; }).catch(function () { return {}; });
}
var metaQ = Promise.resolve();
function setMeta(fn) {
  metaQ = metaQ.then(function () {
    return meta().then(function (m) {
      fn(m);
      return caches.open(META).then(function (c) {
        return c.put("/__so/meta", new Response(JSON.stringify(m), { headers: { "content-type": "application/json" } }));
      });
    });
  }).catch(noop);
  return metaQ;
}
function trim(name, max) {
  return caches.open(name).then(function (c) {
    return c.keys().then(function (ks) {
      var old = ks.slice(0, Math.max(0, ks.length - max));
      return Promise.all(old.map(function (r) { return c.delete(r); })).then(function () {
        return name === TOP || name === PAGES ? setMeta(function (m) {
          old.forEach(function (r) { if (m[r.url] && !m[r.url].bm) delete m[r.url]; });
        }) : null;
      });
    });
  });
}
function titleOf(html) {
  var m = /<title>([^<]*)<\/title>/i.exec(html || "");
  var t = m ? m[1].replace(/&amp;/g, "&").replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"')
                .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s*\|\s*Still Open\s*$/, "").trim() : "";
  return t || "Still Open";
}
/* put a page (a Response) into a cache; the most recent last (delete first so the order is the order of use) */
function keep(name, k, r, flag) {
  var copy = r.clone();
  return caches.open(name).then(function (c) {
    return c.delete(k).then(function () { return c.put(k, r); });
  }).then(function () { return copy.text(); }).then(function (h) {
    return setMeta(function (m) {
      var e = m[k] || {};
      e.t = titleOf(h); e.at = Date.now();
      if (flag) e.bm = 1;
      m[k] = e;
    });
  }).then(function () {
    return name === TOP ? trim(TOP, MAX_TOP) : name === PAGES ? trim(PAGES, MAX_PAGES) : null;
  }).catch(noop);
}
function cached(k) {
  return caches.match(k, { ignoreSearch: true }).then(function (r) { return r || null; });
}
function offlinePage() {
  return caches.open(SHELL).then(function (c) { return c.match(key("/offline")); }).then(function (r) {
    return r || new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>" +
      "<title>Offline | Still Open</title><p style='font:16px system-ui;padding:24px'>You are offline, and this page " +
      "is not saved on this device. <a href='/bookmarks'>Your bookmarks</a></p>",
      { headers: { "content-type": "text/html; charset=utf-8" } });
  });
}
function page(e, u) {
  var k = key(u.href), isCall = CALL.test(u.pathname);
  var net = Promise.resolve(e.preloadResponse).then(function (r) { return r || fetch(e.request); });
  var saved = net.then(function (r) {
    if (r && r.ok && r.type === "basic" && !r.redirected) {
      var copy = r.clone();
      e.waitUntil(caches.open(BM).then(function (c) { return c.match(k); }).then(function (inBm) {
        return inBm ? keep(BM, k, copy, true) : keep(isCall ? PAGES : TOP, k, copy, false);
      }));
    }
    return r;
  });
  // the network first; after WAIT_MS a saved copy if there is one; offline: the saved copy or /offline
  return new Promise(function (resolve) {
    var done = false;
    var give = function (r) { if (!done && r) { done = true; resolve(r); } };
    var t = setTimeout(function () { cached(k).then(give); }, WAIT_MS);
    saved.then(function (r) { clearTimeout(t); give(r); }, function () {
      clearTimeout(t);
      cached(k).then(function (r) { return r || offlinePage(); }).then(give);
    });
  });
}
/* the Bookmarks page fetches the call pages to show their cards */
function callFetch(e, u) {
  var k = key(u.href);
  return fetch(e.request).then(function (r) {
    if (r.ok && r.type === "basic") {
      var copy = r.clone();
      e.waitUntil(caches.open(BM).then(function (c) { return c.match(k); })
        .then(function (inBm) { if (inBm) return keep(BM, k, copy, true); }));
    }
    return r;
  }).catch(function () {
    return cached(k).then(function (r) { return r || Response.error(); });
  });
}
function asset(e, u) {
  var k = key(u.href);
  return fetch(e.request).then(function (r) {
    if (r.ok && r.type === "basic") {
      var copy = r.clone();
      e.waitUntil(caches.open(ASSETS).then(function (c) { return c.put(k, copy); })
        .then(function () { return trim(ASSETS, MAX_ASSETS); }).catch(noop));
    }
    return r;
  }).catch(function () {
    return cached(k).then(function (r) { return r || Response.error(); });
  });
}
self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  if (/^\/(?:api|calendar|feeds|__so)\//.test(u.pathname) || /\.(?:ics|xml|txt|csv|zip)$/.test(u.pathname)) return;
  if (req.mode === "navigate") { e.respondWith(page(e, u)); return; }
  if (CALL.test(u.pathname)) { e.respondWith(callFetch(e, u)); return; }
  if (ASSET.test(u.pathname)) { e.respondWith(asset(e, u)); return; }
});
/* messages of app.js: the bookmark ids (keep their pages), the page now open (keep it), the push settings */
function syncBm(ids) {
  var want = {};
  ids.forEach(function (id) { if (/^[0-9a-f]{12}$/.test(id)) want[key("/call-" + id)] = id; });
  return caches.open(BM).then(function (c) {
    return c.keys().then(function (ks) {
      var have = {};
      var drops = ks.filter(function (r) { have[r.url] = 1; return !want[r.url]; });
      return Promise.all(drops.map(function (r) { return c.delete(r); })).then(function () {
        return setMeta(function (m) { drops.forEach(function (r) { delete m[r.url]; }); });
      }).then(function () {
        var need = Object.keys(want).filter(function (k) { return !have[k]; }).slice(0, 300);
        var i = 0;
        var next = function () {  // one at a time: a phone on a slow line is not flooded
          if (i >= need.length) return null;
          var k = need[i++];
          return fetch(k).then(function (r) { if (r.ok && r.type === "basic") return keep(BM, k, r, true); })
            .catch(noop).then(next);
        };
        return next();
      });
    });
  });
}
self.addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.type === "bm" && Array.isArray(d.ids)) e.waitUntil(syncBm(d.ids.map(String)));
  else if (d.type === "here" && typeof d.url === "string") {
    var u = new URL(d.url, self.location.origin);
    if (u.origin !== self.location.origin) return;
    var k = key(u.href);
    e.waitUntil(cached(k).then(function (r) {
      if (r) return;
      return fetch(k).then(function (r2) {
        if (r2.ok && r2.type === "basic") return keep(CALL.test(u.pathname) ? PAGES : TOP, k, r2, false);
      });
    }).catch(noop));
  } else if (d.type === "push") {
    e.waitUntil(caches.open(META).then(function (c) {
      return d.s ? c.put("/__so/push", new Response(JSON.stringify(d.s))) : c.delete("/__so/push");
    }).catch(noop));
  }
});
/* ---- push (worker/push.js) ---- */
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
  var jobs = [self.registration.showNotification(d.title || "Still Open", {
    body: d.body || "", tag: d.tag || "so", data: { url: d.url || "/bookmarks" },
    icon: "/icon-192.png", lang: "en"
  })];
  if (typeof d.badge === "number" && self.navigator && self.navigator.setAppBadge)
    jobs.push(d.badge > 0 ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge());
  e.waitUntil(Promise.all(jobs.map(function (p) { return Promise.resolve(p).catch(noop); })));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin);
  if (url.origin !== self.location.origin) url = new URL("/", self.location.origin);
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    var c = list.filter(function (w) { return new URL(w.url).origin === self.location.origin; })[0];
    if (c && c.navigate) return c.focus().then(function (w) { return (w || c).navigate(url.href); }).catch(function () {
      return self.clients.openWindow(url.href);
    });
    return self.clients.openWindow(url.href);
  }));
});
/* the browser renewed the subscription: send the new one with the same settings */
self.addEventListener("pushsubscriptionchange", function (e) {
  e.waitUntil(caches.open(META).then(function (c) { return c.match("/__so/push"); })
    .then(function (r) { return r ? r.json() : null; }).then(function (s) {
      if (!s || !s.key) return;
      var raw = atob(s.key.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.key.length + 3) % 4));
      var k = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) k[i] = raw.charCodeAt(i);
      var sub = e.newSubscription ? Promise.resolve(e.newSubscription)
        : self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
      return sub.then(function (ns) {
        var post = function (path, body) {
          return fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        };
        var old = e.oldSubscription ? post("/api/push/remove", { sub: e.oldSubscription.toJSON() }).catch(noop) : null;
        return Promise.resolve(old).then(function () {
          return post("/api/push/save", { sub: ns.toJSON(), bm: s.bm || [], tz: s.tz || 0, remind: !!s.remind,
                                          news: !!s.news, q: s.q || null });
        });
      });
    }).catch(noop));
});
