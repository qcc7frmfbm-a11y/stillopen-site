/* Still Open: on every page (11.12.2026, Dan 20:52). For the calls a visitor bookmarked or tracks on /bookmarks:
   a note when the dates of one of them changed on Still Open (deadline moved or extended, event dates changed, the
   call gone), and the status (Submitted, Accepted...) on the cards of tracked calls. Reads only this browser's
   storage: saved-calls (bookmarks), so-tracker (statuses); keeps so-trk-seen (the dates as first seen, which the
   tracker updates when the visitor marks a change as seen) and so-trk-ack (the note closed). trk-dl.json: id ->
   "deadline|event start", fetched once per site build, only when something is bookmarked or tracked. The tracker
   (tracker.js) applies the same rules, so the note and its "What changed" box count the same calls. */
(function () {
  var me = document.currentScript, src = me && me.getAttribute("data-d");
  var ID = /^[0-9a-f]{12}$/, ext = /[.]html$/.test(location.pathname) ? ".html" : "";
  var onTracker = !!document.querySelector("main.bm-page");
  var LIVE = { planning: 1, submitted: 1, review: 1, revise: 1, accepted: 1 };
  var NAME = { submitted: "Submitted", review: "Under review", revise: "Revise & resubmit", accepted: "Accepted",
               rejected: "Not accepted", withdrawn: "Withdrawn" };
  function get(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } }
  function put(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var B = [].concat(get("saved-calls", []) || []).map(String).filter(function (x) { return ID.test(x); });
  var T = get("so-tracker", null), items = T && T.items && typeof T.items === "object" ? T.items : {};

  /* the status on the cards of tracked calls (planning is what a bookmark already says) */
  var st = {};
  Object.keys(items).forEach(function (id) { var s = items[id] && items[id].s; if (ID.test(id) && NAME[s] && !items[id].ar) st[id] = s; });  /* not the archive */
  if (Object.keys(st).length) {
    var mark = function () {
      Object.keys(st).forEach(function (id) {
        var a = document.getElementById("c-" + id);
        if (!a || a.getAttribute("data-trk") === st[id] || !/\bentry\b/.test(a.className)) return;
        var body = a.querySelector(".body") || a, old = body.querySelector(".trk-badge");
        if (old) old.remove();
        var b = document.createElement("a");
        b.className = "trk-badge st-" + st[id]; b.textContent = NAME[st[id]];
        b.href = "bookmarks" + ext; b.title = "Your status of this call (Applications on the Bookmarks page)";
        body.insertBefore(b, body.firstChild);
        a.setAttribute("data-trk", st[id]);
      });
    };
    var queued = false;
    var later = function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; mark(); }); };
    mark();
    if (window.MutationObserver) new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
  }

  /* the calls whose dates to watch: bookmarked, or tracked and not rejected or withdrawn */
  var ids = B.slice();
  Object.keys(items).forEach(function (id) { if (ID.test(id) && ids.indexOf(id) < 0 && LIVE[items[id].s || "planning"] && !items[id].ar) ids.push(id); });
  ids = ids.filter(function (id) { return !(items[id] && items[id].s && !LIVE[items[id].s]); });
  if (!ids.length || !src || !window.fetch) return;
  fetch(src, { cache: "force-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (D) {
    var seen = get("so-trk-seen", {}) || {}, ch = [], dirty = false, t = new Date();
    var today = t.getFullYear() + "-" + ("0" + (t.getMonth() + 1)).slice(-2) + "-" + ("0" + t.getDate()).slice(-2);  /* local, as the tracker */
    ids.forEach(function (id) {
      var cur = Object.prototype.hasOwnProperty.call(D, id) ? D[id] : null, was = seen[id];
      if (was == null) { if (cur != null) { seen[id] = cur; dirty = true; } return; }
      if (cur === was) return;
      if (cur == null) {  /* gone from the site: calls leave it when their deadline passes, so only before that */
        if (was === "gone" || !(String(was).split("|")[0] >= today)) return;
      }
      ch.push(id + "=" + cur);
    });
    if (dirty) put("so-trk-seen", seen);
    if (!ch.length || onTracker) return;
    var sig = ch.sort().join(";");
    if (get("so-trk-ack", "") === sig) return;
    var box = document.createElement("div");
    box.className = "trk-note"; box.setAttribute("role", "status");
    var p = document.createElement("span");
    p.textContent = ch.length === 1 ? "The dates of one of your saved calls changed on Still Open. "
      : "The dates of " + ch.length + " of your saved calls changed on Still Open. ";
    var a = document.createElement("a");
    a.href = "bookmarks" + ext + "#changes"; a.textContent = "See what changed";
    var x = document.createElement("button");
    x.type = "button"; x.className = "trk-x"; x.setAttribute("aria-label", "Close"); x.textContent = "×";
    x.addEventListener("click", function () { put("so-trk-ack", sig); box.remove(); });
    a.addEventListener("click", function () { put("so-trk-ack", sig); });
    p.appendChild(a); box.appendChild(p); box.appendChild(x);
    document.body.appendChild(box);
  }).catch(function () {});
})();
