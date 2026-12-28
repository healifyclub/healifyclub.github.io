/* Listify (my/ideas/). App id myideas, storage prefix rg-myideas-.
   Existing account rows stay on app myideas in database ron, table userdata. Keys stay items and history.
   Union merge, and a large deletion asks before any upload.
   Reads time out after 15s. Uploads get 60s, then a visible cutoff and a growing backoff.
   «טען מהענן» replaces only this device, after a -bak copy, and never writes to the cloud.
   A confirmed file restore first saves the current lists as a version, then loads the file and syncs it as a deliberate overwrite. The file's own stamps stay as they are.
   Search filters and highlights the view only. It does not write, delete, or reorder lists or items.
   Listify (my/ideas/, formerly "Checklist") — private, per-user, synced through RGAccount.
   Model: { v: 1, seeded: true, items: { <id>: { id, sec, text, note?, done, order, created, at, deleted?, seed?, mark?, files? } } }
     files is optional metadata only: [{ id, name, size, mime, at }]. The bytes stay in Appwrite Storage, private to this user.
     mark is "ok" (✓) or "no" (✕). One field, so the two marks replace each other; tapping the same mark again clears it.
     Since v8 every list is the same kind (title, short note, נבחר, free drag order). Records from older versions may still carry
     status / progress / prev / due / kind: they are kept untouched and only read to work out "selected" (see isSel).
     sec = which category the item belongs to: one of the built-in ids ("ideas" | "tasks" | "goals") or a custom category id.
   Categories (since Listify): stored in the SAME items map as records { id: "c:<cat>", type: "cat", cat, name?, kind, pos, gone?, created, at }
     kind = "idea" | "task" | "goal" (which item features the category has). The three built-in categories exist without a record
     until they are renamed, moved or deleted (gone: 1 hides one; it is not a tombstone, so it is never pruned and never comes back).
     Old data needs no rewrite: old items already point at "ideas" / "tasks" / "goals". Old app versions ignore the category records
     (they have no "sec") but keep and sync them, because they merge every valid record.
   Grouping categories: a category holds several lists. Stored as records { id: "b:<id>", type: "box", box, name, pos, gone?, created, at }
     in the same items map, so they sync with the lists. A list record may carry box: "<id>". No box (or a box the record does not know)
     means the default category «כללי». Renaming it stores the new name on record id "b:" (type "box", no box field) inside this same items map.
     Reordering stores pos on each box record and on that same "b:" record for «כללי». No record still means «כללי» stays first. It is not a new storage key and does not move lists.
     Older builds skip it. Delete stays blocked while it is the only category or still has lists.
     Old app versions ignore type "box" (no "sec", not type "cat") and keep the extra box field on a list
     when they copy the record, so existing lists need no rewrite. Deleting a category clears that field and hides the box record. It does not delete lists.
     goals: progress 0-100 (100 = achieved), prev = progress before it was marked achieved.
   Merge: per item id and per field (see merge below); deletions are tombstones (deleted: true), pruned after 30 days.
   Offline-first: kept in localStorage per user (rg-myideas-v1:<user id>) and merged into the account copy on every sync.
   The first checklist item is added once, on the first successful sync of an account whose list was never seeded. */
(function () {
  "use strict";
  var APP = "publistify", KEY = "items", POLL_MS = 10000, TOMB_MS = 30 * 24 * 3600 * 1000;
  var BUILD = (typeof RG_MYIDEAS_CACHE === "string" && (RG_MYIDEAS_CACHE.indexOf("pub-myideas-") === 0 || RG_MYIDEAS_CACHE.indexOf("rg-myideas-") === 0)) ? RG_MYIDEAS_CACHE : "";
  function paintBuild() { var el = document.getElementById("build"); if (el && BUILD) el.textContent = BUILD.indexOf("pub-") === 0 ? BUILD.slice(4) : (BUILD.indexOf("rg-") === 0 ? BUILD.slice(3) : BUILD); }
  paintBuild();
  function paintLegal() {
    var pack = window.RGMY_STRINGS || {}, lang = "he";
    try { if (window.RGMy && typeof RGMy.lang === "function") lang = RGMy.lang() === "en" ? "en" : "he"; else if (document.documentElement.lang === "en") lang = "en"; } catch (e) {}
    var dict = pack[lang] || pack.he || {};
    var note = document.querySelector(".privnote");
    if (note) {
      var lock = note.querySelector("svg.rg-lock");
      var txt = note.querySelector(".privtxt");
      if (!txt) { txt = document.createElement("span"); txt.className = "privtxt"; txt.setAttribute("data-i18n", "privNote"); if (lock && lock.nextSibling) note.insertBefore(txt, lock.nextSibling); else note.appendChild(txt); }
      txt.textContent = dict.privNote || "";
      if (lock && note.firstChild !== lock) note.insertBefore(lock, note.firstChild);
    }
    var foot = document.querySelector("footer");
    if (foot) foot.textContent = dict.footerCopy || "";
    var home = document.getElementById("app-home"); if (home && dict.homeBtn) { home.title = dict.homeBtn; home.setAttribute("aria-label", dict.homeBtn); }
    var menuBtn = document.getElementById("menu-btn"); if (menuBtn && dict.menuBtn) { menuBtn.title = dict.menuBtn; menuBtn.setAttribute("aria-label", dict.menuBtn); }
  }
  paintLegal();
  var SECTIONS = [
    { id: "ideas", tab: "tabIdeas", kind: "idea", pos: 0 },
    { id: "tasks", tab: "tabTasks", kind: "task", pos: 1 },
    { id: "goals", tab: "tabGoals", kind: "goal", pos: 2 }
  ];
  var KINDS = ["task", "idea", "goal"]; // old category kinds: still read and kept in the records, but every list now works the same
  var A = window.RGAccount, M = window.RGMy, t = M.t;
  var uid = null, items = {}, seeded = false, pending = false, busy = false, again = false, offline = false, lastT = 0, soonT = 0;
  var editing = null, rendering = false, fileBusy = {};
  var tab = lsGet("rg-myideas-tab-cur") || lsGet("rg-myideas-tab") || "ideas", doneOpen = {};
  /* 3 list pickers (the owner 31.10): each list record may carry grp 2 or 3; no grp = picker 1, so old data stays in picker 1.
     menuG = the picker whose menu is open; the last list chosen in each picker is kept on this device. */
  /* the owner 31.10 (later): pickers 2 and 3 removed – only picker 1 remains. Every list shows in it whatever its grp,
     and mergeGroups() below clears any grp 2/3 once (synced), so no list is ever hidden or lost. */
  var GROUPS = [1], menuG = 1;
  function gOf(c) { return 1; }
  function gTabKey(g) { return g === 1 ? "rg-myideas-tab" : "rg-myideas-tab-g" + g; }
  var drag = null, idrag = null, needRender = false, noClick = false;

  function $(id) { return document.getElementById(id); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function jparse(s, d) { try { var v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; } }
  function cacheKey(id) { return "rg-myideas-v1:" + id; }
  function now() { lastT = Math.max(Date.now(), lastT + 1); return lastT; }
  function newId() { return now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function clean(s, n) { return String(s || "").replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n); }
  /* Notes are stored whole. cleanNote() does not slice. The field stops new typing at NOTE_MAX. */
  var NOTE_MAX = 7000;
  function cleanNote(s) { return String(s || "").replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------- local cache ---------- */
  function loadLocal() {
    var c = uid ? jparse(lsGet(cacheKey(uid)), null) : null;
    if (uid && (!c || !c.pending)) {
      var bak = jparse(lsGet(cacheKey(uid) + "-signout"), null);
      if (bak && bak.pending && bak.items && typeof bak.items === "object") {
        c = { items: bak.items, pending: true, seeded: !!bak.seeded };
        lsSet(cacheKey(uid), JSON.stringify(c));
      }
    }
    items = (c && c.items && typeof c.items === "object") ? c.items : {}; pending = !!(c && c.pending); seeded = !!(c && c.seeded); snap = stamp(items, null);
  }
  var snap = {};
  /* Current lists live in rg-myideas-v1:<user>. Quota recovery may drop history and backups. It never removes that key. */
  function currentCacheKey() { return uid ? cacheKey(uid) : ""; }
  function keptKey(id) { return "rg-myideas-upgrade-kept:" + id; }
  function preupgradeHeld() { return !!(uid && lsGet(keptKey(uid)) !== "1"); }
  /* Copy of the lists already stored for this user. Writes the rolling backup only, never the current cache key.
     Kept until one successful sync, including when a later cap drops older backup rows. */
  function keepPreupgrade() {
    var cur, snapItems, l, i, has;
    if (!uid || !preupgradeHeld()) return;
    cur = jparse(lsGet(cacheKey(uid)), null);
    snapItems = (cur && cur.items && typeof cur.items === "object") ? cur.items : {};
    l = jparse(lsGet(bakKey(uid)), []);
    if (!Array.isArray(l)) l = [];
    has = false;
    for (i = 0; i < l.length; i++) if (l[i] && l[i].preupgrade) has = true;
    if (!has) l.push({ t: Date.now(), items: snapItems, preupgrade: 1, reason: "before-v58" });
    try { localStorage.setItem(bakKey(uid), JSON.stringify(l)); } catch (e) {}
  }
  function pruneFootprint() {
    var SS = window.RGSyncStatus, b, next;
    if (history.length > 1) history = history.slice(-1);
    if (!uid) return;
    try {
      var packed = SS && SS.packHistory ? SS.packHistory(history) : history.slice(-1);
      var body = SS && SS.historyEnvelope ? SS.historyEnvelope(packed) : { fmt: 2, snaps: packed };
      localStorage.setItem(histKey(), JSON.stringify(body));
    }
    catch (e) { try { localStorage.removeItem(histKey()); } catch (e2) {} }
    b = jparse(lsGet(bakKey(uid)), []);
    if (Array.isArray(b) && b.length) {
      next = SS && SS.capBackups ? SS.capBackups(b, 1, SS.BAK_BYTES, preupgradeHeld()) : b.slice(-1);
      try { localStorage.setItem(bakKey(uid), JSON.stringify(next)); }
      catch (e3) {
        try {
          var held = [];
          if (preupgradeHeld()) { for (var hi = 0; hi < b.length; hi++) if (b[hi] && b[hi].preupgrade) held.push(b[hi]); }
          if (held.length) localStorage.setItem(bakKey(uid), JSON.stringify(held));
          else localStorage.removeItem(bakKey(uid));
        } catch (e4) {}
      }
    }
    try { localStorage.removeItem(basePrevKey(uid)); } catch (e5) {}
    try { localStorage.removeItem(ownKey()); } catch (e6) {}
    try { localStorage.removeItem(cacheKey(uid) + "-signout"); } catch (e7) {}
    try { localStorage.removeItem("rg-myideas-grp1-bak:" + uid); } catch (e8) {}
  }
  function writeLocal(key, json) {
    var cur = currentCacheKey();
    try { localStorage.setItem(key, json); return true; }
    catch (e) {
      pruneFootprint();
      try { localStorage.setItem(key, json); return true; }
      catch (e2) {
        if (cur && key !== cur) { try { localStorage.removeItem(key); } catch (e3) {} }
        return false;
      }
    }
  }
  function saveLocal() {
    snap = stamp(items, snap);
    if (!uid) return;
    writeLocal(cacheKey(uid), JSON.stringify({ items: items, pending: pending, seeded: seeded }));
  }
  window.addEventListener("storage", function (e) { if (uid && e.key === cacheKey(uid)) { loadLocal(); render(); } });

  /* ---------- merge (per field, since Oct 2026) ----------
     Every item may carry "_f": { <field>: <ms of the last edit of that field> }, written by stamp() on every local save.
     Two live copies of the same item are merged field by field: each field takes the value with the newer edit time,
     so edits of different fields on two devices are both kept, and for the same field the latest edit wins.
     Fallbacks (old data / older app versions that do not know "_f"): a field without its own time uses the item's "at";
     a copy whose "at" is newer than all its "_f" times was edited by an older app version, so all its fields count as of "at"
     (the old "newer item wins" rule, nothing worse than before). A field missing on one side with no time there never beats a value.
     Deletions (tombstones { id, deleted: true, at }) keep the old rule: the newer "at" wins. */
  var FM_META = { id: 1, at: 1, _f: 1 };
  function newer(a, b) {
    if (!a) return b; if (!b) return a;
    if ((a.at || 0) !== (b.at || 0)) return (a.at || 0) > (b.at || 0) ? a : b;
    if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b; // same instant: deletion wins
    return JSON.stringify(a) >= JSON.stringify(b) ? a : b;     // deterministic on every device
  }
  // "_f"["~"] = the item's "at" when this app version last wrote it; a newer "at" means an older app version edited it since
  function fmOld(x) { var s = x._f; return !!(s && typeof s === "object" && typeof s["~"] === "number" && x.at > s["~"]); }
  function fmTime(x, f, old) {
    var s = x._f && typeof x._f === "object" ? x._f : null, has = Object.prototype.hasOwnProperty.call(x, f);
    if (old) return (has || (s && f in s)) ? x.at : -1;
    if (s && typeof s[f] === "number") return s[f];
    return has ? x.at : -1;
  }
  function fmPlain(x) { var o = {}, l = Object.keys(x).filter(function (k) { return !FM_META[k]; }).sort(); l.forEach(function (k) { o[k] = x[k]; }); return JSON.stringify(o); }
  function mergeItem(a, b) {
    if (window.RGSyncStatus && RGSyncStatus.mergeRecords) return RGSyncStatus.mergeRecords(a, b);
    if (JSON.stringify(a) === JSON.stringify(b)) return a;
    if (a.deleted || b.deleted) return newer(a, b);
    var oa = fmOld(a), ob = fmOld(b), keys = {}, o = { id: a.id }, F = {}, f, i, l, ta, tb, src, va, vb;
    [a, b, a._f || {}, b._f || {}].forEach(function (m) { for (var k in m) if (!FM_META[k] && k !== "~") keys[k] = 1; });
    l = Object.keys(keys).sort();
    for (i = 0; i < l.length; i++) {
      f = l[i]; ta = fmTime(a, f, oa); tb = fmTime(b, f, ob);
      if (ta !== tb) src = ta > tb ? a : b;
      else { va = JSON.stringify(a[f]); vb = JSON.stringify(b[f]); src = vb === undefined ? a : va === undefined ? b : va >= vb ? a : b; }
      if (Object.prototype.hasOwnProperty.call(src, f)) o[f] = src[f];
      if (Math.max(ta, tb) >= 0) F[f] = Math.max(ta, tb);
    }
    o.at = Math.max(a.at, b.at);
    // a result that differs from both copies gets a newer "at", so older app versions (whole item, newer "at" wins) adopt it too
    if (fmPlain(o) !== fmPlain(a) && fmPlain(o) !== fmPlain(b)) o.at++;
    F["~"] = o.at; o._f = F;
    return o;
  }
  function valid(x) { return x && typeof x === "object" && typeof x.id === "string" && typeof x.at === "number"; }
  function merge(a, b) {
    var out = {}, cut = Date.now() - TOMB_MS, k;
    for (k in a) if (valid(a[k])) out[k] = a[k];
    for (k in b) if (valid(b[k])) out[k] = out[k] ? mergeItem(out[k], b[k]) : b[k];
    for (k in out) if (out[k].deleted && out[k].at < cut) delete out[k];
    return out;
  }
  /* stamp(map, snap): for every item that changed since "snap" (the map as last saved / merged), record the edit time ("at")
     of each field that changed (or was removed) in its "_f". Items are copied, never changed in place. Returns the new snap. */
  function stamp(m, snap) {
    var k, x, p, ch, f, keys, F, y;
    for (k in m) {
      x = m[k]; p = snap && snap[k];
      if (x === p || !valid(x) || x.deleted || !p || !valid(p) || p.deleted) continue;
      keys = {}; ch = [];
      for (f in x) if (!FM_META[f]) keys[f] = 1; for (f in p) if (!FM_META[f]) keys[f] = 1;
      for (f in keys) if (JSON.stringify(x[f]) !== JSON.stringify(p[f])) ch.push(f);
      if (!ch.length) continue;
      F = {}; var base = x._f && typeof x._f === "object" ? x._f : null;
      if (base && !fmOld(x)) for (f in base) F[f] = base[f]; else for (f in p) if (!FM_META[f]) F[f] = p.at;
      ch.forEach(function (f) { F[f] = x.at; }); F["~"] = x.at;
      y = {}; for (f in x) y[f] = x[f]; y._f = F; m[k] = y;
    }
    var s = {}; for (k in m) s[k] = m[k]; return s;
  }
  function same(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b); if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) { var y = b[ka[i]]; if (!y || JSON.stringify(a[ka[i]]) !== JSON.stringify(y)) return false; }
    return true;
  }
  function live(sec) { var r = []; for (var k in items) { var x = items[k]; if (!x.deleted && x.sec === sec) r.push(x); } return r; }

  /* ---------- categories ---------- */
  function catRec(cid) { var r = items["c:" + cid]; return r && !r.deleted && r.type === "cat" ? r : null; }
  function cats() {
    var map = {}, out = [], k, c;
    SECTIONS.forEach(function (s) { map[s.id] = { cat: s.id, kind: s.kind, pos: s.pos, created: 0, def: s.tab }; });
    for (k in items) { var r = items[k]; if (r.deleted || r.type !== "cat" || typeof r.cat !== "string") continue;
      var b = map[r.cat] || { cat: r.cat }; map[r.cat] = { cat: r.cat, kind: KINDS.indexOf(r.kind) >= 0 ? r.kind : (b.kind || "task"), pos: typeof r.pos === "number" ? r.pos : (b.pos || 0),
        created: r.created || 0, name: r.name, gone: r.gone, def: b.def, grp: r.grp }; }
    for (k in map) { c = map[k]; if (!c.gone) out.push(c); }
    return out.sort(function (a, b) { return (a.pos - b.pos) || (a.created - b.created) || (a.cat < b.cat ? -1 : 1); });
  }
  function catsG(g) { return cats().filter(function (c) { return gOf(c) === g; }); }
  function gTab(g) { var l = catsG(g), s = lsGet(gTabKey(g)); if (g === gOf(catOf(tab)) && l.some(function (c) { return c.cat === tab; })) return tab; return l.some(function (c) { return c.cat === s; }) ? s : (l.length ? l[0].cat : ""); }
  function catName(c) { return c.name || (c.def ? t(c.def) : "…"); }
  function catOf(cid) { var l = cats(); for (var i = 0; i < l.length; i++) if (l[i].cat === cid) return l[i]; return null; }
  function upCat(cid, patch) {
    var r = catRec(cid), y = {}, k, d = SECTIONS.filter(function (s) { return s.id === cid; })[0];
    if (r) for (k in r) y[k] = r[k];
    else { var c = catOf(cid) || {}; y = { id: "c:" + cid, type: "cat", cat: cid, kind: c.kind || (d && d.kind) || "task", pos: typeof c.pos === "number" ? c.pos : 0, created: c.created || 0 }; }
    for (k in patch) { if (patch[k] === "" || patch[k] == null) delete y[k]; else y[k] = patch[k]; }
    y.at = now();
    if (patch && Object.prototype.hasOwnProperty.call(patch, "gone") && window.RGSyncStatus && RGSyncStatus.noteGone) y = RGSyncStatus.noteGone(y, y.at, !!y.gone);
    put(y);
  }
  function hiddenByName(name) {
    var k, x, n = clean(name, 40);
    for (k in items) {
      x = items[k];
      if (x && !x.deleted && x.type === "cat" && x.gone && clean(x.name || "", 40) === n) return x.cat;
    }
    return "";
  }
  function showCat(cid) { upCat(cid, { gone: null }); }
  function addCat(name, kind, g) {
    name = clean(name, 40); if (!name) return null;
    var again = hiddenByName(name);
    if (again) { showCat(again); return again; }
    var l = cats(), id = newId(), at = now(), pos = l.reduce(function (m, c) { return Math.max(m, c.pos); }, -1) + 1;
    var rec = { id: "c:" + id, type: "cat", cat: id, name: name, kind: KINDS.indexOf(kind) >= 0 ? kind : "task", pos: pos, created: at, at: at };
    if (curBox()) rec.box = curBox();
    if (window.RGSyncStatus && RGSyncStatus.noteGone) rec = RGSyncStatus.noteGone(rec, at, false);
    put(rec);
    return id;
  }
  function setOrder(ids) { ids.forEach(function (cid, n) { var c = catOf(cid); if (c && c.pos !== n) upCat(cid, { pos: n }); }); }
  function delCat(cid) {
    live(cid).forEach(function (x) { del(x.id); });
    upCat(cid, { gone: 1 });
  }

  /* ---------- grouping categories (type "box"), above the lists. «כללי» is the absence of a box field.
     Renaming it stores the new name on record id "b:" (type "box", no box field) and does not move lists.
     Reordering writes pos on each box record, and on "b:" for «כללי», inside the items map. No new key.
     Older builds skip that record. Delete stays blocked while it is the only category or still has lists. ---------- */
  var boxTab = lsGet("rg-myideas-box") || "";
  function boxRec(bid) { var r = items["b:" + bid]; return r && !r.deleted && r.type === "box" && typeof r.box === "string" ? r : null; }
  function boxes() {
    var out = [], k, r;
    for (k in items) {
      r = items[k];
      if (!r || r.deleted || r.gone || r.type !== "box" || typeof r.box !== "string") continue;
      out.push({ box: r.box, name: r.name || "…", pos: typeof r.pos === "number" ? r.pos : 0, created: r.created || 0 });
    }
    return out.sort(function (a, b) { return (a.pos - b.pos) || (a.created - b.created) || (a.box < b.box ? -1 : 1); });
  }
  function curBox() {
    if (boxTab) {
      var r = boxRec(boxTab);
      if (!r || r.gone) { boxTab = ""; lsSet("rg-myideas-box", ""); }
    }
    if (!boxTab && defaultHidden()) {
      var fb = boxes()[0];
      boxTab = fb ? fb.box : "";
      if (boxTab) lsSet("rg-myideas-box", boxTab);
    }
    return boxTab || "";
  }
  function listBoxId(c) {
    var r = c && catRec(c.cat), id = r && typeof r.box === "string" ? r.box : "";
    if (!id) return "";
    var b = boxRec(id);
    return b && !b.gone ? id : "";
  }
  /* Same order as the list menu for one category: cats() is already sorted, then filtered to that box. */
  function listsInBox(bid) {
    var id = bid || "";
    return cats().filter(function (c) { return listBoxId(c) === id; });
  }
  function listsNow() { return listsInBox(curBox()); }
  function upBox(bid, patch) {
    var r = boxRec(bid), y = {}, k;
    if (!r) return;
    for (k in r) y[k] = r[k];
    for (k in patch) { if (patch[k] === "" || patch[k] == null) delete y[k]; else y[k] = patch[k]; }
    y.at = now();
    if (patch && Object.prototype.hasOwnProperty.call(patch, "gone") && window.RGSyncStatus && RGSyncStatus.noteGone) y = RGSyncStatus.noteGone(y, y.at, !!y.gone);
    put(y);
  }
  function hiddenBoxByName(name) {
    var k, x, n = clean(name, 40);
    for (k in items) {
      x = items[k];
      if (x && !x.deleted && x.type === "box" && x.gone && typeof x.box === "string" && x.box && clean(x.name || "", 40) === n) return x.box;
    }
    return "";
  }
  function addBox(name) {
    name = clean(name, 40); if (!name) return null;
    var again = hiddenBoxByName(name);
    if (again) { upBox(again, { gone: null }); return again; }
    var l = boxViews(), id = newId(), at = now(), pos = l.reduce(function (m, b) { return Math.max(m, b.pos); }, -1) + 1;
    put({ id: "b:" + id, type: "box", box: id, name: name, pos: pos, created: at, at: at });
    return id;
  }
  /* The default category's name and order live inside the items map (id "b:"), not in a new storage key.
     No record means pos -1, so «כללי» stays first until someone reorders it. */
  var DEFAULT_BOX_ID = "b:";
  function defaultRec() {
    var r = items[DEFAULT_BOX_ID];
    return r && !r.deleted && r.type === "box" && !r.box ? r : null;
  }
  function defaultBoxName() {
    var r = defaultRec(), n = r && clean(r.name || "", 40);
    return n || t("boxDefault");
  }
  function defaultLists() { return cats().filter(function (c) { return !listBoxId(c); }); }
  function defaultHidden() {
    var r = defaultRec();
    if (!r || !r.gone) return false;
    if (!boxes().length) return false;
    if (defaultLists().length) return false;
    return true;
  }
  function writeDefault(patch) {
    var r = defaultRec(), y = {}, k, at = now();
    if (r) { for (k in r) y[k] = r[k]; }
    else { y.id = DEFAULT_BOX_ID; y.type = "box"; y.pos = -1; y.created = at; }
    for (k in patch) { if (patch[k] === "" || patch[k] == null) delete y[k]; else y[k] = patch[k]; }
    delete y.box;
    y.id = DEFAULT_BOX_ID;
    y.type = "box";
    y.at = at;
    if (patch && Object.prototype.hasOwnProperty.call(patch, "gone") && window.RGSyncStatus && RGSyncStatus.noteGone) y = RGSyncStatus.noteGone(y, at, !!patch.gone);
    put(y);
  }
  function saveDefaultName(name) { name = clean(name, 40); if (!name) return; writeDefault({ name: name, gone: null }); }
  function showDefault() { if (defaultRec() && defaultRec().gone) writeDefault({ gone: null }); }
  function hideDefault() { writeDefault({ name: defaultBoxName(), gone: 1 }); }
  function delBox(bid) {
    if (!bid || !boxRec(bid)) return;
    var back = false;
    cats().forEach(function (c) { if (listBoxId(c) === bid) { upCat(c.cat, { box: null }); back = true; } });
    if (back) showDefault();
    upBox(bid, { gone: 1 });
    if (boxTab === bid) { boxTab = ""; lsSet("rg-myideas-box", ""); }
  }
  function orderWithin(ids) {
    var all = cats().map(function (c) { return c.cat; }), set = {}, queue = ids.slice(), next;
    ids.forEach(function (id) { set[id] = 1; });
    next = all.map(function (id) { return set[id] ? queue.shift() : id; });
    ids.forEach(function (id) { if (all.indexOf(id) < 0) next.push(id); });
    setOrder(next);
  }
  /* Visible categories in saved order. «כללי» is id "" and, with no record, pos -1 (first). */
  function boxViews() {
    var out = [];
    if (!defaultHidden()) {
      var dr = defaultRec();
      out.push({ id: "", name: defaultBoxName(), pos: dr && typeof dr.pos === "number" ? dr.pos : -1, created: (dr && dr.created) || 0 });
    }
    boxes().forEach(function (b) { out.push({ id: b.box, name: b.name, pos: typeof b.pos === "number" ? b.pos : 0, created: b.created || 0 }); });
    return out.sort(function (a, b) {
      if (a.pos !== b.pos) return a.pos - b.pos;
      if (a.created !== b.created) return a.created - b.created;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }
  function setBoxOrder(ids) {
    ids.forEach(function (id, n) {
      if (!id) {
        var dr = defaultRec(), curp = dr && typeof dr.pos === "number" ? dr.pos : -1;
        if (curp !== n) writeDefault({ pos: n });
        return;
      }
      var r = boxRec(id);
      if (r && r.pos !== n) upBox(id, { pos: n });
    });
  }
  function curTab() {
    var l = listsNow();
    if (l.some(function (c) { return c.cat === tab; })) return tab;
    if (!l.length) return "";
    tab = l[0].cat;
    lsSet("rg-myideas-tab-cur", tab);
    lsSet(gTabKey(1), tab);
    return tab;
  }

  /* ---------- safety net (same as Purchasify) ----------
     Before every cloud write, the cloud copy that is about to be replaced is kept on this device (last BAK_N versions):
     rg-myideas-bak:<user id> = [{ t, items }, ...]. A write that would suddenly remove most of the lists / items is blocked
     (the cloud copy stays as it was) unless the owner just deleted a whole list himself. */
  var BAK_N = 5, bulkOk = 0, overwriteOk = 0, failN = 0, syncErr = "", holdBlocked = false, blockedCloud = null, fileGen = 0;
  var retryT = 0, nextTry = 0, uploadCut = false, loadingCloud = false, history = [], histT = 0, histBusy = false, histAgain = false, histOpen = 0, restoreDoc = null, quietRestore = false;
  function bakKey(id) { return "rg-myideas-bak:" + id; }
  function backup(cl) {
    if (!uid || !Object.keys(cl).length) return;
    var l = jparse(lsGet(bakKey(uid)), []); if (!Array.isArray(l)) l = [];
    var last = l[l.length - 1];
    if (last && same(last.items || {}, cl)) return; // same as the newest backup
    l.push({ t: Date.now(), items: cl });
    if (window.RGSyncStatus && RGSyncStatus.capBackups) l = RGSyncStatus.capBackups(l, BAK_N, RGSyncStatus.BAK_BYTES, preupgradeHeld());
    else { while (l.length > BAK_N) l.shift(); }
    writeLocal(bakKey(uid), JSON.stringify(l));
  }
  function liveCount(m) { var n = 0; for (var k in m) { var x = m[k]; if (x && !x.deleted && !x.gone) n++; } return n; }
  function tooManyGone(next, cloud) {
    if (Date.now() < bulkOk) return false;
    var before = liveCount(cloud), gone = before - liveCount(next);
    return before >= 4 && gone >= 3 && gone * 2 > before;
  }

  /* ---------- sync ----------
     When tooManyGone blocks a cloud write, the question stays on screen until it is answered.
     כן, העלי לענן uses the same 60s bulkOk window as deleting a whole list and uploads.
     לא, שחזרי מחיקות puts cloud items back, keeps newer local edits and additions, then syncs.
     Nothing in this path deletes on its own. A sync that is still held does not count as synced. */
  function statusFlags() {
    return { maySync: !!(uid && uid !== "guest" && A), uid: uid, blocked: holdBlocked, bulkUntil: bulkOk, err: syncErr, onLine: typeof navigator === "undefined" || navigator.onLine !== false, failN: failN, pending: pending, busy: busy, offline: offline, uploadCut: uploadCut };
  }
  function confirmBlocked() {
    if (window.RGSyncStatus) RGSyncStatus.closeDeletion();
    overwriteOk = Date.now() + ((window.RGSyncStatus && RGSyncStatus.BULK_MS) || 60000);
    bulkOk = overwriteOk;
    holdBlocked = false; syncErr = ""; offline = false; sync();
  }
  /* "Keep the cloud" (השאר את הענן): this device adopts the cloud copy that raised the question,
     like "load from cloud". The device copy from before is kept in version history and in the -bak key.
     The cloud is only read here, never written. cloudAdopt = the adopted cloud copy; while the device copy still
     equals it (apart from this app's own visibility stamps), nothing is uploaded. cloudAnswered = "<cloud $updatedAt>|<reason>"
     of the question that was answered, so the same question about the same cloud version is not asked again. */
  var cloudAdopt = null, cloudAnswered = "", holdReason = "";
  function adoptKey(id) { return "rg-myideas-cloudadopt:" + id; }
  function answeredKey(id) { return "rg-myideas-cloudanswered:" + id; }
  function cloudVersion() { var SS = window.RGSyncStatus; return (SS && SS.cloudUpdatedAt) || ""; }
  function plainCopy(m) {
    var o = {}, k, x, f, y;
    for (k in (m || {})) {
      x = m[k];
      if (!x || typeof x !== "object") { o[k] = x; continue; }
      y = {}; for (f in x) if (f !== "_f" && f !== "at") y[f] = x[f];
      o[k] = y;
    }
    return stable(o);
  }
  function stable(v) {
    if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ":" + stable(v[k]); }).join(",") + "}";
    return JSON.stringify(v);
  }
  function restoreBlocked() {
    var SS = window.RGSyncStatus, cloud = blockedCloud, before;
    if (SS) SS.closeDeletion();
    if (!cloud || typeof cloud !== "object" || !Object.keys(cloud).length) {
      /* No cloud copy to adopt: keep the old behaviour rather than replace the device copy with nothing. */
      rememberSnap(true);
      if (SS && blockedCloud) items = SS.restoreLive(items, blockedCloud);
      snap = stamp(items, null);
      holdBlocked = false; blockedCloud = null; pending = true; syncErr = ""; offline = false;
      saveLocal(); render(); sync();
      return;
    }
    before = items;
    rememberSnap(true);
    if (uid) {
      try { localStorage.setItem(cacheKey(uid) + ((SS && SS.BAK_SUFFIX) || "-bak"), JSON.stringify({ t: Date.now(), items: before, pending: pending, seeded: seeded, why: "keep-cloud" })); } catch (e) {}
      if (SS && SS.pushHistory) { history = SS.pushHistory(history, before, Date.now(), true); saveHistory(); }
    }
    items = JSON.parse(JSON.stringify(cloud));
    snap = stamp(items, null);
    cloudAdopt = items;
    cloudAnswered = cloudVersion() + "|" + (holdReason || "");
    if (uid) { writeLocal(adoptKey(uid), JSON.stringify(cloudAdopt)); if (cloudVersion()) lsSet(answeredKey(uid), cloudAnswered); }
    holdBlocked = false; blockedCloud = null; pending = false; syncErr = ""; offline = false;
    saveLocal(); render();
    sync();
  }
  function lastSyncKey(id) { return (window.RGSyncStatus && RGSyncStatus.LAST_PREFIX || "rg-myideas-lastsync:") + id; }
  function markLastSync() {
    if (!uid) return;
    lsSet(lastSyncKey(uid), String(Date.now()));
    paintLastSync();
    rememberSnap(false);
    lsSet(keptKey(uid), "1");
  }
  function paintLastSync() {
    var el = $("lastsync"), cl = $("cloudat"), SS = window.RGSyncStatus;
    if (!uid || uid === "guest" || !A) {
      if (el) el.textContent = "";
      if (cl) cl.textContent = "";
      paintConflict();
      paintBuild();
      return;
    }
    var ms = parseInt(lsGet(lastSyncKey(uid)) || "", 10);
    if (el) el.textContent = ms && SS ? t("lastSync").replace("{t}", SS.formatSyncTime(ms)) : "";
    if (cl) {
      var cms = SS && SS.cloudUpdatedAt ? Date.parse(SS.cloudUpdatedAt) : NaN;
      cl.textContent = cms && SS ? t("cloudAt").replace("{t}", SS.formatSyncTime(cms)) : "";
    }
    paintConflict();
    paintBuild();
  }
  function paintConflict() {
    var msg = uid ? (lsGet("rg-myideas-conflict:" + uid) || "") : "";
    var el = $("conflict"), line = $("clash");
    if (el) el.textContent = msg;
    if (line) line.textContent = msg;
  }
  function keepConflict(local, cloud, fights) {
    var SS = window.RGSyncStatus;
    if (!SS || !uid || !fights || !fights.length) return;
    var snap = SS.clashSnap(local, cloud, fights, Date.now());
    history = SS.rememberClash(history, snap);
    saveHistory();
    lsSet("rg-myideas-conflict:" + uid, t("clashNote"));
    paintConflict();
    scheduleHistoryPush();
  }
  function baseKey(id) { return "rg-myideas-base:" + id; }
  function basePrevKey(id) { return "rg-myideas-base-prev:" + id; }
  function saveAgreed(doc) {
    if (!uid) return;
    var cur = lsGet(baseKey(uid));
    if (cur) lsSet(basePrevKey(uid), cur);
    writeLocal(baseKey(uid), JSON.stringify(doc));
  }
  function ownKey() { return "rg-myideas-own:" + (uid || ""); }
  function rememberOwn(doc) {
    if (!uid || !doc) return;
    var own = jparse(lsGet(ownKey()), {}), k, x, f, list, val;
    if (!own || typeof own !== "object") own = {};
    for (k in doc) {
      x = doc[k];
      if (!x || x.deleted || x.type === "meta") continue;
      if (!own[k]) own[k] = {};
      for (f in x) {
        if (f === "id" || f === "at" || f === "_f") continue;
        list = own[k][f] || [];
        val = JSON.stringify(x[f]);
        if (!list.length || list[list.length - 1] !== val) list.push(val);
        var cap = val.length > 400 ? 2 : 4;
        if (list.length > cap) list = list.slice(-cap);
        own[k][f] = list;
      }
    }
    var ownJson = JSON.stringify(own);
    if (ownJson.length > 256 * 1024) {
      for (k in own) for (f in own[k]) if (own[k][f] && own[k][f].length) own[k][f] = own[k][f].slice(-1);
      ownJson = JSON.stringify(own);
    }
    writeLocal(ownKey(), ownJson);
  }
  function ownValues(key, field, localText) {
    var own = jparse(lsGet(ownKey()), {}), list = (own[key] && own[key][field]) || [], i, out = [];
    for (i = 0; i < list.length; i++) { try { out.push(JSON.parse(list[i])); } catch (e) { out.push(list[i]); } }
    out.push(localText);
    return out;
  }
  function clearClashNotice() {
    if (uid) lsSet("rg-myideas-conflict:" + uid, null);
    paintConflict();
  }
  function armQuietRestore() {
    quietRestore = true;
    clearClashNotice();
  }
  function noteIncomingClash(snaps) {
    var i, seen, found = false;
    if (quietRestore || !uid || !snaps) return;
    seen = jparse(lsGet("rg-myideas-clash-seen:" + uid), {});
    if (!seen || typeof seen !== "object") seen = {};
    for (i = 0; i < snaps.length; i++) {
      if (snaps[i] && snaps[i].clash && !seen[snaps[i].id]) { seen[snaps[i].id] = 1; found = true; }
    }
    if (!found) return;
    lsSet("rg-myideas-clash-seen:" + uid, JSON.stringify(seen));
    lsSet("rg-myideas-conflict:" + uid, t("clashNote"));
    paintConflict();
  }
  function armBackoff(n) {
    var ms = (window.RGSyncStatus && RGSyncStatus.backoffMs(n)) || 2000;
    nextTry = Date.now() + ms;
    clearTimeout(retryT);
    retryT = setTimeout(function () { nextTry = 0; if (uid) sync(); }, ms);
  }
  function paintStatusWord(s, text) {
    while (s.firstChild) s.removeChild(s.firstChild);
    var span = document.createElement("span");
    span.className = "status-txt";
    span.textContent = text || "";
    s.appendChild(span);
  }
  function paintSyncedStatus(s) {
    var mark, span;
    while (s.firstChild) s.removeChild(s.firstChild);
    mark = document.createElement("span");
    mark.className = "syncmark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = "✓";
    span = document.createElement("span");
    span.className = "status-txt";
    span.textContent = t("synced").replace(/^✓\s*/, "");
    s.appendChild(mark);
    s.appendChild(span);
  }
  function setStatus() {
    paintLastSync();
    var s = $("status"), SS = window.RGSyncStatus, flags, k, show;
    if (!s) { maybeUpdateReload(); return; }
    flags = statusFlags();
    k = SS ? SS.kind(flags) : ((!uid || uid === "guest" || !A) ? "localOnly" : offline ? "offline" : busy ? "saving" : pending ? "waiting" : "synced");
    show = (k === "saving" && pending && !busy) ? "waiting" : k;
    if (show === "synced") { s.className = "status ok"; paintSyncedStatus(s); }
    else if (show === "saving") { s.className = "status save"; paintStatusWord(s, t("saving")); }
    else if (show === "waiting") { s.className = "status wait"; paintStatusWord(s, t("waiting")); }
    else if (show === "localOnly") { s.className = "status local"; paintStatusWord(s, t("localOnly")); }
    else if (SS) SS.fillStatus(s, k, k ? t(k) : "");
    else { s.className = "status" + (k === "offline" ? " off" : ""); paintStatusWord(s, t(k)); }
    if (k === "blocked" || holdBlocked) { if (SS) SS.ensureDeletion({ onYes: restoreBlocked, onNo: confirmBlocked }); }
    else if (SS) SS.closeDeletion();
    maybeUpdateReload();
  }
  var updateReady = false;
  function updateBlocked() { return !updateReady || !!(pending || editing || busy || holdBlocked); }
  function maybeUpdateReload() {
    var u = window.RGSbxUpdate;
    if (!u || !u.waiting || updateBlocked()) return;
    u.waiting = false;
    location.reload();
  }
  function markUpdateReady() {
    updateReady = true;
    maybeUpdateReload();
  }
  window.RGSbxUpdate = {
    blocked: updateBlocked,
    waiting: !!window.RGSbxUpdateWait
  };
  function sync() {
    if (APP !== "myideas") return Promise.resolve();
    if (!uid || !A) return Promise.resolve();
    if (nextTry && Date.now() < nextTry) return Promise.resolve();
    if (busy) { again = true; return Promise.resolve(); }
    busy = true; again = false; setStatus();
    var who = uid, sent = null, blocked = false, phase = "read", SS = window.RGSyncStatus, gen = fileGen, hadClash = false, roundRestore = false;
    return A.get(APP, KEY).then(function (cloud) {
      if (who !== uid || gen !== fileGen) return;
      var cl = (cloud && cloud.items && typeof cloud.items === "object") ? cloud.items : {};
      var cloudSeeded = !!(cloud && cloud.seeded);
      snap = stamp(items, snap);
      var dirty = false, restoring = !!restoreDoc;
      roundRestore = restoring;
      if (!restoring && !quietRestore && same(items, cl) && !jparse(lsGet(baseKey(who)), null)) saveAgreed(items);
      if (!restoring && !quietRestore && SS && SS.fieldConflicts) {
        var fought = SS.fieldConflicts(items, cl, jparse(lsGet(baseKey(who)), null), jparse(lsGet(basePrevKey(who)), null));
        if (SS.sameDeviceEdits) fought = fought.filter(function (f) { return !SS.sameDeviceEdits(f.localText, f.cloudText, ownValues(f.key, f.field, f.localText)); });
        if (fought.length) { hadClash = true; keepConflict(items, cl, fought); }
      }
      if (restoring && SS && SS.adoptRestore) {
        items = SS.adoptRestore(restoreDoc, cl, now(), items);
        dirty = true;
        if (SS.sparseRestore && SS.sparseRestore(items, cl)) overwriteOk = 0;
        else overwriteOk = Date.now() + (SS.BULK_MS || 60000);
      } else if (SS && SS.assertVisible && SS.assertVisible(items, now())) dirty = true;
      var merged = restoring ? items : merge(items, cl);
      if (!same(merged, items)) dirty = true;
      items = merged; snap = stamp(items, null);
      if (!seeded && !cloudSeeded) {
        /* public copy: do not pre-seed items */
        dirty = true;
      }
      seeded = true;
      if (mergeGroups()) dirty = true;
      if (uid && !cloudAdopt) { var savedAdopt = jparse(lsGet(adoptKey(uid)), null); if (savedAdopt && typeof savedAdopt === "object") cloudAdopt = savedAdopt; }
      if (uid && !cloudAnswered) cloudAnswered = lsGet(answeredKey(uid)) || "";
      var adoptedSame = false;
      if (cloudAdopt) {
        if (!restoring && plainCopy(items) === plainCopy(cloudAdopt) && plainCopy(cl) === plainCopy(cloudAdopt)) adoptedSame = true;
        else { cloudAdopt = null; if (uid) lsSet(adoptKey(uid), null); } /* the device or the cloud moved on: normal sync rules apply again */
      }
      var cloudAt = SS && SS.cloudUpdatedAt ? (Date.parse(SS.cloudUpdatedAt) || 0) : 0;
      var lastOk = parseInt(lsGet(lastSyncKey(who)) || "", 10) || 0;
      var report = SS ? SS.dropReport(items, cl) : null;
      var decision = SS ? SS.needsConfirm(report, { now: Date.now(), lastSync: lastOk, cloudUpdated: cloudAt, overwriteUntil: overwriteOk, differs: !same(items, cl) }) : { hold: tooManyGone(items, cl) };
      if (adoptedSame) decision = { hold: false, reason: "" };
      else if (decision.hold && cloudAnswered && decision.reason === "stale" && cloudAnswered === cloudVersion() + "|stale") decision = { hold: false, reason: "", answered: true };
      if (!(cloudSeeded && same(items, cl)) && decision.hold) {
        blocked = true; holdBlocked = true; pending = true; phase = "held"; blockedCloud = cl; holdReason = decision.reason || "";
      }
      if (dirty || blocked) { saveLocal(); render(); }
      if (blocked) {
        try { console.warn("Listify: a write that removes most items was blocked; the cloud copy is untouched"); } catch (e) {}
        return;
      }
      if (adoptedSame || (cloudSeeded && same(items, cl))) { phase = "same"; return; } /* adoptedSame keeps cloudAdopt: later polls must not upload the stamp-only difference either */
      holdBlocked = false;
      if (SS) SS.closeDeletion();
      backup(cl);
      sent = items;
      phase = "upload";
      return A.set(APP, KEY, { v: 1, seeded: true, items: items });
    }).then(function () {
      if (who !== uid || gen !== fileGen) return;
      var sentSame = !sent || sent === items;
      var next = SS ? SS.applySuccess(null, { blocked: blocked, sentSame: sentSame }) : { holdBlocked: blocked, clearPending: !blocked && sentSame, again: !blocked && !sentSame };
      offline = false; syncErr = ""; failN = 0; holdBlocked = !!next.holdBlocked;
      if (!blocked) { uploadCut = false; nextTry = 0; clearTimeout(retryT); }
      if (blocked) return; // keep pending: the cloud copy stays as it was, and this round does not count as synced
      if (roundRestore && (phase === "upload" || phase === "same")) restoreDoc = null;
      if (quietRestore && phase === "same") quietRestore = false;
      if (!hadClash && phase === "same") saveAgreed(items);
      else if (hadClash) saveAgreed(items);
      else if (!hadClash && phase === "upload" && sent) { saveAgreed(sent); rememberOwn(sent); }
      if (next.clearPending) { pending = false; saveLocal(); } else if (next.again) again = true;
      if (SS && SS.shouldStampSync({
        downloaded: true,
        uploaded: phase === "upload",
        nothingToUpload: phase === "same",
        blocked: false,
        failed: false,
        pendingLeft: !next.clearPending
      })) markLastSync();
      pullHistory();
    }, function (e) {
      if (who !== uid || gen !== fileGen) return;
      if (e && (e.code === "signed_out" || e.type === "signed_out")) { offline = false; syncErr = ""; uploadCut = false; return; }
      var onLine = typeof navigator === "undefined" || navigator.onLine !== false;
      var next = SS ? SS.applyFailure({ failN: failN }, e, onLine) : { offline: true, syncErr: "", failN: failN };
      offline = next.offline; syncErr = next.syncErr; failN = next.failN;
      var cls = SS ? SS.classifyError(e) : "";
      if (cls === "timeout") {
        if (phase === "upload") uploadCut = true;
        armBackoff(failN);
      }
    }).then(function () {
      busy = false; setStatus();
      if (again && who === uid) { again = false; sync(); }
    });
  }
  function cloudLoadUsed() { return !!(uid && lsGet("rg-myideas-loadcloud:" + uid) === "1"); }
  function injectLoadBtn() {
    var existing = document.querySelector("[data-a=loadcloud]");
    if (!uid || cloudLoadUsed()) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    var dlg = document.querySelector(".rgacc-dlg");
    if (!dlg || dlg.querySelector("[data-a=loadcloud]")) return;
    var exp = dlg.querySelector('[data-a="export"]');
    if (!exp) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "rgacc-sec";
    b.setAttribute("data-a", "loadcloud");
    b.textContent = t("loadCloud");
    exp.insertAdjacentElement("afterend", b);
  }
  /* One explicit replace of this device's copy. get() only. The previous local copy is the -bak key. */
  function loadFromCloud() {
    var SS = window.RGSyncStatus;
    if (SS) SS.closeLoadAsk();
    if (!uid || !A || !SS || loadingCloud) return Promise.resolve();
    loadingCloud = true;
    var who = uid;
    return SS.loadCloudCopy({
      local: items,
      get: function () { return A.get(APP, KEY); },
      set: function () { var err = new Error("load from cloud must not write"); err.code = "cloud_write"; throw err; },
      saveBak: function (snapLocal) {
        localStorage.setItem(cacheKey(who) + (SS.BAK_SUFFIX || "-bak"), JSON.stringify({ t: Date.now(), items: snapLocal, pending: pending, seeded: seeded }));
      }
    }).then(function (res) {
      loadingCloud = false;
      if (who !== uid || !res || res.wrote) return;
      items = res.items || {};
      seeded = !!(res.seeded || seeded);
      pending = false;
      holdBlocked = false;
      blockedCloud = null;
      uploadCut = false;
      snap = stamp(items, null);
      saveLocal();
      lsSet("rg-myideas-loadcloud:" + who, "1");
      if (SS.shouldStampSync({ downloaded: true, uploaded: false, nothingToUpload: true, blocked: false, failed: false, pendingLeft: false })) markLastSync();
      render();
      injectLoadBtn();
    }, function () {
      loadingCloud = false;
      setStatus();
    });
  }
  function syncSoon() { clearTimeout(soonT); soonT = setTimeout(sync, 250); }
  function changed() { pending = true; rememberOwn(items); saveLocal(); render(); syncSoon(); clearTimeout(histT); histT = setTimeout(function () { rememberSnap(false); }, 1500); }
  /* history2 is the only key this version writes. The previous key stays byte-for-byte
     so a device still on the old reader keeps its own history. fmt 2 marks the envelope. */
  var HIST_CLOUD = "history2", HIST_CLOUD_OLD = "history";
  function histKey() { return "rg-myideas-hist2:" + (uid || ""); }
  function histLegacyKey() { return "rg-myideas-hist:" + (uid || ""); }
  function loadHistory() {
    var SS = window.RGSyncStatus, raw2, legacyRaw;
    if (!uid || !SS) { history = []; return; }
    raw2 = lsGet(histKey());
    if (raw2 != null) {
      history = SS.readHistory ? SS.readHistory(jparse(raw2, null)) : [];
      return;
    }
    legacyRaw = lsGet(histLegacyKey());
    if (legacyRaw == null) { history = []; return; }
    history = SS.readLegacyHistory ? SS.readLegacyHistory(jparse(legacyRaw, null)) : [];
    saveHistory();
  }
  function saveHistory() {
    if (!uid) return;
    var SS = window.RGSyncStatus;
    var packed = SS && SS.packHistory ? SS.packHistory(history) : history;
    if (SS && SS.expandHistory) history = SS.expandHistory(packed);
    writeLocal(histKey(), JSON.stringify(SS && SS.historyEnvelope ? SS.historyEnvelope(packed) : packed));
  }
  var histPushT = 0, histSent = "";
  function scheduleHistoryPush() {
    clearTimeout(histPushT);
    histPushT = setTimeout(function () { pushHistoryCloud(); }, 1200);
  }
  function rememberSnap(force) {
    var SS = window.RGSyncStatus, n, id;
    if (!uid || !SS) return;
    n = history.length;
    id = n ? history[n - 1].id : "";
    history = SS.pushHistory(history, items, Date.now(), !!force);
    if (history.length === n && (!history.length || history[history.length - 1].id === id)) return;
    saveHistory();
    scheduleHistoryPush();
  }
  function pullHistory(done) {
    var SS = window.RGSyncStatus;
    if (!uid || !A || !SS) { if (done) done(); return; }
    A.get(APP, HIST_CLOUD).then(function (cloud) {
      if (!uid) return null;
      if (cloud) return cloud;
      return A.get(APP, HIST_CLOUD_OLD);
    }).then(function (cloud) {
      if (uid && cloud) {
        history = SS.mergeHistory(history, cloud, SS.HIST_MAX).snaps;
        saveHistory();
        noteIncomingClash(history);
      }
      if (done) done();
    }, function () { if (done) done(); });
  }
  function pushHistoryCloud() {
    var SS = window.RGSyncStatus;
    clearTimeout(histPushT);
    if (!uid || !A || !SS) return;
    if (histBusy) { histAgain = true; return; }
    histBusy = true;
    histAgain = false;
    A.get(APP, HIST_CLOUD).then(function (cloud) {
      if (!uid) return null;
      if (cloud) return cloud;
      return A.get(APP, HIST_CLOUD_OLD);
    }).then(function (cloud) {
      if (!uid) return;
      if (cloud && cloud.fmt != null && cloud.fmt !== SS.HIST_FMT) return;
      history = SS.mergeHistory(history, cloud, SS.HIST_MAX).snaps;
      saveHistory();
      noteIncomingClash(history);
      var payload = SS.cloudHistoryPayload(history);
      var body = JSON.stringify(payload);
      if (body === histSent) return;
      histSent = body;
      return A.set(APP, HIST_CLOUD, payload);
    }).then(function () {
      histBusy = false;
      if (histAgain) { histAgain = false; scheduleHistoryPush(); }
    }, function () {
      histBusy = false;
      histSent = "";
      if (histAgain) { histAgain = false; scheduleHistoryPush(); }
    });
  }
  function hiddenCats() {
    var out = [], k, x;
    for (k in items) {
      x = items[k];
      if (x && !x.deleted && x.type === "cat" && x.gone) out.push(x);
    }
    return out.sort(function (a, b) { return (a.name || a.cat || "").localeCompare(b.name || b.cat || "", "he"); });
  }
  function downloadSnap(snap) {
    var SS = window.RGSyncStatus, file = SS ? SS.historyFile(snap) : snap;
    var blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    var stamp = SS ? SS.formatSyncTime(snap.t || 0).replace(/[^\d]/g, "") : String(snap.t || 0);
    a.href = URL.createObjectURL(blob);
    a.download = "listify-" + stamp + ".json";
    document.body.appendChild(a);
    a.click();
    a.parentNode.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 1000);
  }
  function restoreVersion(id) {
    var SS = window.RGSyncStatus, before;
    if (!SS || !SS.planRestore) { toast(t("historyFail")); return; }
    var plan = SS.planRestore(history, items, id, Date.now());
    if (!plan.found || !plan.items) { toast(t("historyFail")); return; }
    before = items;
    history = plan.history;
    saveHistory();
    armQuietRestore();
    restoreDoc = plan.items;
    items = SS.adoptRestore ? SS.adoptRestore(restoreDoc, {}, Date.now(), before) : plan.items;
    snap = stamp(items, null);
    pending = true;
    if (SS.sparseRestore && SS.sparseRestore(items, before)) overwriteOk = 0;
    else overwriteOk = Date.now() + (SS.BULK_MS || 60000);
    holdBlocked = false;
    blockedCloud = null;
    saveLocal();
    closeSheet();
    render();
    sync();
    pushHistoryCloud();
  }
  function openHistory(fromPull) {
    var SS = window.RGSyncStatus;
    if (!SS) return;
    if (!fromPull) {
      var token = ++histOpen;
      pullHistory(function () {
        if (token !== histOpen || !$("sheet")) return;
        openHistory(true);
      });
    }
    var rows = history.slice().sort(function (a, b) { return b.t - a.t; });
    var html = '<div class="ehead"><h3>' + esc(t("history")) + '</h3><button type="button" class="btn" data-s="x">' + esc(t("historyBack")) + "</button></div>";
    if (!rows.length) html += '<p class="mnote">' + esc(t("historyEmpty")) + "</p>";
    else html += rows.map(function (s) {
      var when = esc(SS.formatSyncTime(s.t));
      var meta = esc(t("historyCounts").replace("{l}", String(s.lists)).replace("{n}", String(s.items)));
      if (s.label) meta = when + " · " + meta;
      return '<div class="hrow"><div class="histwhen">' + (s.label ? esc(s.label) : when) + '</div><p class="histmeta">' + meta + '</p><div class="row"><button type="button" class="btn pri" data-s="r:' + esc(s.id) + '">' + esc(t("historyRestore")) + '</button><button type="button" class="btn" data-s="d:' + esc(s.id) + '">' + esc(t("historyDownload")) + "</button></div></div>";
    }).join("");
    var hid = hiddenCats();
    if (hid.length) {
      html += '<h3>' + esc(t("historyHidden")) + "</h3>";
      html += hid.map(function (c) {
        return '<div class="hrow"><div class="histwhen">' + esc(c.name || c.cat) + '</div><div class="row"><button type="button" class="btn pri" data-s="h:' + esc(c.cat) + '">' + esc(t("historyShow")) + "</button></div></div>";
      }).join("");
    }
    var w = sheet(html, function (a) {
      if (a === "x") { closeSheet(); return; }
      if (a.indexOf("d:") === 0) {
        var id = a.slice(2), i, snap = null;
        for (i = 0; i < history.length; i++) if (history[i].id === id) snap = history[i];
        if (snap) downloadSnap(snap);
        return;
      }
      if (a.indexOf("r:") === 0) { restoreVersion(a.slice(2)); return; }
      if (a.indexOf("h:") === 0) { showCat(a.slice(2)); closeSheet(); changed(); }
    }, { immediate: true });
    if (w) w.style.zIndex = "10001";
  }

  setInterval(function () { if (uid && document.visibilityState === "visible" && !editing) sync(); }, POLL_MS);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") sync(); });
  window.addEventListener("online", function () { offline = false; nextTry = 0; clearTimeout(retryT); if (uid) sync(); });
  window.addEventListener("offline", function () { offline = true; syncErr = ""; setStatus(); });

  /* ---------- actions (every change makes a new copy of the item, so "items" identity changes too) ----------
     Since the "one kind of list" change every category looks and behaves the same: title, short note, נבחר (selected), free order.
     Old fields stay in the records untouched (harmless): status / progress / prev / due from the old idea / goal / date features.
     Old data is read like this: an item is selected when "done" says so; an old idea / goal without "done" is selected when it
     was "done" / achieved (status "done" or progress 100). Order: "order" when it has one, else the creation time. */
  function put(x) { var c = {}; for (var k in items) c[k] = items[k]; c[x.id] = x; items = c; }
  function upd(id, patch) {
    var x = items[id]; if (!x || x.deleted) return; var y = {}, k;
    for (k in x) y[k] = x[k]; for (k in patch) { if (patch[k] === "" || patch[k] == null) delete y[k]; else y[k] = patch[k]; }
    y.at = now(); put(y);
  }
  function del(id) { if (items[id]) put({ id: id, deleted: true, at: now() }); }
  function label(x) { return x.seed ? t("seedTask") : x.text; } // the first item follows the language until it is edited
  function prog(x) { var v = Math.round(+x.progress || 0); return v < 0 ? 0 : v > 100 ? 100 : v; }
  function isSel(x) { return typeof x.done === "boolean" ? x.done : (x.status === "done" || prog(x) >= 100); }
  function byOrder(a, b) {
    var ao = typeof a.order === "number", bo = typeof b.order === "number";
    if (ao && bo && a.order !== b.order) return a.order - b.order;
    if (ao !== bo) return ao ? -1 : 1;
    return ((a.created || 0) - (b.created || 0)) || (a.id < b.id ? -1 : 1);
  }
  function openIn(sec) { return live(sec).filter(function (x) { return !isSel(x); }).sort(byOrder); }
  /* order inside "נבחר": "dord" (set when a selected item is dragged with ☰, like Purchasify); an item without it (just selected) goes to the bottom */
  function dordOf(x) { return typeof x.dord === "number" && isFinite(x.dord) ? x.dord : Infinity; }
  function selIn(sec) { return live(sec).filter(isSel).sort(function (a, b) { var p = dordOf(a), q = dordOf(b); return p !== q ? (p < q ? -1 : 1) : ((a.at || 0) - (b.at || 0)); }); } // the order (☰ drag), last selected at the very bottom
  function setItemOrder(ids, f) { f = f || "order"; ids.forEach(function (id, n) { var x = items[id], p = {}; p[f] = n + 1; if (x && !x.deleted && x[f] !== n + 1) upd(id, p); }); }
  function nextOrder(sec) { // give every item in the list a number first (old items may have none), then one less for the new item (top of the list)
    var l = live(sec).sort(byOrder);
    if (l.some(function (x) { return typeof x.order !== "number"; })) setItemOrder(l.map(function (x) { return x.id; }));
    return live(sec).reduce(function (m, y) { return Math.min(m, typeof y.order === "number" ? y.order : 1); }, 1) - 1; // one less than the smallest: a new item goes to the TOP (the owner, 2026-10-30)
  }
  function add(sec, text, note, price) {
    text = clean(text, 200); if (!text) return;
    var o = nextOrder(sec), id = newId(), at = now(), x = { id: id, sec: sec, text: text, done: false, order: o, created: at, at: at };
    note = cleanNote(note); if (note) x.note = note;
    if (typeof price === "number" && isFinite(price)) x.price = price;
    put(x);
  }
  function toggleSel(id) { var x = items[id]; if (x && !x.deleted) upd(id, { done: !isSel(x), dord: null }); } // dord reset: lands at the bottom of "נבחר"
  /* move one item to another category (list); it keeps its selected state and goes to the top of that list */
  function moveItem(id, cid) {
    var x = items[id]; if (!x || x.deleted || x.sec === cid || !catOf(cid)) return false;
    upd(id, { sec: cid, done: isSel(x), order: nextOrder(cid), dord: null }); return true;
  }

  /* ---------- prices (same as Purchasify): optional, in ₪, stored on the item as a number "price"; a list shows the ₪ column and
     the total when its category record has price: 1 (set by the import, or with ₪ in the list editor) or any item has a price ---------- */
  function parsePrice(v) {
    v = String(v == null ? "" : v).replace(/[₪\s\u00a0]/g, "").replace(/,/g, ".");
    if (!v) return null;
    if (!/^\d*\.?\d*$/.test(v) || v === ".") return NaN;
    var n = Math.round(parseFloat(v) * 100) / 100;
    return isFinite(n) && n >= 0 && n < 1e7 ? n : NaN;
  }
  var NF = null;
  function fmtPrice(n) { try { NF = NF || new Intl.NumberFormat("he-IL", { minimumFractionDigits: 0, maximumFractionDigits: 2 }); return NF.format(n || 0); } catch (e) { return String(Math.round((n || 0) * 100) / 100); } }
  function priceOf(x) { return typeof x.price === "number" && isFinite(x.price) ? x.price : 0; }
  /* checklist mode (the owner 1.11): per list, category record field check: 1 (synced + kept in the local copy like price). No field = regular list,
     so old data needs no migration. In a checklist each item has its own "ck" (true = checked); "done" / נבחר is never touched. */
  function isChk(sec) { var r = catRec(sec); return !!(r && r.check); }
  /* The checkbox square shows ✓ (mark "ok", and in a checklist also ck) or ✕ (mark "no").
     A tap toggles ✓. One mark at a time. */
  function showingOk(x) { return !!(x && (x.mark === "ok" || (x.mark !== "no" && isChk(x.sec) && x.ck))); }
  function toggleMark(id, dir) {
    var x = items[id]; if (!x || x.deleted || (dir !== "ok" && dir !== "no")) return false;
    var chk = isChk(x.sec);
    if (dir === "ok") {
      if (showingOk(x)) upd(id, { mark: null, ck: null });
      else upd(id, { mark: "ok", ck: chk ? true : null });
    } else if (x.mark === "no") upd(id, { mark: null });
    else upd(id, { mark: "no", ck: null });
    return true;
  }
  function toggleCk(id) { return toggleMark(id, "ok"); }
  function hasPrices(sec) { var r = catRec(sec); if (r && r.price) return true; return live(sec).some(function (x) { return typeof x.price === "number"; }); }
  function sumNow() {
    var el = $("sum"), sec = curTab(); if (!el) return;
    if (!uid || !sec || !hasPrices(sec)) { el.hidden = true; return; }
    var ae = document.activeElement, lv = null, tot = 0, sel = 0;
    if (ae && ae.getAttribute && ae.getAttribute("data-price")) { var v = parsePrice(ae.value); if (!(typeof v === "number" && isNaN(v))) lv = { id: ae.getAttribute("data-price"), v: v || 0 }; }
    /* נבחר follows the yellow check (mark "ok"), not the old done flag. Same plain price sum as סה״כ. */
    live(sec).forEach(function (x) { var p = lv && lv.id === x.id ? lv.v : priceOf(x); tot += p; if (x.mark === "ok") sel += p; });
    el.hidden = false;
    el.innerHTML = "<span>" + esc(t("sumTotal")) + ": <b>" + esc(fmtPrice(tot)) + ' ₪</b></span><span class="sel">· ' + esc(t("sumSel")) + ": <b>" + esc(fmtPrice(sel)) + " ₪</b></span>";
  }
  function commitPrice(inp) {
    var id = inp.getAttribute("data-price"), x = items[id]; if (!x || x.deleted) return true;
    var v = parsePrice(inp.value);
    if (typeof v === "number" && isNaN(v)) { inp.classList.add("bad"); return false; }
    inp.classList.remove("bad");
    var old = typeof x.price === "number" ? x.price : null;
    if (v !== old) { upd(id, { price: v }); pending = true; saveLocal(); syncSoon(); }
    inp.value = v == null ? "" : String(v); sumNow(); return true;
  }

  /* This upgrade does not re-run one-time imports. Lists already stored are not rewritten or deleted. */
  function undoImport() { return false; }
  function seedHabits() { return false; }
  /* one-time group move: only the grp field is cleared. The backup stays on this app's key. */
  function mergeGroups() {
    var ks = [], k;
    for (k in items) { var r = items[k]; if (r && !r.deleted && r.type === "cat" && (r.grp === 2 || r.grp === 3)) ks.push(k); }
    if (!ks.length) return false;
    try { localStorage.setItem("rg-myideas-grp1-bak:" + uid, JSON.stringify({ t: Date.now(), items: items })); } catch (e) {}
    ks.forEach(function (k) { var y = {}, r = items[k], f; for (f in r) if (f !== "grp") y[f] = r[f]; y.at = now(); put(y); });
    return true;
  }

  /* ---------- render ---------- */
  var MVICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/><path d="M15 12H4"/><path d="M8 8l-4 4 4 4"/></svg>';
  var TRASHICON = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4h6v3"/></svg>';
  /* title fields are textareas that wrap and grow to fit the whole text (Enter still saves; newlines are never stored) */
  function grow(el) { el.style.height = "auto"; el.style.height = (el.scrollHeight + 4) + "px"; }
  function growAll() { document.querySelectorAll("textarea.grow").forEach(grow); }
  function filesApi() { return window.RGListifyFiles || null; }
  function filesOf(x) {
    var F = filesApi();
    return F && F.normalize ? F.normalize(x && x.files) : [];
  }
  function fileLabel(key, name) { return t(key).replace("{x}", name); }
  function fileChips(x, edit) {
    return filesOf(x).map(function (f) {
      return '<div class="frow"><button type="button" class="fchip" data-a="fopen" data-fid="' + esc(f.id) + '" aria-label="' + esc(fileLabel("fileOpen", f.name)) + '"><span class="fn">' + esc(f.name) + '</span></button>' +
        (edit ? '<button type="button" class="fchipr" data-a="frename" data-fid="' + esc(f.id) + '" aria-label="' + esc(fileLabel("fileRename", f.name)) + '">✏️</button>' : "") +
        '<button type="button" class="fchipx" data-a="fdel" data-fid="' + esc(f.id) + '" aria-label="' + esc(fileLabel("fileRemove", f.name)) + '">✕</button></div>';
    }).join("");
  }
  function fileBusyOf(id) {
    var b = fileBusy[id];
    if (!b) return null;
    if (typeof b === "string") return { text: b, pct: 0 };
    return b;
  }
  function fileEtaText(sec) {
    if (sec == null || !isFinite(sec)) return t("fileEtaWait");
    if (sec < 60) return t("fileEtaSec").replace("{n}", String(Math.max(1, Math.round(sec))));
    if (sec < 3600) return t("fileEtaMin").replace("{n}", String(Math.max(1, Math.round(sec / 60))));
    return t("fileEtaHour").replace("{n}", String(Math.max(1, Math.round(sec / 3600))));
  }
  function fileUploadText(st) {
    var line = t("fileUploadingPct").replace("{name}", st.name || "").replace("{p}", String(st.pct || 0));
    if (st.n > 1) line = t("fileUploadOf").replace("{i}", String(st.i)).replace("{n}", String(st.n)) + " · " + line;
    return line + " · " + (st.eta == null ? t("fileEtaWait") : t("fileEtaLeft").replace("{t}", fileEtaText(st.eta)));
  }
  function fileUploadHtml(st) {
    var top = t("fileUploading") + " · " + String(st.pct || 0) + "% · " +
      (st.eta == null ? t("fileEtaWait") : t("fileEtaLeft").replace("{t}", fileEtaText(st.eta)));
    if (st.n > 1) top = t("fileUploadOf").replace("{i}", String(st.i)).replace("{n}", String(st.n)) + " · " + top;
    return '<span class="fstatline">' + esc(top) + '</span><bdi class="fn">' + esc(st.name || "") + "</bdi>";
  }
  function paintFileBusy(id) {
    var busy = fileBusyOf(id), ed = document.querySelector('[data-ed="' + id + '"]');
    if (!ed || !busy) return;
    var st = ed.querySelector(".fstat"), bar = ed.querySelector(".fprog"), fill = bar && bar.querySelector("i");
    if (st) { st.hidden = false; st.innerHTML = busy.html || esc(busy.text || ""); }
    if (bar) {
      bar.hidden = false;
      bar.setAttribute("aria-valuenow", String(busy.pct || 0));
      bar.setAttribute("aria-label", busy.text || "");
    }
    if (fill) fill.style.width = (busy.pct || 0) + "%";
  }
  function fileBlock(x) {
    var F = filesApi(), busy = fileBusyOf(x.id), chips = fileChips(x, true), pct = busy ? (busy.pct || 0) : 0;
    return '<div class="ffiles">' + (chips ? '<div class="fchips">' + chips + "</div>" : "") +
      '<p class="fstat" role="status"' + (busy ? "" : " hidden") + ">" + (busy ? (busy.html || esc(busy.text)) : "") + "</p>" +
      '<div class="fprog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"' +
      (busy ? ' aria-label="' + esc(busy.text) + '"' : " hidden") + '><i style="width:' + pct + '%"></i></div>' +
      '<label class="fatt"' + (busy ? ' aria-disabled="true"' : "") + ">📎 " + esc(t("attachFile")) +
      '<input type="file" class="finput" multiple' + (busy ? " disabled" : "") + "></label></div>";
  }
  function editor(x) {
    return '<div class="ed" data-ed="' + esc(x.id) + '">' +
      '<textarea class="e-text grow" rows="1" maxlength="200" enterkeyhint="done" placeholder="' + esc(t("phTitle")) + '" aria-label="' + esc(t("phTitle")) + '">' + esc(label(x)) + '</textarea>' +
      '<textarea class="e-note" maxlength="' + NOTE_MAX + '" placeholder="' + esc(t("phNote")) + '" aria-label="' + esc(t("phNote")) + '">' + esc(x.note || "") + "</textarea>" +
      '<p class="notemax" hidden></p>' +
      '<input type="text" class="e-price" inputmode="decimal" maxlength="10" placeholder="' + esc(t("priceLabel")) + '" aria-label="' + esc(t("priceLabel")) + '" value="' + (typeof x.price === "number" ? esc(String(x.price)) : "") + '">' +
      fileBlock(x) +
      '<div class="row"><button type="button" class="btn pri" data-a="save">' + esc(t("save")) + '</button><button type="button" class="btn" data-a="cancel">' + esc(t("cancel")) +
      '</button><button type="button" class="btn dng" data-a="del">' + esc(t("del")) + "</button></div></div>";
  }
  var GRIP = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14"/></svg>';
  var showP = false, showC = false;
  /* Search reads the field and paints a view. It never calls put, saveLocal, or setOrder. */
  function fold(s) { return String(s == null ? "" : s).toLocaleLowerCase("en"); }
  function searchRaw() {
    var el = $("list-search");
    return el ? String(el.value || "").replace(/^\s+|\s+$/g, "") : "";
  }
  function hit(text, q) {
    if (q == null) q = searchRaw();
    if (!q) return false;
    return fold(text).indexOf(fold(q)) !== -1;
  }
  function hi(text) {
    var raw = String(text == null ? "" : text), q = searchRaw(), re, out, last, m;
    if (!q) return esc(raw);
    try { re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"); }
    catch (e) { return esc(raw); }
    out = ""; last = 0;
    while ((m = re.exec(raw))) {
      if (!m[0]) { re.lastIndex++; continue; }
      out += esc(raw.slice(last, m.index)) + '<mark class="qhit">' + esc(m[0]) + "</mark>";
      last = m.index + m[0].length;
    }
    return out + esc(raw.slice(last));
  }
  function itemHit(x, q) { return hit(label(x), q) || hit(x.note || "", q); }
  function boxLabelOf(c) { var id = listBoxId(c), r = id && boxRec(id); return (r && r.name) || ""; }
  function listHit(c, q) { return hit(catName(c), q) || hit(boxLabelOf(c), q) || live(c.cat).some(function (x) { return itemHit(x, q); }); }
  /* View-only. Never written onto the item, so sync, backup, restore and print still have the whole note. */
  function noteKey() { return "rg-myideas-notefold:" + (uid || "local"); }
  function notePrefs() {
    var p = jparse(lsGet(noteKey()), null);
    if (!p || typeof p !== "object") p = { all: 0, item: {}, files: {} };
    if (!p.item || typeof p.item !== "object") p.item = {};
    if (!p.files || typeof p.files !== "object") p.files = {};
    return p;
  }
  function saveNotePrefs(p) { lsSet(noteKey(), JSON.stringify({ all: p.all ? 1 : 0, item: p.item || {}, files: p.files || {} })); }
  function noteHidden(id) {
    var p = notePrefs();
    if (p.item && Object.prototype.hasOwnProperty.call(p.item, id)) return p.item[id] === "hide";
    return !!p.all;
  }
  function fileHidden(id) {
    var p = notePrefs();
    if (p.files && Object.prototype.hasOwnProperty.call(p.files, id)) return p.files[id] === "hide";
    return !!p.all;
  }
  function noteFolded(x) {
    if (!x || !x.note) return false;
    if (searchRaw() && hit(x.note, searchRaw())) return false;
    return noteHidden(x.id);
  }
  /* List view only. The editor still shows every attached file. */
  function filesFolded(x) {
    if (!x || !filesOf(x).length) return false;
    if (searchRaw() && filesOf(x).some(function (f) { return hit(f.name, searchRaw()); })) return false;
    return fileHidden(x.id);
  }
  function toggleItemNote(id) {
    var p = notePrefs();
    p.item[id] = noteHidden(id) ? "show" : "hide";
    saveNotePrefs(p);
    render();
  }
  function toggleItemFiles(id) {
    var p = notePrefs();
    p.files[id] = fileHidden(id) ? "show" : "hide";
    saveNotePrefs(p);
    render();
  }
  function toggleAllNotes() {
    var p = notePrefs();
    p.all = p.all ? 0 : 1;
    p.item = {};
    p.files = {};
    saveNotePrefs(p);
    render();
  }
  var FILESVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.4 11.6l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.5-8.5a3.2 3.2 0 0 1 4.5 4.5l-8.5 8.5a1.4 1.4 0 1 1-2-2l7.8-7.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function paintNoteMax(el) {
    if (!el) return;
    var p = el.nextElementSibling && el.nextElementSibling.classList.contains("notemax") ? el.nextElementSibling : null;
    if (!p) { var w = el.closest(".notewrap"); p = w ? w.querySelector(".notemax") : null; }
    if (!p) return;
    var n = String(el.value || "").length, on = n >= NOTE_MAX, s, b;
    p.hidden = !on;
    p.textContent = "";
    if (!on) return;
    s = document.createElement("span"); s.textContent = t("noteMax");
    b = document.createElement("bdi"); b.textContent = n + "/" + NOTE_MAX;
    p.appendChild(s); p.appendChild(document.createTextNode(" ")); p.appendChild(b);
    el.style.height = "auto";
    el.style.height = Math.max(42, Math.min(el.scrollHeight + 2, 220)) + "px";
  }
  function row(x) { // ☰ on every item, open and selected (same look and place as Purchasify)
    if (editing === x.id) return '<li data-id="' + esc(x.id) + '">' + editor(x) + "</li>";
    var sel = isSel(x), n = label(x), g = x.mark === "no" ? "no" : showingOk(x) ? "ok" : "", chips = fileChips(x);
    var cls = (sel ? "done" : (showC && x.ck) ? "ckd" : ""); if (g) cls = (cls ? cls + " " : "") + "mk-" + g; if (x.note) cls = (cls ? cls + " " : "") + "has-note"; if (chips) cls = (cls ? cls + " " : "") + "has-files";
    var box = '<button type="button" class="ckbox' + (g ? " on-" + g : "") + '" data-a="ck" role="checkbox" aria-checked="' + (g === "ok" ? "true" : "false") + '" aria-label="' + esc((g === "no" ? t("markNo") : g === "ok" ? t("markOk") : t("check")) + ": " + n) + '">' + (g === "ok" ? "✓" : g === "no" ? "✕" : "") + "</button>";
    return '<li data-id="' + esc(x.id) + '"' + (cls ? ' class="' + cls + '"' : "") + '>' +
      '<span class="handle ihandle" title="' + esc(t("dragItem")) + '" aria-label="' + esc(t("dragItem") + ": " + n) + '">☰</span>' +
      box +
      '<div class="body" role="button" tabindex="0" data-a="edit" title="' + esc(t("edit")) + '"><span class="txt">' + hi(n) + "</span></div>" +
      ((x.note || chips) ? '<span class="rowtogs">' +
        (x.note ? '<button type="button" class="notetog' + (noteHidden(x.id) ? "" : " on") + '" data-a="note" aria-pressed="' + (noteHidden(x.id) ? "false" : "true") + '" aria-label="' + esc(t("noteToggle")) + '">i</button>' : "") +
        (chips ? '<button type="button" class="filetog' + (filesFolded(x) ? "" : " on") + '" data-a="files" aria-pressed="' + (filesFolded(x) ? "false" : "true") + '" aria-label="' + esc(t("fileToggle")) + '">' + FILESVG + "</button>" : "") +
      "</span>" : "") +
      (showP ? '<input class="pin" data-price="' + esc(x.id) + '" type="text" inputmode="decimal" maxlength="10" enterkeyhint="done" autocomplete="off" placeholder="₪" value="' + (typeof x.price === "number" ? esc(String(x.price)) : "") + '" aria-label="' + esc(t("priceLabel") + ": " + n) + '">' : "") +
      (x.note ? '<span class="note' + (noteFolded(x) ? " note-off" : "") + '">' + hi(x.note) + "</span>" : "") +
      (chips ? '<div class="fchips' + (filesFolded(x) ? " fchips-off" : "") + '">' + chips + "</div>" : "") +
      "</li>"; // swipe right deletes, swipe left moves (no row icons, so the text gets the room)
  }
  var searchOpen = false;
  /* Dictation uses the browser's Web Speech API. No key is stored. The button stays hidden when the API is missing. */
  var MICSVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M6.5 11.5a5.5 5.5 0 0 0 11 0"/><path d="M12 17v3"/></svg>';
  var micRec = null;
  function speechCtor() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  function speechLang() { return document.documentElement.lang === "en" ? "en-US" : "he-IL"; }
  function stopMic() {
    var r = micRec; micRec = null;
    if (!r) return;
    r.onresult = null; r.onerror = null; r.onend = null;
    try { r.abort(); } catch (e) { try { r.stop(); } catch (e2) {} }
    document.querySelectorAll(".addmic.on").forEach(function (b) {
      b.classList.remove("on"); b.setAttribute("aria-pressed", "false"); b.setAttribute("aria-label", t("micAdd"));
    });
  }
  function paintMic() {
    var ok = !!speechCtor();
    document.querySelectorAll(".addmic").forEach(function (b) { b.hidden = !ok; });
  }
  function toggleMic(btn) {
    if (!btn) return;
    if (micRec) { stopMic(); return; }
    var Ctor = speechCtor(); if (!Ctor) { btn.hidden = true; return; }
    var form = btn.closest(".addform"), field = form && form.querySelector('[name="text"]');
    if (!field) return;
    var r;
    try { r = new Ctor(); } catch (e) { btn.hidden = true; return; }
    micRec = r;
    var base = String(field.value || "");
    r.lang = speechLang();
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    r.onresult = function (ev) {
      if (micRec !== r || !ev.results) return;
      var said = "", i;
      for (i = 0; i < ev.results.length; i++) said += ev.results[i][0].transcript;
      said = said.replace(/\s+/g, " ").replace(/^\s+/, "").replace(/\s+$/, "");
      if (!said) return;
      var gap = base && !/\s$/.test(base) ? " " : "";
      field.value = (base + gap + said).slice(0, 200);
      if (field.classList && field.classList.contains("grow")) grow(field);
    };
    r.onerror = function () { if (micRec === r) stopMic(); };
    r.onend = function () { if (micRec === r) stopMic(); };
    btn.classList.add("on");
    btn.setAttribute("aria-pressed", "true");
    btn.setAttribute("aria-label", t("micStop"));
    try { r.start(); } catch (e2) { stopMic(); }
  }
  /* Always on the open list, directly under the dropdowns. Menu → Add item focuses this field. */
  function addBar(sec) {
    var prices = hasPrices(sec);
    return '<form class="addform" data-add="' + esc(sec) + '" autocomplete="off"><div class="addrow"><textarea name="text" class="grow" rows="1" maxlength="200" enterkeyhint="done" placeholder="' + esc(t("phTitle")) + '" aria-label="' + esc(t("phTitle")) + '"></textarea><button type="button" class="addmic" data-mic hidden aria-pressed="false" aria-label="' + esc(t("micAdd")) + '">' + MICSVG + '</button><button type="submit">' + esc(t("add")) + "</button></div>" +
      '<div class="addextra"><div class="notewrap"><textarea name="note" class="notein" rows="1" maxlength="' + NOTE_MAX + '" placeholder="' + esc(t("phNote")) + '" aria-label="' + esc(t("phNote")) + '"></textarea><p class="notemax" hidden></p></div>' +
      (prices ? '<input type="text" name="price" class="addprice" inputmode="decimal" maxlength="10" enterkeyhint="done" placeholder="₪" aria-label="' + esc(t("priceLabel")) + '">' : "") + "</div></form>";
  }
  function panel(sec) {
    showP = hasPrices(sec); showC = isChk(sec);
    var act = live(sec).sort(byOrder), cked = [], chosen = [];
    if (showC) { cked = act.filter(function (x) { return !!x.ck; }); act = act.filter(function (x) { return !x.ck; }); } // checklist: the existing checked section
    else { chosen = act.filter(function (x) { return x.mark === "ok"; }); act = act.filter(function (x) { return x.mark !== "ok"; }); } // ✓ moves into נבחרים; clearing it returns the item
    var done = []; // old "done" נבחר stays off (the owner 31.10). ✓ uses mark, which already syncs.
    return (done.length ? '<details class="donebox" data-sec="' + esc(sec) + '"' + (doneOpen[sec] !== false ? " open" : "") + '><summary>' + esc(t("doneHead")) + "</summary>" +
        '<div class="card listcard"><ul class="list" id="list-done">' + done.map(row).join("") + "</ul></div></details>" : "") +  // selected ("נבחר") group sits ABOVE the open items (the owner 30.10)

      (chosen.length ? '<div class="ckhead"><span aria-hidden="true">✓</span>' + esc(document.documentElement.lang !== "en" ? "נבחרים" : "Chosen") + ' <span class="ckn">(' + chosen.length + ')</span></div><div class="card listcard ckcard"><ul class="list" id="list-ck">' + chosen.map(row).join("") + "</ul></div>" : "") +
      (cked.length ? '<div class="ckhead"><span aria-hidden="true">✓</span>' + esc(document.documentElement.lang !== "en" ? "סומנו" : "Checked") + ' <span class="ckn">(' + cked.length + ')</span></div><div class="card listcard ckcard"><ul class="list" id="list-ck">' + cked.map(row).join("") + "</ul></div>" : "") +
      (act.length ? '<div class="card listcard"><ul class="list" id="list-active">' + act.map(row).join("") + "</ul></div>"
        : (cked.length || chosen.length) ? "" : '<div class="card empty"><p>' + esc(t(done.length ? "allDone" : "emptyList")) + "</p></div>") + '<div class="sum" id="sum" hidden></div>';
  }
  /* A read-only pass over cats() and each list's existing order. No ids that the reorder gesture writes from. */
  function searchView() {
    var q = searchRaw(), html = "", any = false;
    cats().forEach(function (c) {
      var nameHit = hit(catName(c), q) || hit(boxLabelOf(c), q), anyItem = live(c.cat).some(function (x) { return itemHit(x, q); });
      if (!nameHit && !anyItem) return;
      any = true;
      showP = hasPrices(c.cat); showC = isChk(c.cat);
      var act = live(c.cat).sort(byOrder), cked = [], chosen = [];
      if (showC) { cked = act.filter(function (x) { return !!x.ck; }); act = act.filter(function (x) { return !x.ck; }); }
      else { chosen = act.filter(function (x) { return x.mark === "ok"; }); act = act.filter(function (x) { return x.mark !== "ok"; }); }
      function vis(arr) { return nameHit ? arr : arr.filter(function (x) { return itemHit(x, q); }); }
      var ckedV = vis(cked), chosenV = vis(chosen), actV = vis(act);
      var body = (chosenV.length ? '<div class="ckhead"><span aria-hidden="true">✓</span>' + esc(document.documentElement.lang !== "en" ? "נבחרים" : "Chosen") + ' <span class="ckn">(' + chosenV.length + ')</span></div><div class="card listcard ckcard"><ul class="list">' + chosenV.map(row).join("") + "</ul></div>" : "") +
        (ckedV.length ? '<div class="ckhead"><span aria-hidden="true">✓</span>' + esc(document.documentElement.lang !== "en" ? "סומנו" : "Checked") + ' <span class="ckn">(' + ckedV.length + ')</span></div><div class="card listcard ckcard"><ul class="list">' + ckedV.map(row).join("") + "</ul></div>" : "") +
        (actV.length ? '<div class="card listcard"><ul class="list">' + actV.map(row).join("") + "</ul></div>" : "");
      if (!body) body = '<div class="card empty"><p>' + esc(t("emptyList")) + "</p></div>";
      html += '<section class="srchsec" data-panel="' + esc(c.cat) + '"><h2 class="srchhead">' + hi(catName(c)) + "</h2>" + body + "</section>";
    });
    if (!any) return '<div class="card empty"><p>' + esc(t("searchEmpty")) + "</p></div>";
    return html;
  }
  function render() {
    paintLegal();
    var panels = $("panels"), pn = $("picker-name"); if (!panels || !pn) return;
    if (drag || idrag) { needRender = true; return; } // never rebuild under a finger that is dragging (a category or an item)
    if (!uid) uid = "guest"; // public copy: guests keep lists on this device only
    var unm = false; for (var uk in items) { var ux = items[uk]; if (!ux.deleted && ux.type !== "meta" && ux.sec && isSel(ux)) { upd(uk, { done: false, dord: null }); unm = true; } } // unmark old "נבחר" items: one list only (the owner 31.10)
    if (unm) { pending = true; saveLocal(); syncSoon(); }
    if (editing && (!items[editing] || items[editing].deleted)) editing = null;
    stopMic();
    var ae = document.activeElement, keep = null;
    if (ae && ae.closest && ae.closest(".addform")) keep = { form: ae.closest(".addform").getAttribute("data-add"), name: ae.name };
    var drafts = {}; document.querySelectorAll(".addform input,.addform textarea").forEach(function (i) { drafts[i.closest("form").getAttribute("data-add") + "/" + i.name] = i.value; });
    var edVals = null, ed = editing && document.querySelector('[data-ed="' + editing + '"]');
    if (ed) edVals = [].map.call(ed.querySelectorAll("input,textarea"), function (e) { return e.value; });
    var pk = null; if (ae && ae.getAttribute && ae.getAttribute("data-price")) pk = { id: ae.getAttribute("data-price"), v: ae.value, s: ae.selectionStart, e: ae.selectionEnd };
    rendering = true;
    var cur = curTab(), cc = cur && catOf(cur);
    GROUPS.forEach(function (g) { // each picker shows its own last list; the one whose list is open below is marked
      var p = $(g === 1 ? "picker" : "picker" + g), nm = $(g === 1 ? "picker-name" : "picker-name" + g); if (!p || !nm) return;
      var gc = g === 1 ? cc : catOf(gTab(g)), ph = t("pickerPh").replace("{n}", g);
      nm.textContent = gc ? catName(gc) : ph; p.classList.toggle("active", !!cc && gOf(cc) === g); p.classList.toggle("empty", !gc);
      p.setAttribute("aria-label", ph + ": " + nm.textContent); p.title = ph;
    });
    if (!cc) pn.textContent = curBox() ? t("pickerPh").replace("{n}", 1) : t("noCats");
    paintBoxPicker();
    if (boxMenuOpen()) fillBoxMenu();
    // (the ☰ list-edit button was removed: rename/delete/reorder live inside the list menu)
    if (menuOpen()) fillMenu();
    var hint = $("cathint"); if (hint) { hint.textContent = t("catHint"); hint.hidden = !!lsGet("rg-myideas-hint3"); }
    var searching = !!searchRaw(), slot = $("addslot");
    if (slot) slot.innerHTML = (!searching && cur) ? addBar(cur) : "";
    panels.innerHTML = searching ? searchView() : (!cur ? '<div class="card empty"><p>' + esc(curBox() ? t("boxEmpty") : t("noCats")) + "</p></div>" : '<section role="tabpanel" data-panel="' + esc(cur) + '">' + panel(cur) + "</section>");
    document.querySelectorAll(".addform input,.addform textarea").forEach(function (i) { var v = drafts[i.closest("form").getAttribute("data-add") + "/" + i.name]; if (v) i.value = v; });
    if (keep) { var k = document.querySelector('.addform[data-add="' + keep.form + '"] [name="' + keep.name + '"]'); if (k) k.focus(); }
    growAll();
    if (editing) {
      var ne = document.querySelector('[data-ed="' + editing + '"]');
      if (ne) { if (edVals) [].forEach.call(ne.querySelectorAll("input,textarea"), function (e, n) { if (n < edVals.length) e.value = edVals[n]; }); if (!ed) { var ti = ne.querySelector(".e-text"); ti.focus(); var L = ti.value.length; try { ti.setSelectionRange(L, L); } catch (e) {} } }
    }
    if (pk) { var pi = document.querySelector('[data-price="' + pk.id + '"]'); if (pi) { pi.value = pk.v; pi.focus(); try { pi.setSelectionRange(pk.s, pk.e); } catch (e) {} } }
    sumNow();
    document.querySelectorAll(".e-note, .notein").forEach(paintNoteMax);
    paintNotesAll();
    paintMic();
    rendering = false;
    setStatus();
  }

  function saveEdit(id) {
    var ed = document.querySelector('[data-ed="' + id + '"]'), x = items[id]; editing = null;
    if (!ed || !x || x.deleted) { render(); return; }
    var text = clean(ed.querySelector(".e-text").value, 200);
    if (!text) { render(); return; }
    var p = {};
    if (text !== label(x)) { p.text = text; p.seed = null; } // once edited, the first item keeps its own text
    var nt = cleanNote(ed.querySelector(".e-note").value); if (nt !== (x.note || "")) p.note = nt;
    var pe = ed.querySelector(".e-price"), pv = pe ? parsePrice(pe.value) : (typeof x.price === "number" ? x.price : null);
    if (typeof pv === "number" && isNaN(pv)) { editing = id; pe.classList.add("bad"); pe.focus(); return; }
    if (pv !== (typeof x.price === "number" ? x.price : null)) p.price = pv;
    if (Object.keys(p).length) { upd(id, p); changed(); return; }
    render();
  }

  /* ---------- toast (gold, at the bottom; X or swipe any direction dismisses) + delete with a 5-second undo ---------- */
  var toastT = 0;
  function toastHide(el) { clearTimeout(toastT); el.classList.remove("on", "act", "drag"); el.style.transform = ""; el.style.opacity = ""; }
  function toastSwipe(el) {
    if (el._sw) return; el._sw = 1;
    var sx = 0, sy = 0, dx = 0, dy = 0, on = false;
    el.addEventListener("pointerdown", function (e) { if (!el.classList.contains("on") || e.target.closest("button")) return; on = true; sx = e.clientX; sy = e.clientY; dx = dy = 0; el.classList.add("drag"); clearTimeout(toastT); try { el.setPointerCapture(e.pointerId); } catch (x) {} });
    el.addEventListener("pointermove", function (e) { if (!on) return; dx = e.clientX - sx; dy = e.clientY - sy; var d = Math.sqrt(dx * dx + dy * dy); el.style.transform = "translate(calc(-50% + " + dx + "px), " + dy + "px)"; el.style.opacity = String(Math.max(0.2, 1 - d / 160)); });
    function end() { if (!on) return; on = false; el.classList.remove("drag");
      if (Math.sqrt(dx * dx + dy * dy) >= 40) { el.style.transform = "translate(calc(-50% + " + dx * 3 + "px), " + dy * 3 + "px)"; el.style.opacity = "0"; setTimeout(function () { toastHide(el); }, 200); }
      else { el.style.transform = ""; el.style.opacity = ""; toastT = setTimeout(function () { toastHide(el); }, 3000); } }
    el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  }
  function toast(msg, undo) {
    var el = $("toast"); if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); document.body.appendChild(el); }
    toastSwipe(el); el.style.transform = ""; el.style.opacity = "";
    el.innerHTML = '<span class="tmsg">' + esc(msg) + "</span>" + (undo ? '<button type="button" class="tundo">' + esc(t("undo")) + '</button><button type="button" class="tx" aria-label="close">✕</button>' : "");
    el.classList.toggle("act", !!undo);
    if (undo) { el.querySelector(".tundo").addEventListener("click", function () { toastHide(el); undo(); }); el.querySelector(".tx").addEventListener("click", function () { toastHide(el); }); }
    el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(function () { toastHide(el); }, undo ? 5000 : 2200);
  }
  function delWithUndo(id) {
    var x = items[id]; if (!x || x.deleted) return;
    var keep = {}, k; for (k in x) keep[k] = x[k];
    if (editing === id) editing = null;
    del(id); changed();
    toast(t("deleted").replace("{x}", label(keep)), function () { keep.at = now(); put(keep); changed(); });
  }
  function askDel(id) { delWithUndo(id); }

  /* File bytes live in Appwrite Storage. The item keeps only { id, name, size, mime, at },
     so the normal items sync still merges the whole list and does not drop other items. */
  function dropFile(id, fid) {
    var x = items[id]; if (!x || x.deleted) return;
    var next = filesOf(x).filter(function (m) { return m.id !== fid; });
    upd(id, { files: next.length ? next : null });
    changed();
  }
  function queueFiles(id, list) {
    var F = filesApi(); if (!F || !items[id] || items[id].deleted) return;
    var why = F.blockReason ? F.blockReason() : "";
    if (why) { toast(why); return; }
    var room = F.MAX_N - filesOf(items[id]).length, ok = [], i, f;
    for (i = 0; i < list.length; i++) {
      f = list[i];
      if (!f || typeof f.size !== "number") continue;
      if (f.size > F.MAX) { toast(F.MSG.tooBig); continue; }
      if (ok.length >= room) { toast(F.MSG.tooMany); break; }
      ok.push(f);
    }
    if (!ok.length) return;
    var totalBytes = 0, doneBytes = 0, started = Date.now(), lastEta = null;
    for (i = 0; i < ok.length; i++) totalBytes += ok[i].size;
    function showUpload(file, index, loaded) {
      var overall = doneBytes + Math.max(0, loaded || 0);
      var pct = totalBytes > 0 ? Math.min(99, Math.floor(overall * 100 / totalBytes)) : 0;
      var elapsed = Date.now() - started, eta = null;
      if (elapsed >= 800 && overall > 0 && overall < totalBytes) {
        eta = Math.round((totalBytes - overall) / (overall / elapsed) / 1000);
        if (lastEta != null) eta = Math.round(lastEta * 0.65 + eta * 0.35);
        lastEta = eta;
      }
      var st = {
        name: String((file && file.name) || "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 180),
        i: index, n: ok.length, pct: pct, eta: eta
      };
      st.text = fileUploadText(st);
      st.html = fileUploadHtml(st);
      fileBusy[id] = st;
      paintFileBusy(id);
    }
    showUpload(ok[0], 1, 0);
    /* Paint after this change event returns, so the file input is not replaced mid-pick. */
    setTimeout(function () { if (fileBusy[id]) render(); }, 0);
    i = 0;
    function step() {
      if (!items[id] || items[id].deleted || i >= ok.length) { delete fileBusy[id]; render(); return; }
      var file = ok[i], index = i + 1;
      i++;
      showUpload(file, index, 0);
      F.upload(file, function (p) {
        showUpload(file, index, p && typeof p.loaded === "number" ? p.loaded : 0);
      }).then(function (meta) {
        var x = items[id];
        doneBytes += file.size;
        if (!x || x.deleted || !meta) return;
        var cur = filesOf(x);
        if (cur.some(function (c) { return c.id === meta.id; }) || cur.length >= F.MAX_N) return;
        var next = cur.slice(); next.push(meta);
        upd(id, { files: next });
        changed();
      }, function (err) {
        doneBytes += file.size;
        toast((err && err.message) || (F.MSG && F.MSG.upFail) || "");
      }).then(step, step);
    }
    step();
  }
  function openAttached(id, fid) {
    var F = filesApi(), x = items[id]; if (!F || !x) return;
    var meta = filesOf(x).filter(function (m) { return m.id === fid; })[0];
    if (!meta) return;
    var why = F.blockReason ? F.blockReason() : "";
    if (why) { toast(why); return; }
    F.open(meta).catch(function (err) { toast((err && err.message) || F.MSG.openFail); });
  }
  function removeAttached(id, fid) {
    var F = filesApi(), x = items[id]; if (!F || !x) return;
    var meta = filesOf(x).filter(function (m) { return m.id === fid; })[0];
    if (!meta) return;
    var why = F.blockReason ? F.blockReason() : "";
    if (why) { toast(why); return; }
    if (!window.confirm(fileLabel("fileDelAsk", meta.name))) return;
    F.remove(meta.id).then(function () { dropFile(id, fid); }, function (err) {
      if (err && err.status === 404) { dropFile(id, fid); return; }
      toast((err && err.message) || F.MSG.delFail);
    });
  }
  function renameAttached(id, fid) {
    var F = filesApi(), x = items[id]; if (!F || !x || x.deleted) return;
    var meta = filesOf(x).filter(function (m) { return m.id === fid; })[0];
    if (!meta) return;
    fileNameSheet(t("fileRenameTitle"), meta.name, function (raw) {
      var name = F.renameName ? F.renameName(raw) : "";
      if (!name || name === meta.name) return;
      var cur = filesOf(items[id]);
      var next = cur.map(function (m) {
        if (m.id !== fid) return m;
        return { id: m.id, name: name, size: m.size, mime: m.mime, at: m.at };
      });
      upd(id, { files: next });
      changed();
    });
  }

  /* ---------- sheets (bottom panels) ---------- */
  function sheet(html, onClick, opts) {
    closeSheet();
    var w = document.createElement("div"); w.className = "sheetwrap"; w.id = "sheet";
    w.innerHTML = '<div class="sheet card" role="dialog" aria-modal="true">' + html + "</div>";
    document.body.appendChild(w);
    var opened = Date.now(); // the finger that opened the sheet (long-press) also sends a late click: ignore clicks in the first moments
    var ready = !!(opts && opts.immediate);
    w.addEventListener("click", function (e) { if (!ready && Date.now() - opened < 450) { e.preventDefault(); return; } if (e.target === w) { closeSheet(); return; } var b = e.target.closest("[data-s]"); if (b) onClick(b.getAttribute("data-s"), w, e); });
    w.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
    var f = w.querySelector("input") || w.querySelector("button"); if (f) setTimeout(function () { f.focus(); if (f.select) f.select(); }, 30);
    return w;
  }
  function closeSheet() { var w = $("sheet"); if (!w) return; var f = w.onClose; w.onClose = null; helpKind = ""; w.parentNode.removeChild(w); if (f) f(); }
  var helpKind = "";
  function openHelpSheet(kind) {
    var title = t(kind === "about" ? "menuAbout" : kind === "support" ? "menuSupport" : kind === "feature" ? "menuFeature" : kind === "bug" ? "menuBug" : "menuFeedback");
    var html = '<h3 id="help-title">' + esc(title) + "</h3>";
    if (kind === "about") {
      html += '<p class="helpnote">' + esc(t("helpAboutInfo")) + "</p>" +
        '<p class="helpkicker">' + esc(t("helpPrinciples")) + "</p>" +
        '<ul class="helplist"><li>' + esc(t("helpPrincipleAds")) + "</li><li>" + esc(t("helpPrincipleFree")) + "</li></ul>" +
        '<p class="helpnote"><a class="helplink" href="../../about/index.html">' + esc(t("helpAboutFull")) + "</a></p>";
    } else {
      var note = kind === "support" ? "helpSupportNote" : kind === "feature" ? "helpFeatureNote" : kind === "bug" ? "helpBugNote" : "helpFeedbackNote";
      html += '<p class="helpnote">' + esc(t(note)) + "</p>" +
        '<p class="helpnote"><a class="helplink" href="mailto:detoxify.ai@proton.me">' + esc(t("helpMail")) + " · detoxify.ai@proton.me</a></p>";
    }
    html += '<div class="row"><button type="button" class="btn pri" data-s="x">' + esc(t("helpClose")) + "</button></div>";
    var w = sheet(html, function (a) { if (a === "x") closeSheet(); }, { immediate: true });
    helpKind = kind;
    w.classList.add("helpsheet-wrap");
    var dlg = w.querySelector(".sheet");
    if (dlg) { dlg.classList.add("helpsheet"); dlg.setAttribute("aria-labelledby", "help-title"); }
    w.onClose = function () { helpKind = ""; };
  }
  function nameSheet(title, value, isNew, done, ph) {
    ph = ph || t("catPh");
    var w = sheet('<h3>' + esc(title) + '</h3><form class="sform" autocomplete="off"><input type="text" class="s-name" maxlength="40" enterkeyhint="done" value="' + esc(value || "") + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">' +
      '<div class="row"><button type="submit" class="btn pri">' + esc(t(isNew ? "create" : "save")) + '</button><button type="button" class="btn" data-s="x">' + esc(t("cancel")) + "</button></div></form>",
      function (a) { if (a === "x") closeSheet(); });
    w.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault(); var v = clean(w.querySelector(".s-name").value, 40); if (!v) { w.querySelector(".s-name").focus(); return; }
      closeSheet(); done(v);
    });
  }
  function fileNameSheet(title, value, done) {
    var ph = t("fileNamePh");
    var w = sheet('<h3>' + esc(title) + '</h3><form class="sform" autocomplete="off"><input type="text" class="s-name" maxlength="180" enterkeyhint="done" value="' + esc(value || "") + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">' +
      '<div class="row"><button type="submit" class="btn pri">' + esc(t("save")) + '</button><button type="button" class="btn" data-s="x">' + esc(t("cancel")) + "</button></div></form>",
      function (a) { if (a === "x") closeSheet(); });
    w.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault();
      var F = filesApi();
      var v = F && F.renameName ? F.renameName(w.querySelector(".s-name").value) : "";
      if (!v) { w.querySelector(".s-name").focus(); return; }
      closeSheet(); done(v);
    });
  }
  /* move one item to another list through a small menu (same save + sync as every other change).
     Categories follow the category menu. Lists inside each category follow that category's list menu. */
  function moveTo(id, cid) {
    var c = catOf(cid); if (!c) return;
    if (editing === id) editing = null;
    if (moveItem(id, cid)) { changed(); toast(t("movedTo").replace("{x}", catName(c))); }
  }
  function moveMenu(id) {
    var x = items[id]; if (!x || x.deleted) return;
    var from = x.sec, blocks = [];
    boxViews().forEach(function (b) {
      var lists = listsInBox(b.id).filter(function (c) { return c.cat !== from; });
      if (!lists.length) return;
      blocks.push('<section class="mcat"><h4 class="mcat-h">' + esc(b.name) + "</h4>" + lists.map(function (c) {
        return '<button type="button" class="mi" data-s="to:' + esc(c.cat) + '"><span class="mn">' + esc(catName(c)) + '</span><span class="mc">' + live(c.cat).length + "</span></button>";
      }).join("") + "</section>");
    });
    var html = '<h3>' + esc(t("moveTitle")) + '</h3><p class="mnote">' + esc(label(x)) + "</p>";
    if (blocks.length) html += '<div class="mlist">' + blocks.join("") + "</div>";
    else html += '<p class="mnote">' + esc(t("noOther")) + '</p><button type="button" class="mi big" data-s="new">' + esc("＋ " + t("catAdd")) + "</button>";
    html += '<div class="mrow"><button type="button" class="mi" data-s="x">' + esc(t("cancel")) + '</button><button type="button" class="mi dng" data-s="del">' + esc(t("delItem")) + "</button></div>";
    sheet(html, function (a) {
      if (a === "x") { closeSheet(); return; }
      if (a === "del") { closeSheet(); delWithUndo(id); return; }
      if (a === "new") { nameSheet(t("catAdd"), "", true, function (v) { var nid = addCat(v, "task"); if (nid) moveTo(id, nid); }); return; }
      if (a.indexOf("to:") === 0) { closeSheet(); moveTo(id, a.slice(3)); }
    });
  }
  function selectTab(cid) { tab = cid; editing = null; lsSet("rg-myideas-tab-cur", tab); lsSet(gTabKey(gOf(catOf(cid))), tab); closeMenu(); render(); try { window.scrollTo({ top: 0 }); } catch (e) {} }
  function hideHint() { lsSet("rg-myideas-hint3", "1"); var h = $("cathint"); if (h) h.hidden = true; }

  /* ---------- drag-to-reorder for a vertical list of rows (lists in ☰ edit mode, items in a list).
     Nothing moves in the page while the finger is down: the lifted row follows the finger (transform) and the other rows slide out of
     its way (transform), so the pointer capture is never lost. The page (or the scrolling box) scrolls by itself near its edges.
     end() returns the new order of the rows. ---------- */
  function makeSorter(rows, el, y0, box) {
    function sy() { return box ? box.scrollTop : (window.scrollY || window.pageYOffset || 0); }
    var s0 = sy(), from = rows.indexOf(el), to = from, n = rows.length, lastY = y0, raf = 0, alive = true;
    var info = rows.map(function (r) { var b = r.getBoundingClientRect(); return { el: r, top: b.top + s0, h: b.height }; });
    var gap = from < n - 1 ? info[from + 1].top - info[from].top : from > 0 ? info[from].top - info[from - 1].top - info[from - 1].h + info[from].h : info[from].h;
    rows.forEach(function (r) { if (r !== el) r.style.transition = "transform .16s ease"; });
    el.style.transition = "none"; el.classList.add("sorting");
    function place() {
      var dy = lastY + sy() - (y0 + s0), c = info[from].top + info[from].h / 2 + dy, i;
      el.style.transform = "translateY(" + dy + "px)";
      to = from;
      for (i = 0; i < from; i++) if (c < info[i].top + info[i].h / 2) { to = i; break; }
      for (i = n - 1; i > from; i--) if (c > info[i].top + info[i].h / 2) { to = i; break; }
      info.forEach(function (o, k) {
        if (k === from) return;
        var sh = (from < to && k > from && k <= to) ? -gap : (to < from && k >= to && k < from) ? gap : 0;
        o.el.style.transform = sh ? "translateY(" + sh + "px)" : "";
      });
    }
    function tick() { // auto-scroll near the top / bottom edge
      if (!alive) return;
      var top, bot, z = 70, sp = 0;
      if (box) { var r = box.getBoundingClientRect(); top = r.top; bot = r.bottom; z = Math.min(56, r.height / 4); } else { top = 0; bot = window.innerHeight; }
      if (lastY < top + z) sp = -Math.ceil((top + z - lastY) / 4); else if (lastY > bot - z) sp = Math.ceil((lastY - (bot - z)) / 4);
      if (sp) { var b = sy(); if (box) box.scrollTop += sp; else window.scrollBy(0, sp); if (sy() !== b) place(); }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return {
      move: function (y) { lastY = y; place(); },
      end: function () {
        alive = false; cancelAnimationFrame(raf);
        rows.forEach(function (r) { r.style.transition = "none"; r.style.transform = ""; r.classList.remove("sorting"); });
        setTimeout(function () { rows.forEach(function (r) { r.style.transition = ""; }); }, 0);
        var out = rows.slice(); out.splice(to, 0, out.splice(from, 1)[0]);
        return { order: out, moved: to !== from };
      }
    };
  }

  function paintBoxPicker() {
    var bn = $("box-name"), bp = $("box-picker"), bid = curBox(), br = bid && boxRec(bid);
    if (!bn || !bp) return;
    bn.textContent = br && !br.gone ? (br.name || "…") : defaultBoxName();
    bp.setAttribute("aria-label", t("boxLabel") + ": " + bn.textContent);
    bp.classList.toggle("empty", !(br && !br.gone));
  }
  function paintNotesAll() {
    var bar = $("notesbar"), b = $("notes-all"), hiding, mb;
    if (bar) bar.hidden = true;
    hiding = !!(uid && notePrefs().all);
    mb = $("menu-notes");
    if (mb) mb.setAttribute("aria-pressed", hiding ? "true" : "false");
    if (!b) return;
    b.textContent = t(hiding ? "notesShow" : "notesHide");
    b.setAttribute("aria-pressed", hiding ? "true" : "false");
  }
  var bmOpt = null, bmMove = false, bmSort = null;
  function boxMenuOpen() { var m = $("bmenu"); return m && !m.hidden; }
  function closeBoxMenu() {
    if (bmSort) return;
    bmOpt = null; bmMove = false;
    var m = $("bmenu"), p = $("box-picker");
    if (m) m.hidden = true;
    if (p) p.setAttribute("aria-expanded", "false");
  }
  /* Same reorder as the list menu: ⋮ «סידור», then ☰ drag or ▲▼, and «סיום». Order is pos on the box records. */
  function fillBoxMenu() {
    var m = $("bmenu"), cur = curBox(); if (!m || bmSort) return;
    var list = boxViews(), st = m.querySelector(".pm-list") ? m.querySelector(".pm-list").scrollTop : 0;
    var head = '<div class="pm-head"><span class="pm-title">' + esc(bmMove ? t("moveNote") : t("boxLabel")) + "</span>" +
      (bmMove ? '<button type="button" class="pm-edit on" data-box="mvend">' + esc(t("editDone")) + "</button>" : "") + "</div>";
    var rows = list.map(function (b, i) {
      var id = b.id, name = b.name, key = id || "all", on = (id || "") === (cur || "");
      if (bmMove) return '<li class="erow mvrow' + (on ? " cur" : "") + '" data-box="' + esc(key) + '"><span class="handle pm-h" aria-label="' + esc(t("dragHandle") + ": " + name) + '">☰</span>' +
        '<span class="pm-mname">' + esc(name) + "</span>" +
        '<button type="button" class="eic" data-box="upp:' + esc(id) + '"' + (i === 0 ? " disabled" : "") + ' aria-label="' + esc(t("moveUp") + ": " + name) + '">▲</button>' +
        '<button type="button" class="eic" data-box="dwn:' + esc(id) + '"' + (i === list.length - 1 ? " disabled" : "") + ' aria-label="' + esc(t("moveDown") + ": " + name) + '">▼</button></li>';
      var open = bmOpt === id;
      return '<li class="erow' + (on ? " cur" : "") + '" data-box="' + esc(key) + '">' +
        '<button type="button" class="popt pm-name" role="option" data-box="' + esc(key) + '" aria-selected="' + on + '"><span class="pn">' + esc(name) + '</span><span class="pk" aria-hidden="true">' + (on ? "✓" : "") + "</span></button>" +
        '<button type="button" class="eic pm-more' + (open ? " on" : "") + '" data-box="opt:' + esc(id) + '" aria-expanded="' + open + '" aria-label="' + esc(t("optMenu") + ": " + name) + '">⋮</button></li>' +
        (open ? '<li class="pm-opts" data-opts="' + esc(id) + '">' +
          '<button type="button" class="pm-oi" data-box="mov:' + esc(id) + '"><span aria-hidden="true">↕</span>' + esc(t("optMove")) + "</button>" +
          '<button type="button" class="pm-oi" data-box="ren:' + esc(id) + '"><span aria-hidden="true">✏️</span>' + esc(t("renameShort")) + "</button>" +
          '<button type="button" class="pm-oi pm-del" data-box="del:' + esc(id) + '"><span aria-hidden="true">🗑</span>' + esc(t("boxDel")) + "</button></li>" : "");
    }).join("");
    m.innerHTML = head + '<ul class="pm-list' + (bmMove ? " editing" : "") + '">' + rows + "</ul>" +
      (bmMove ? "" : '<button type="button" class="popt padd" data-box="+">' + esc("＋ " + t("boxAdd")) + "</button>");
    var ul = m.querySelector(".pm-list"); if (ul) ul.scrollTop = st;
    if (bmOpt != null && !bmMove) { var ob = m.querySelector(".pm-opts"); if (ob) try { ob.scrollIntoView({ block: "nearest" }); } catch (e) {} }
  }
  function openBoxMenu() {
    hideHint(); closeMenu();
    var m = $("bmenu"), p = $("box-picker"); if (!m || !p) return;
    fillBoxMenu(); m.hidden = false; p.setAttribute("aria-expanded", "true");
    var s = m.querySelector('[aria-selected="true"]'); if (s) { s.focus(); try { s.scrollIntoView({ block: "nearest" }); } catch (e) {} }
  }
  function moveListBox(cid) {
    var c = catOf(cid); if (!c) return;
    var cur = listBoxId(c);
    var html = '<h3>' + esc(t("boxMove")) + '</h3><p class="mnote">' + esc(catName(c)) + '</p><div class="mlist">' +
      '<button type="button" class="mi" data-s="tobox:"><span class="mn">' + esc(defaultBoxName()) + "</span>" + (cur ? "" : '<span class="mc">✓</span>') + "</button>" +
      boxes().map(function (b) { return '<button type="button" class="mi" data-s="tobox:' + esc(b.box) + '"><span class="mn">' + esc(b.name) + "</span>" + (cur === b.box ? '<span class="mc">✓</span>' : "") + "</button>"; }).join("") +
      '</div><button type="button" class="mi" data-s="x">' + esc(t("cancel")) + "</button>";
    sheet(html, function (a) {
      if (a === "x" || a.indexOf("tobox:") !== 0) { closeSheet(); return; }
      var bid = a.slice(6);
      closeSheet();
      if ((bid || "") === cur) return;
      if (!bid) showDefault();
      upCat(cid, { box: bid || null });
      changed();
    });
  }
  function boxAction(p) {
    if (p === "+") {
      nameSheet(t("boxAdd"), "", true, function (v) {
        var id = addBox(v);
        if (!id) return;
        boxTab = id; lsSet("rg-myideas-box", id); closeBoxMenu(); changed();
      }, t("boxPh"));
      return;
    }
    if (p === "mvend") { bmMove = false; fillBoxMenu(); syncSoon(); return; }
    if (p.indexOf("mov:") === 0) { bmOpt = null; bmMove = true; fillBoxMenu(); return; }
    if (p.indexOf("upp:") === 0 || p.indexOf("dwn:") === 0) {
      var mid = p.slice(4), ids = boxViews().map(function (b) { return b.id; }), bi = ids.indexOf(mid), bj = p.indexOf("upp:") === 0 ? bi - 1 : bi + 1;
      if (bi < 0 || bj < 0 || bj >= ids.length) return;
      ids.splice(bj, 0, ids.splice(bi, 1)[0]); setBoxOrder(ids); changed();
      var mb = $("bmenu").querySelector('button[data-box="' + p + '"]');
      if (mb && !mb.disabled) mb.focus();
      else { var li2 = $("bmenu").querySelector('li[data-box="' + (mid || "all") + '"]'); if (li2) li2.scrollIntoView({ block: "nearest" }); }
      return;
    }
    if (p.indexOf("opt:") === 0) { var oid = p.slice(4); bmOpt = bmOpt === oid ? null : oid; fillBoxMenu(); return; }
    if (p.indexOf("ren:") === 0) {
      var rid = p.slice(4);
      if (!rid) {
        bmOpt = null; fillBoxMenu();
        var curName = defaultBoxName();
        nameSheet(t("boxRename"), curName, false, function (v) { if (v && v !== curName) { saveDefaultName(v); changed(); } }, t("boxPh"));
        return;
      }
      var rr = boxRec(rid); if (!rr) return;
      bmOpt = null; fillBoxMenu();
      nameSheet(t("boxRename"), rr.name || "", false, function (v) { if (v && v !== (rr.name || "")) { upBox(rid, { name: v }); changed(); } }, t("boxPh"));
      return;
    }
    if (p.indexOf("del:") === 0) {
      var did = p.slice(4);
      if (!did) {
        if (!boxes().length || defaultLists().length) { window.alert(t("boxDelKeep")); return; }
        if (window.confirm(t("boxDelAsk").replace("{x}", defaultBoxName()))) {
          hideDefault();
          var firstBox = boxes()[0];
          boxTab = firstBox ? firstBox.box : "";
          lsSet("rg-myideas-box", boxTab);
          closeBoxMenu();
          changed();
        }
        return;
      }
      var dr = boxRec(did); if (!dr) return;
      if (window.confirm(t("boxDelAsk").replace("{x}", dr.name || ""))) { delBox(did); closeBoxMenu(); changed(); }
      return;
    }
    boxTab = p === "all" ? "" : (p || ""); lsSet("rg-myideas-box", boxTab); closeBoxMenu(); render();
  }

  /* ---------- list picker: a big button with the open list; it opens every list + "＋ new list". ☰ = edit mode ---------- */
  var pmEdit = false, pmSort = null;
  function menuOpen() { var m = $("pmenu"); return m && !m.hidden; }
  function closeMenu() { if (pmSort) return; var m = $("pmenu"), was = pmEdit; pmEdit = false; pmOpt = null; pmMove = false; if (m) m.hidden = true; GROUPS.forEach(function (k) { var p = pickerEl(k); if (p) p.setAttribute("aria-expanded", "false"); }); if (was) syncSoon(); }
  /* the list menu, same as Purchasify's category menu: tap = open the list, ＋ = new list, ☰ (in the menu head) = edit mode.
     Edit mode: ☰ handle on every row (drag to any place; the menu scrolls at its edges), ✏️ rename, ₪ price column, 🗑 delete, "סיום" ends it.
     Every change is saved at once (local copy + sync), so nothing is lost if the menu is closed. */
  /* v22: each row = name (tap = open) + one ⋮ options button; ⋮ opens a small menu under the row:
     ↕ reorder (move mode: ☰ drag or ▲▼ on every row, "סיום" ends it) · ✏️ rename · ₪ price column on/off · 🗑 delete (confirm). */
  var pmOpt = null, pmMove = false;
  function fillMenu() {
    var m = $("pmenu"), cur = curTab(); if (!m || pmSort) return;
    var q = searchRaw(), gl = listsNow();
    if (q && !pmMove) gl = gl.filter(function (c) { return listHit(c, q); }); // display filter only; move mode keeps every list so order is never saved from a subset
    var st = m.querySelector(".pm-list") ? m.querySelector(".pm-list").scrollTop : 0;
    var head = '<div class="pm-head"><span class="pm-title">' + esc(pmMove ? t("moveNote") : t("pickerPh").replace("{n}", menuG)) + "</span>" +
      (pmMove ? '<button type="button" class="pm-edit on" data-pick="mvend">' + esc(t("editDone")) + "</button>" : "") + "</div>";
    var rows = (gl.length ? "" : '<li class="pm-empty">' + esc(q && !pmMove ? t("searchEmpty") : t("groupEmpty")) + "</li>") + gl.map(function (c, i) {
      var nm = hi(catName(c)), id = esc(c.cat), on = c.cat === cur, pr = !!(catRec(c.cat) && catRec(c.cat).price), ckm = isChk(c.cat);
      if (pmMove) return '<li class="erow mvrow' + (on ? " cur" : "") + '" data-cat="' + id + '"><span class="handle pm-h" aria-label="' + esc(t("dragHandle") + ": " + catName(c)) + '">☰</span>' +
        '<span class="pm-mname">' + nm + "</span>" +
        '<button type="button" class="eic" data-pick="upp:' + id + '"' + (i === 0 ? " disabled" : "") + ' aria-label="' + esc(t("moveUp") + ": " + catName(c)) + '">▲</button>' +
        '<button type="button" class="eic" data-pick="dwn:' + id + '"' + (i === gl.length - 1 ? " disabled" : "") + ' aria-label="' + esc(t("moveDown") + ": " + catName(c)) + '">▼</button></li>';
      var open = pmOpt === c.cat;
      return '<li class="erow' + (on ? " cur" : "") + '" data-cat="' + id + '">' +
        '<button type="button" class="popt pm-name" role="option" data-pick="' + id + '" aria-selected="' + on + '"><span class="pn">' + nm + '</span><span class="pk" aria-hidden="true">' + (on ? "✓" : "") + "</span></button>" +
        '<button type="button" class="eic pm-more' + (open ? " on" : "") + '" data-pick="opt:' + id + '" aria-expanded="' + open + '" title="' + esc(t("optMenu")) + '" aria-label="' + esc(t("optMenu") + ": " + catName(c)) + '">⋮</button></li>' +
        (open ? '<li class="pm-opts" data-opts="' + id + '">' +
          '<button type="button" class="pm-oi" data-pick="mov:' + id + '"><span aria-hidden="true">↕</span>' + esc(t("optMove")) + "</button>" +
          '<button type="button" class="pm-oi" data-pick="ren:' + id + '"><span aria-hidden="true">✏️</span>' + esc(t("optRename")) + "</button>" +
          '<button type="button" class="pm-oi" data-pick="prc:' + id + '" aria-pressed="' + pr + '"><span aria-hidden="true">₪</span>' + esc(t("optPrice")) + '<b class="pm-st' + (pr ? " on" : "") + '">' + esc(pr ? t("stOn") : t("stOff")) + "</b></button>" +
          '<button type="button" class="pm-oi" data-pick="chk:' + id + '"><span aria-hidden="true">' + (ckm ? "☰" : "☑") + "</span>" + esc(t(ckm ? "optToList" : "optToCheck")) + "</button>" +
          '<button type="button" class="pm-oi" data-pick="box:' + id + '"><span aria-hidden="true">▣</span>' + esc(t("boxMove")) + "</button>" +
          '<button type="button" class="pm-oi pm-del" data-pick="del:' + id + '"><span aria-hidden="true">🗑</span>' + esc(t("optDelete")) + "</button></li>" : "");
    }).join("");
    m.innerHTML = head + '<ul class="pm-list' + (pmMove ? " editing" : "") + '">' + rows + "</ul>" + (pmMove ? "" : '<button type="button" class="popt padd" data-pick="+">' + esc("＋ " + t("catAdd")) + "</button>");
    m.querySelector(".pm-list").scrollTop = st;
    if (pmOpt) { var ob = m.querySelector(".pm-opts"); if (ob) try { ob.scrollIntoView({ block: "nearest" }); } catch (e) {} }
  }
  function pickerEl(g) { return $(g === 1 ? "picker" : "picker" + g); }
  function openMenu(g) { hideHint(); closeBoxMenu(); menuG = g || 1; pmEdit = true; var m = $("pmenu"), w = pickerEl(menuG).parentNode; if (m.parentNode !== w) w.appendChild(m); fillMenu(); m.hidden = false; GROUPS.forEach(function (k) { var p = pickerEl(k); if (p) p.setAttribute("aria-expanded", String(k === menuG)); }); var s = m.querySelector('[aria-selected="true"]'); if (s) { s.focus(); try { s.scrollIntoView({ block: "nearest" }); } catch (e) {} } }
  function menuAction(p) {
    if (p === "edit") { pmEdit = !pmEdit; fillMenu(); if (!pmEdit) syncSoon(); return; }
    if (p === "+") { newList(function (id) { if (menuOpen()) { fillMenu(); var b = $("pmenu").querySelector('[data-cat="' + id + '"]'); if (b) try { b.scrollIntoView({ block: "nearest" }); } catch (e) {} } else selectTab(id); }, menuG); return; }
    if (p === "mvend") { pmMove = false; fillMenu(); syncSoon(); return; }
    var cid = p.slice(4), c = catOf(cid);
    if (p.indexOf("opt:") === 0) { pmOpt = pmOpt === cid ? null : cid; fillMenu(); return; }
    if (p.indexOf("mov:") === 0) { pmOpt = null; pmMove = true; fillMenu(); return; }
    if (p.indexOf("upp:") === 0 || p.indexOf("dwn:") === 0) {
      var ids = listsNow().map(function (x) { return x.cat; }), i = ids.indexOf(cid), j = p.indexOf("upp:") === 0 ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= ids.length) return;
      ids.splice(j, 0, ids.splice(i, 1)[0]); orderWithin(ids); changed();
      var mb = $("pmenu").querySelector('[data-pick="' + p + '"]'); if (mb && !mb.disabled) mb.focus(); else { var li2 = $("pmenu").querySelector('[data-cat="' + cid + '"]'); if (li2) li2.scrollIntoView({ block: "nearest" }); }
      return;
    }
    if (p.indexOf("ren:") === 0) { pmOpt = null; fillMenu(); }
    if (p.indexOf("ren:") === 0) { if (c) nameSheet(t("renameTitle"), catName(c), false, function (v) { if (v !== catName(c)) { upCat(cid, { name: v }); changed(); } }); return; }
    if (p.indexOf("prc:") === 0) { if (c) { upCat(cid, { price: (catRec(cid) && catRec(cid).price) ? null : 1 }); changed(); } return; }
    if (p.indexOf("chk:") === 0) { if (c) { upCat(cid, { check: isChk(cid) ? null : 1 }); changed(); } return; }
    if (p.indexOf("box:") === 0) { pmOpt = null; fillMenu(); moveListBox(cid); return; }
    if (p.indexOf("del:") === 0) {
      if (!c) return; if (cats().length <= 1) { window.alert(t("lastCat")); return; }
      if (window.confirm(t("confirmDelCat").replace("{x}", catName(c)))) { bulkOk = Date.now() + 60000; delCat(cid); if (tab === cid) { tab = ""; lsSet("rg-myideas-tab-cur", curTab()); } changed(); }
      return;
    }
    selectTab(p);
  }
  function bootMenuDrag() {
    var m = $("pmenu"), sd = null;
    m.addEventListener("pointerdown", function (e) {
      var h = e.target.closest(".pm-h"); if (!h || !pmMove || pmSort || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault(); e.stopPropagation();
      var list = m.querySelector(".pm-list"), li = h.closest("li"), rows = [].slice.call(list.children);
      sd = { pid: e.pointerId }; pmSort = makeSorter(rows, li, e.clientY, list.scrollHeight > list.clientHeight + 2 ? list : null);
      try { h.setPointerCapture(e.pointerId); } catch (e2) {}
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (e3) {}
    });
    m.addEventListener("pointermove", function (e) { if (pmSort && sd && e.pointerId === sd.pid) { e.preventDefault(); pmSort.move(e.clientY); } });
    function upE(e) {
      if (!pmSort || !sd || e.pointerId !== sd.pid) return;
      var r = pmSort.end(); pmSort = null; sd = null; noClick = true; setTimeout(function () { noClick = false; }, 350);
      if (r.moved) { orderWithin(r.order.map(function (li) { return li.getAttribute("data-cat"); })); changed(); } else fillMenu();
    }
    m.addEventListener("pointerup", upE); m.addEventListener("pointercancel", upE);
  }
  function bootBoxDrag() {
    var m = $("bmenu"), sd = null; if (!m) return;
    m.addEventListener("pointerdown", function (e) {
      var h = e.target.closest(".pm-h"); if (!h || !bmMove || bmSort || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault(); e.stopPropagation();
      var list = m.querySelector(".pm-list"), li = h.closest("li"), rows = [].slice.call(list.children);
      sd = { pid: e.pointerId }; bmSort = makeSorter(rows, li, e.clientY, list.scrollHeight > list.clientHeight + 2 ? list : null);
      try { h.setPointerCapture(e.pointerId); } catch (e2) {}
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (e3) {}
    });
    m.addEventListener("pointermove", function (e) { if (bmSort && sd && e.pointerId === sd.pid) { e.preventDefault(); bmSort.move(e.clientY); } });
    function upE(e) {
      if (!bmSort || !sd || e.pointerId !== sd.pid) return;
      var r = bmSort.end(); bmSort = null; sd = null; noClick = true; setTimeout(function () { noClick = false; }, 350);
      if (r.moved) { setBoxOrder(r.order.map(function (li) { var k = li.getAttribute("data-box"); return k === "all" ? "" : (k || ""); })); changed(); } else fillBoxMenu();
    }
    m.addEventListener("pointerup", upE); m.addEventListener("pointercancel", upE);
  }
  function newList(after, g) {
    nameSheet(t("catAdd"), "", true, function (v) { var id = addCat(v, "task", g); if (id) { changed(); if (after) after(id); } });
  }

  function editSheet() {
    hideHint(); closeMenu();
    var order = cats().map(function (c) { return c.cat; }), sorter = null, sd = null;
    function rowHtml(cid) {
      var c = catOf(cid); if (!c) return "";
      return '<li class="erow" data-cat="' + esc(cid) + '"><span class="handle" role="button" tabindex="0" aria-label="' + esc(t("dragHandle") + ": " + catName(c)) + '" title="' + esc(t("dragHandle")) + '">' +
        GRIP + '</span>' +
        '<span class="ename">' + esc(catName(c)) + '</span>' +
        '<button type="button" class="eic" data-s="ren:' + esc(cid) + '" title="' + esc(t("renameShort")) + '" aria-label="' + esc(t("renameShort") + ": " + catName(c)) + '">✏️</button>' +
        '<button type="button" class="eic eprice' + (catRec(cid) && catRec(cid).price ? " on" : "") + '" data-s="prc:' + esc(cid) + '" title="' + esc(t("priceToggle")) + '" aria-pressed="' + !!(catRec(cid) && catRec(cid).price) + '" aria-label="' + esc(t("priceToggle") + ": " + catName(c)) + '">₪</button>' +
        '<button type="button" class="eic" data-s="del:' + esc(cid) + '" title="' + esc(t("delShort")) + '" aria-label="' + esc(t("delShort") + ": " + catName(c)) + '">🗑</button></li>';
    }
    function save() { var ids = order.filter(function (cid) { return !!catOf(cid); }); var cur = cats().map(function (c) { return c.cat; }); cur.forEach(function (cid) { if (ids.indexOf(cid) < 0) ids.push(cid); }); if (ids.join() !== cur.join()) { setOrder(ids); changed(); } }
    var w = sheet('<div class="ehead"><h3>' + esc(t("editTitle")) + '</h3><button type="button" class="donebtn" data-s="done" title="' + esc(t("finish")) + '" aria-label="' + esc(t("finish")) + '">✓</button></div>' +
      '<p class="mnote">' + esc(t("editNote")) + '</p><ul class="elist" id="elist">' + order.map(rowHtml).join("") + "</ul>" +
      '<button type="button" class="mi big" data-s="new">' + esc("＋ " + t("catAdd")) + "</button>",
      function (a, w) {
        if (a === "done") { closeSheet(); return; }
        if (a === "new") { save(); w.onClose = null; newList(function (id) { selectTab(id); editSheet(); }); return; }
        var cid = a.slice(4), li = w.querySelector('.erow[data-cat="' + cid + '"]'), c = catOf(cid); if (!li || !c) return;
        if (a.indexOf("prc:") === 0) {
          var onP = !(catRec(cid) && catRec(cid).price); upCat(cid, { price: onP ? 1 : null }); changed();
          var pb = li.querySelector(".eprice"); if (pb) { pb.classList.toggle("on", onP); pb.setAttribute("aria-pressed", String(onP)); }
          return;
        }
        if (a.indexOf("ren:") === 0) {
          var sp = li.querySelector(".ename"); if (!sp || li.querySelector(".einput")) return;
          var inp = document.createElement("input"); inp.type = "text"; inp.className = "einput"; inp.maxLength = 40; inp.value = catName(c); inp.setAttribute("enterkeyhint", "done"); inp.setAttribute("aria-label", t("catPh"));
          sp.replaceWith(inp); inp.focus(); inp.select();
          var fini = false, fin = function (ok) {
            if (fini || !inp.parentNode) return; fini = true;
            var v = clean(inp.value, 40), s2 = document.createElement("span"); s2.className = "ename";
            if (ok && v && v !== catName(c)) { upCat(cid, { name: v }); changed(); }
            s2.textContent = catName(catOf(cid) || c); inp.replaceWith(s2);
          };
          inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); fin(true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fin(false); } });
          inp.addEventListener("blur", function () { fin(true); });
        } else if (a.indexOf("del:") === 0) {
          if (cats().length <= 1) { window.alert(t("lastCat")); return; }
          if (window.confirm(t("confirmDelCat").replace("{x}", catName(c)))) {
            bulkOk = Date.now() + 60000; delCat(cid); if (tab === cid) { tab = ""; lsSet("rg-myideas-tab-cur", curTab()); }
            order = order.filter(function (x) { return x !== cid; }); li.parentNode.removeChild(li); changed();
          }
        }
      });
    w.classList.add("editmode");
    w.onClose = save;
    var list = w.querySelector("#elist");
    list.addEventListener("pointerdown", function (e) {
      var h = e.target.closest(".handle"); if (!h || sorter || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault();
      var li = h.closest(".erow"), rows = [].slice.call(list.children);
      sd = { pid: e.pointerId, h: h }; sorter = makeSorter(rows, li, e.clientY, list.scrollHeight > list.clientHeight + 2 ? list : null);
      try { h.setPointerCapture(e.pointerId); } catch (e2) {}
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (e3) {}
    });
    function mv(e) { if (sorter && e.pointerId === sd.pid) { e.preventDefault(); sorter.move(e.clientY); } }
    function upE(e) {
      if (!sorter || e.pointerId !== sd.pid) return;
      var r = sorter.end(); sorter = null; sd = null;
      if (r.moved) { r.order.forEach(function (li) { list.appendChild(li); }); order = r.order.map(function (li) { return li.getAttribute("data-cat"); }); }
    }
    list.addEventListener("pointermove", mv); list.addEventListener("pointerup", upE); list.addEventListener("pointercancel", upE);
    list.addEventListener("keydown", function (e) { // keyboard: arrow up / down on a handle moves the list
      var h = e.target.closest && e.target.closest(".handle"); if (!h || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return; e.preventDefault();
      var li = h.closest(".erow"), sib = e.key === "ArrowUp" ? li.previousElementSibling : li.nextElementSibling; if (!sib) return;
      if (e.key === "ArrowUp") list.insertBefore(li, sib); else list.insertBefore(sib, li);
      order = [].map.call(list.children, function (x) { return x.getAttribute("data-cat"); }); h.focus();
    });
  }

  function bootLists() {
    GROUPS.forEach(function (g) { var p = pickerEl(g); if (p) p.addEventListener("click", function (e) { e.stopPropagation(); var same = menuOpen() && menuG === g; if (menuOpen()) closeMenu(); if (!same) openMenu(g); }); });
    var bp = $("box-picker");
    if (bp) bp.addEventListener("click", function (e) { e.stopPropagation(); if (boxMenuOpen()) closeBoxMenu(); else openBoxMenu(); });
    var bm = $("bmenu");
    if (bm) bm.addEventListener("click", function (e) {
      e.stopPropagation(); if (noClick) { noClick = false; return; }
      var b = e.target.closest("button[data-box]"); if (!b) return;
      boxAction(b.getAttribute("data-box"));
    });
    $("pmenu").addEventListener("click", function (e) {
      e.stopPropagation(); if (noClick) { noClick = false; return; } var b = e.target.closest("[data-pick]"); if (!b) return;
      menuAction(b.getAttribute("data-pick"));
    });
    bootMenuDrag();
    bootBoxDrag();
    document.addEventListener("click", function (e) { if (!e.target.closest(".listbars") && !e.target.closest("#sheet")) { if (menuOpen()) closeMenu(); if (boxMenuOpen()) closeBoxMenu(); } });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("sheet") && (menuOpen() || boxMenuOpen())) { closeMenu(); closeBoxMenu(); var focus = menuG ? pickerEl(menuG) : $("box-picker"); if (focus) focus.focus(); } });
  }

  /* ---------- items: swipe right = delete, swipe left = move. The gesture starts on the title, checkbox,
     padding, ☰, or price. A press that starts in .note is left to native text selection.
     Direction locks on the first clear axis: horizontal slides the row, vertical is native page scroll
     (touch-action: pan-y) and never marks the item. A vertical drag on ☰ reorders.
     A mouse drag on the title can still select text until it is clearly sideways. ---------- */
  function bootItemDrag() {
    var main = document.querySelector("main"), AXIS = 12, SWIPE = 0.35;
    function reset() {
      if (idrag) { unswipe(); if (idrag.sorter) idrag.sorter.end(); }
      var tip = $("drophint"); if (tip) tip.hidden = true;
      document.body.classList.remove("idragging"); idrag = null;
      if (needRender && !drag) { needRender = false; render(); }
    }
    function unswipe() {
      if (idrag && idrag.li) {
        idrag.li.classList.remove("swiping", "sw-r", "sw-l", "sw-go");
        idrag.li.style.removeProperty("--sx");
      }
    }
    function scrollOf(el) {
      var n = el ? el.parentNode : null;
      while (n && n !== document.body && n !== document.documentElement) {
        var st = window.getComputedStyle(n);
        if (/(auto|scroll|overlay)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 2) return n;
        n = n.parentNode;
      }
      return document.scrollingElement || document.documentElement;
    }
    function selInNote() {
      var sl = window.getSelection && window.getSelection(), n, el;
      if (!sl || sl.isCollapsed) return false;
      n = sl.anchorNode || sl.focusNode;
      el = n && (n.nodeType === 1 ? n : n.parentNode);
      return !!(el && el.closest && el.closest(".note"));
    }
    function fromNote(e) { return !!(e && e.target && e.target.closest && e.target.closest(".note")); }
    function clearSel() { var sl = window.getSelection && window.getSelection(); if (sl && !sl.isCollapsed) sl.removeAllRanges(); }
    function freeNoteTouch(li) {
      if (!li) return;
      li.style.touchAction = "auto";
    }
    function restoreNoteTouch(li) {
      if (!li) return;
      li.style.removeProperty("touch-action");
    }
    var noteTouchLi = null, noteSelKeep = null;
    function endNoteTouch() {
      if (!noteTouchLi) return;
      restoreNoteTouch(noteTouchLi);
      noteTouchLi = null;
    }
    function keepNoteSel(e) {
      var sl = window.getSelection && window.getSelection(), i, ranges = [];
      if (!sl || sl.isCollapsed) return;
      for (i = 0; i < sl.rangeCount; i++) ranges.push(sl.getRangeAt(i).cloneRange());
      noteSelKeep = { x: e.clientX, y: e.clientY, ranges: ranges };
    }
    function restoreNoteSel(e) {
      var sl, i, dx, dy;
      if (!noteSelKeep) return;
      dx = Math.abs((e && e.clientX || 0) - noteSelKeep.x);
      dy = Math.abs((e && e.clientY || 0) - noteSelKeep.y);
      sl = window.getSelection && window.getSelection();
      if (sl && sl.isCollapsed && dx + dy < 12) {
        sl.removeAllRanges();
        for (i = 0; i < noteSelKeep.ranges.length; i++) sl.addRange(noteSelKeep.ranges[i]);
      }
    }
    function capturePtr() {
      var el = idrag.cap && idrag.cap.setPointerCapture ? idrag.cap : idrag.li;
      try { el.setPointerCapture(idrag.pid); } catch (e2) { try { idrag.li.setPointerCapture(idrag.pid); } catch (e3) {} }
    }
    function armH() {
      if (!idrag || idrag.swipe || idrag.lifted) return;
      if (idrag.fromText && !idrag.fromNote) clearSel();
      idrag.swipe = true; idrag.axis = "h";
      idrag.li.classList.add("swiping");
      capturePtr();
    }
    function paintH(dx) {
      var w = idrag.li.offsetWidth || 1, go = Math.abs(dx) >= w * SWIPE;
      idrag.li.style.setProperty("--sx", dx + "px");
      idrag.li.classList.toggle("sw-r", dx > 0); idrag.li.classList.toggle("sw-l", dx < 0); idrag.li.classList.toggle("sw-go", go);
    }
    function beginLift() {
      if (!idrag || idrag.lifted || idrag.swipe) return;
      var li = idrag.li, ul = li.parentNode;
      if (!ul || (ul.id !== "list-active" && ul.id !== "list-done" && ul.id !== "list-ck")) return;
      idrag.lifted = true; idrag.axis = "v";
      idrag.f = ul.id === "list-done" ? "dord" : "order";
      idrag.sorter = makeSorter([].slice.call(ul.children), li, idrag.y, null);
      document.body.classList.add("idragging");
      capturePtr();
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (e3) {}
      var tip = $("drophint"); if (tip) { tip.textContent = t("dropHint"); tip.hidden = false; }
    }
    /* First clear axis wins (direction lock). A vertical drag scrolls the page and is never prevented,
       except a vertical drag on ☰, which reorders. Once vertical, it stays vertical so a scroll cannot become a swipe. */
    function follow(dx, dy) {
      if (!idrag || idrag.handled) return "";
      idrag._dx = dx; idrag._dy = dy;
      if (idrag.lifted) return "v";
      if (idrag.swipe) { paintH(dx); return "h"; }
      var adx = Math.abs(dx), ady = Math.abs(dy);
      if (!idrag.axis) {
        if (adx < AXIS && ady < AXIS) return "";
        if (adx > ady * 1.5) idrag.axis = "h";
        else if (ady > adx * 1.5) idrag.axis = "v";
        else return "";
      }
      if (idrag.axis === "v") {
        if (idrag.fromHandle && !idrag.sawCancel) { beginLift(); return idrag.lifted ? "v" : ""; }
        return "";
      }
      armH(); paintH(dx); return "h";
    }
    function track(e, fromHandle) {
      reset();
      var li = e.target.closest(".list > li[data-id]");
      var sc = scrollOf(li);
      idrag = { li: li, id: li.getAttribute("data-id"), x: e.clientX, y: e.clientY, pid: e.pointerId, type: e.pointerType, lifted: false, t: Date.now(), axis: "", fromHandle: !!fromHandle, fromNote: fromNote(e), fromText: e.pointerType === "mouse" && !!e.target.closest(".txt,.note,input,textarea"), cap: e.target && e.target.setPointerCapture ? e.target : li, scroller: sc, scrollTop: sc.scrollTop, winY: window.scrollY, _dx: 0, _dy: 0 };
    }
    main.addEventListener("pointerdown", function (e) {
      if (fromNote(e)) keepNoteSel(e);
    }, true);
    main.addEventListener("pointerdown", function (e) {
      var li = e.target.closest(".list > li[data-id]");       if (!li || li.querySelector(".ed") || editing) return;
      if (e.target.closest(".notetog, .filetog, .fchip, .fchipx, .fchipr")) return;
      if (fromNote(e) || selInNote()) {
        if (fromNote(e)) { noteTouchLi = li; freeNoteTouch(li); keepNoteSel(e); }
        return;
      }
      if (e.pointerType === "mouse" && e.button !== 0) return;
      var h = e.target.closest(".ihandle");
      if (h) { // ☰: horizontal = swipe, vertical = reorder.
        if (!li.parentNode || (li.parentNode.id !== "list-active" && li.parentNode.id !== "list-done" && li.parentNode.id !== "list-ck")) return;
        e.preventDefault(); hideHint(); track(e, true); return;
      }
      track(e, false);
    });
    document.addEventListener("pointermove", function (e) {
      if (!idrag || e.pointerId !== idrag.pid) return;
      if (idrag.fromNote || fromNote(e) || selInNote()) return;
      if (idrag.sawCancel && !idrag.swipe && !idrag.lifted) return;
      if (idrag.lifted) { e.preventDefault(); if (idrag.sorter) idrag.sorter.move(e.clientY); return; }
      var act = follow(e.clientX - idrag.x, e.clientY - idrag.y);
      if (idrag && idrag.lifted) { e.preventDefault(); if (idrag.sorter) idrag.sorter.move(e.clientY); return; }
      if (act === "h" || act === "v") e.preventDefault();
    });
    function endSwipe(d, sdx) {
      if (!d || d.handled) return;
      d.handled = true;
      noClick = true; setTimeout(function () { noClick = false; }, 400);
      var w = (d.li && d.li.offsetWidth) || 1, sid = d.id;
      reset();
      if (Math.abs(sdx) >= w * SWIPE) {
        var x = items[sid];
        if (sdx > 0 && x && !x.deleted) { delWithUndo(sid); if (navigator.vibrate) try { navigator.vibrate(10); } catch (e3) {} } // right = delete
        else if (sdx < 0 && x && !x.deleted) moveMenu(sid); // left = move to another list
      }
    }
    function endLift(d) {
      if (!d || d.handled) return;
      d.handled = true;
      noClick = true; setTimeout(function () { noClick = false; }, 400);
      var r = d.sorter ? d.sorter.end() : { moved: false, order: [] };
      d.sorter = null;
      var f = d.f;
      reset();
      if (r.moved) { setItemOrder(r.order.map(function (li) { return li.getAttribute("data-id"); }), f); changed(); }
    }
    function up(e) {
      endNoteTouch();
      restoreNoteSel(e);
      if (!idrag || e.pointerId !== idrag.pid || idrag.handled) return;
      var d = idrag;
      // A vertical pan cancels the pointer; touchend still has the distance. Once cancelled, stay vertical so the page scroll is not also a swipe.
      if (d.type === "touch" && e.type === "pointercancel") {
        d.sawCancel = true;
        if (!d.swipe && !d.lifted) d.axis = "v";
        return;
      }
      if (d.swipe || d.axis === "h") {
        var sdx = (e.type === "pointerup" && typeof e.clientX === "number") ? e.clientX - d.x : (d._dx || 0);
        endSwipe(d, sdx);
        return;
      }
      if (d.lifted) { endLift(d); return; }
      var moved = Math.abs(d._dx || 0) + Math.abs(d._dy || 0) > 8;
      var sl = window.getSelection && window.getSelection();
      if (moved || (sl && !sl.isCollapsed && String(sl).trim())) { noClick = true; setTimeout(function () { noClick = false; }, 400); }
      d.handled = true; reset();
    }
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    document.addEventListener("touchend", function (e) {
      endNoteTouch();
      if (!idrag || idrag.handled) return;
      var tch = e.changedTouches && e.changedTouches[0]; if (!tch) return;
      var dx = tch.clientX - idrag.x, dy = tch.clientY - idrag.y, d = idrag;
      d._dx = dx; d._dy = dy;
      // Mouse drags commit on pointerup. A touchend that belongs to a mouse (or a touch the pointer still owns)
      // must not finish the swipe early with a stale touch point. After the browser cancels the pointer, touchend is the one with the distance.
      if (d.type !== "touch" && !d.sawCancel) return;
      if (d.lifted) { if (d.sawCancel) endLift(d); return; }
      if (d.swipe || d.axis === "h") { if (d.sawCancel) endSwipe(d, dx); return; }
      d.handled = true; reset();
    }, { passive: true });
    document.addEventListener("touchmove", function (e) {
      if (!idrag || idrag.handled || idrag.sawCancel) return;
      if (idrag.fromNote || selInNote()) return;
      var tch = e.touches && e.touches[0]; if (!tch) return;
      if (idrag.lifted && idrag.sorter) { idrag.sorter.move(tch.clientY); return; }
      follow(tch.clientX - idrag.x, tch.clientY - idrag.y);
      if (idrag && idrag.lifted && idrag.sorter) idrag.sorter.move(tch.clientY);
    }, { passive: true });
    document.addEventListener("selectstart", function (e) {
      if (fromNote(e) || selInNote()) return;
      if (!idrag || idrag.handled) return;
      if (idrag.swipe || idrag.axis === "h" || idrag.lifted || idrag.fromHandle) e.preventDefault();
    }, true);
    main.addEventListener("dragstart", function (e) {
      if (fromNote(e)) return;
      if (idrag && e.target.closest && e.target.closest(".list > li")) e.preventDefault();
    });
    main.addEventListener("contextmenu", function (e) {
      if (fromNote(e) || selInNote()) return;
      if (idrag && (idrag.swipe || idrag.lifted) && e.target.closest(".list > li")) e.preventDefault();
    });
    main.addEventListener("click", function (e) {
      if (!fromNote(e)) return;
      restoreNoteSel(e);
      noteSelKeep = null;
    });
  }

  /* File restore: preview, then backup, then replace this device's lists. The helper writes only rg-myideas-* keys. */
  function restoreName(row) {
    if (row.name) return row.name;
    if (row.builtin === "ideas") return t("tabIdeas");
    if (row.builtin === "tasks") return t("tabTasks");
    if (row.builtin === "goals") return t("tabGoals");
    return row.id || "";
  }
  function restoreCount(n, oneKey, manyKey) { return String(n) + " " + t(n === 1 ? oneKey : manyKey); }
  function showRestore(parsed) {
    var R = window.RGMyIdeasRestore, sum, when, html;
    html = '<h3>' + esc(t("restoreTitle")) + '</h3><p class="restore-note">' + esc(t("restoreOnly")) + "</p>";
    if (!parsed || !parsed.ok) {
      html += '<p class="restore-note">' + esc(t(parsed && parsed.error === "read" ? "restoreRead" : "restoreBad")) + "</p>";
      html += '<div class="row"><button type="button" class="btn" data-s="x">' + esc(t("cancel")) + "</button></div>";
      sheet(html, function () { closeSheet(); });
      return;
    }
    sum = parsed.summary;
    when = sum.newestAt == null || !R ? "—" : R.formatWhen(sum.newestAt);
    if (parsed.createdAtLocal) html += '<p class="restore-meta">' + esc(t("restoreFileDate")) + ": " + esc(parsed.createdAtLocal) + "</p>";
    html += '<p class="restore-meta">' + esc(restoreCount(sum.listCount, "restoreList", "restoreLists")) + " · " + esc(restoreCount(sum.itemCount, "restoreItem", "restoreItems")) + "</p>";
    html += '<p class="restore-meta">' + esc(t("restoreNewest")) + ": " + esc(when) + "</p>";
    function lines(rows) {
      if (!rows.length) return "";
      return '<ul class="restore-lines">' + rows.map(function (row) {
        return '<li><span class="rn">' + esc(restoreName(row)) + '</span><span class="rc">' + esc(restoreCount(row.count, "restoreItem", "restoreItems")) + "</span></li>";
      }).join("") + "</ul>";
    }
    if (!sum.visible.length) html += '<p class="restore-note">' + esc(t("restoreEmpty")) + "</p>";
    else html += lines(sum.visible);
    if (sum.hidden.length) html += '<p class="restore-note">' + esc(t("restoreHidden")) + "</p>" + lines(sum.hidden);
    if (sum.builtinsMissing && sum.builtinsMissing.length) html += '<p class="restore-note">' + esc(t("restoreBuiltins")) + "</p>";
    html += '<div class="row"><button type="button" class="btn" data-s="x">' + esc(t("cancel")) + "</button>";
    if (uid) html += '<button type="button" class="btn pri" data-s="load">' + esc(t("restoreLoad")) + "</button>";
    html += "</div>";
    if (!uid) html += '<p class="restore-note">' + esc(t("restoreNeed")) + "</p>";
    sheet(html, function (a) {
      if (a !== "load") { closeSheet(); return; }
      closeSheet();
      loadRestore(parsed);
    });
  }
  function loadRestore(parsed) {
    var R = window.RGMyIdeasRestore, SS = window.RGSyncStatus, staged, wrote, k, x, vis, found;
    if (!R || !parsed || !parsed.ok) return;
    if (!uid) { toast(t("restoreNeed")); return; }
    staged = R.stage({ storage: localStorage, uid: uid, currentItems: items, nextItems: parsed.items, now: Date.now() });
    wrote = staged && staged.ok ? R.commit(localStorage, staged) : null;
    if (!wrote || !wrote.ok) { toast(t("restoreFail")); return; }
    var beforeItems = items;
    rememberSnap(true);
    fileGen++;
    armQuietRestore();
    restoreDoc = staged.items;
    items = SS && SS.adoptRestore ? SS.adoptRestore(restoreDoc, {}, Date.now(), beforeItems) : staged.items;
    seeded = true;
    pending = true;
    editing = null;
    holdBlocked = false;
    blockedCloud = null;
    syncErr = "";
    offline = false;
    uploadCut = false;
    if (SS && SS.sparseRestore && SS.sparseRestore(items, beforeItems)) { overwriteOk = 0; bulkOk = 0; }
    else { overwriteOk = Date.now() + ((SS && SS.BULK_MS) || 60000); bulkOk = overwriteOk; }
    lastT = 0;
    for (k in items) { x = items[k]; if (x && typeof x.at === "number" && x.at > lastT) lastT = x.at; }
    snap = stamp(items, null);
    vis = parsed.summary && parsed.summary.visible ? parsed.summary.visible : [];
    found = false;
    vis.forEach(function (r) { if (r.id === tab) found = true; });
    if (vis.length && !found) { tab = vis[0].id; lsSet("rg-myideas-tab-cur", tab); lsSet(gTabKey(1), tab); }
    saveLocal();
    render();
    sync();
    pushHistoryCloud();
    toast(t("restoreDone"));
  }
  function bootRestore() {
    var input = $("restore-file"), lab = $("restore-file-btn");
    if (!input || !window.RGMyIdeasRestore) return;
    if (lab) lab.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      input.click();
    });
    input.addEventListener("change", function () {
      var f = input.files && input.files[0];
      try { input.value = ""; } catch (e) {}
      if (!f) return;
      if (f.size > 5000000) { showRestore({ ok: false, error: "read" }); return; }
      var reader = new FileReader();
      reader.onload = function () { showRestore(window.RGMyIdeasRestore.parseText(String(reader.result || ""))); };
      reader.onerror = function () { showRestore({ ok: false, error: "read" }); };
      reader.readAsText(f);
    });
  }

  function unsyncedN() {
    var SS = window.RGSyncStatus;
    var since = parseInt(lsGet(lastSyncKey(uid)) || "", 10) || 0;
    var n = SS && SS.unsyncedCount ? SS.unsyncedCount(items, since) : (pending ? 1 : 0);
    return n || (pending ? 1 : 0);
  }
  function finishSignOut(proceed) {
    var SS = window.RGSyncStatus, who = uid;
    if (SS && who) {
      history = SS.pushHistory(history, items, Date.now(), true, { label: t("signOutLabel"), id: "signout-" + Date.now() });
      saveHistory();
      pushHistoryCloud();
      try { localStorage.setItem(cacheKey(who) + "-signout", JSON.stringify({ t: Date.now(), items: items, pending: true, seeded: !!seeded })); } catch (e) {}
      pending = true;
      saveLocal();
    }
    lsSet("rg-myideas-offer-open:" + who, null);
    toast(t("signOutSaved"));
    if (proceed) proceed();
    else if (A && A.logout) A.logout();
  }
  function askSignOut(proceed) {
    var SS = window.RGSyncStatus;
    if (!SS || !SS.openChoice) { finishSignOut(proceed); return; }
    SS.openChoice({
      question: t("signOutAsk").replace("{n}", String(unsyncedN())),
      yes: t("signOutStay"),
      no: t("signOutAnyway"),
      onYes: function () {},
      onNo: function () { finishSignOut(proceed); }
    });
  }
  function hasUnsynced() {
    if (pending) return true;
    if (!uid) return false;
    var c = jparse(lsGet(cacheKey(uid)), null);
    if (c && c.pending) return true;
    return unsyncedN() > 0;
  }
  function beginSignOut(proceed) {
    var SS = window.RGSyncStatus;
    function go() { if (proceed) proceed(); else if (A && A.logout) A.logout(); }
    function ask() { askSignOut(proceed); }
    var online = !(typeof navigator !== "undefined" && navigator.onLine === false);
    var gate = SS && SS.signOutGate ? SS.signOutGate({ pending: hasUnsynced(), online: online, pushed: false }) : (hasUnsynced() ? "ask" : "logout");
    if (gate === "logout") { go(); return; }
    if (!online) { ask(); return; }
    sync().then(function () {
      var again = SS && SS.signOutGate ? SS.signOutGate({ pending: hasUnsynced(), online: true, pushed: !hasUnsynced() }) : (!hasUnsynced() ? "logout" : "ask");
      if (again === "logout") { go(); return; }
      ask();
    }, ask);
  }
  function askMergeBack() {
    var SS = window.RGSyncStatus;
    if (!SS || !SS.openChoice || !uid) return;
    SS.openChoice({
      question: t("signInMerge"),
      yes: t("signInYes"),
      no: t("signInNo"),
      onYes: function () { pending = true; saveLocal(); sync(); },
      onNo: function () {}
    });
  }
  function bootSearch() {
    var el = $("list-search"), x = $("search-clear"), box = $("searchbox");
    if (!el) return;
    function sync() {
      var on = !!String(el.value || "");
      if (!on) searchOpen = false;
      if (x) x.hidden = !on;
      if (box) box.classList.toggle("hasq", on);
      var row = $("actrow"); if (row) row.hidden = !searchOpen;
      render();
    }
    el.addEventListener("input", sync);
    el.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); el.value = ""; sync(); }
    });
    if (x) x.addEventListener("click", function () { el.value = ""; sync(); });
  }
  /* The bottom גיבוי link saves a file from what is already on screen. It does not ask to sign in and it does not wait for the network. */
  function backupHasRows() {
    var k, x;
    for (k in (items || {})) {
      x = items[k];
      if (x && typeof x === "object" && !x.deleted) return true;
    }
    return false;
  }
  function downloadBackup() {
    var R = window.RGMyIdeasRestore, file, blob, a, when, stamp;
    if (!backupHasRows()) { toast(t("backupEmpty")); return; }
    if (!R || !R.buildFile) return;
    when = Date.now();
    file = R.buildFile(items || {}, when);
    blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    a = document.createElement("a");
    stamp = String(R.formatWhen(when) || "").replace(/[^\d]/g, "");
    a.href = URL.createObjectURL(blob);
    a.download = "listify-" + (stamp || "backup") + ".json";
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 1000);
  }
  function closeAppMenu() {
    var m = $("appmenu"), b = $("menu-btn");
    if (m) m.hidden = true;
    if (b) b.setAttribute("aria-expanded", "false");
  }
  function openAppMenu() {
    var m = $("appmenu"), b = $("menu-btn");
    if (!m) return;
    if (menuOpen()) closeMenu();
    if (boxMenuOpen()) closeBoxMenu();
    m.hidden = false;
    if (b) b.setAttribute("aria-expanded", "true");
  }
  /* The icon returns to the lists: close a sheet, a picker, the menu, and a search. */
  function goAppHome() {
    closeAppMenu();
    closeSheet();
    var bg = $("rgbg-sheet"); if (bg) bg.hidden = true;
    closeMenu();
    closeBoxMenu();
    editing = null;
    searchOpen = false;
    var s = $("list-search"); if (s) s.value = "";
    var row = $("actrow"); if (row) row.hidden = true;
    var x = $("search-clear"); if (x) x.hidden = true;
    render();
    try { window.scrollTo({ top: 0 }); } catch (e) {}
  }
  function openSearch() {
    searchOpen = true;
    render();
    var row = $("actrow"); if (row) row.hidden = false;
    var el = $("list-search");
    if (!el) return;
    var clr = $("search-clear"); if (clr) clr.hidden = !el.value;
    try { el.scrollIntoView({ block: "center" }); } catch (e) {}
    el.focus();
  }
  function focusAdd() {
    searchOpen = false;
    var s = $("list-search"); if (s) s.value = "";
    var row = $("actrow"); if (row) row.hidden = true;
    var clr = $("search-clear"); if (clr) clr.hidden = true;
    render();
    var el = document.querySelector("#addslot textarea[name=text]");
    if (!el) return;
    try { el.scrollIntoView({ block: "center" }); } catch (e2) {}
    el.focus();
  }
  function clickBar(sel) {
    var n = document.querySelector(sel);
    if (!n) return false;
    n.click();
    return true;
  }
  function runAppMenu(act) {
    closeAppMenu();
    if (act === "lang") { setTimeout(function () { clickBar(".rgtb-lang > .rgtb-b"); }, 30); return; }
    if (act === "zoom") { setTimeout(function () { clickBar(".rgtb-zoom > .rgtb-b"); }, 30); return; }
    if (act === "night") { if (!clickBar(".rgtb-theme")) clickBar("#theme-btn"); return; }
    if (act === "theme") { setTimeout(function () { clickBar(".rgtb-bg"); }, 30); return; }
    if (act === "search") { openSearch(); return; }
    if (act === "notes") { toggleAllNotes(); return; }
    if (act === "add") { focusAdd(); return; }
    if (act === "install") { if (window.__rgInstall && __rgInstall.click) __rgInstall.click(); return; }
    if (act === "acct") { setTimeout(function () { if (!clickBar(".rgtb .rgacc-btn")) clickBar(".rgacc-btn"); }, 30); return; }
    if (act === "about" || act === "support" || act === "feature" || act === "bug" || act === "feedback") { openHelpSheet(act); return; }
  }
  function installedDisplay() {
    try {
      if (navigator.standalone === true) return true;
      if (!window.matchMedia) return false;
      return window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches || window.matchMedia("(display-mode: minimal-ui)").matches;
    } catch (e) { return false; }
  }
  function paintInstallItem() {
    var b = $("menu-install");
    if (b) b.hidden = installedDisplay();
  }
  function bootAppMenu() {
    var home = $("app-home"), btn = $("menu-btn"), menu = $("appmenu");
    paintInstallItem();
    if (window.matchMedia) {
      ["standalone", "fullscreen", "minimal-ui"].forEach(function (mode) {
        var mq = window.matchMedia("(display-mode: " + mode + ")");
        if (mq.addEventListener) mq.addEventListener("change", paintInstallItem);
        else if (mq.addListener) mq.addListener(paintInstallItem);
      });
    }
    if (home) home.addEventListener("click", function () { goAppHome(); });
    if (btn) btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (menu && menu.hidden) openAppMenu(); else closeAppMenu();
    });
    if (menu) menu.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-menu]");
      if (b) { e.stopPropagation(); runAppMenu(b.getAttribute("data-menu")); return; }
      if (e.target.closest && e.target.closest("#print-btn, #restore-file-btn, #hist-btn, #backup-link")) closeAppMenu();
    });
    document.addEventListener("click", function (e) {
      if (!menu || menu.hidden) return;
      if (e.target.closest && (e.target.closest("#appmenu") || e.target.closest("#menu-btn"))) return;
      closeAppMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && menu && !menu.hidden && !$("sheet")) { closeAppMenu(); if (btn) btn.focus(); }
    });
  }
  function boot() {
    var main = document.querySelector("main");
    if (!main) return;
    try { bootRestore(); } catch (e) { setTimeout(function () { throw e; }); }
    try { bootAppMenu(); } catch (e) { setTimeout(function () { throw e; }); }
    try { bootSearch(); } catch (e) { setTimeout(function () { throw e; }); }
    try { bootLists(); } catch (e) { setTimeout(function () { throw e; }); } // the lists still load and show even if a control fails
    try { bootItemDrag(); } catch (e) { setTimeout(function () { throw e; }); }
    main.addEventListener("submit", function (e) {
      var f = e.target.closest("[data-add]"); if (!f) return; e.preventDefault();
      var sec = f.getAttribute("data-add"), ti = f.querySelector('[name="text"]'); if (!clean(ti.value, 200)) { ti.focus(); return; }
      var nf = f.querySelector('[name="note"]'), pf = f.querySelector('[name="price"]'), pr = pf ? parsePrice(pf.value) : null;
      if (typeof pr === "number" && isNaN(pr)) { pf.focus(); pf.select(); return; }
      add(sec, ti.value, nf ? nf.value : "", pr); f.reset(); f.querySelectorAll("input,textarea").forEach(function (i) { i.value = ""; }); growAll();
      changed();
      var n = document.querySelector('#addslot textarea[name="text"]'); if (n) n.focus();
    });
    main.addEventListener("keydown", function (e) {
      var f = e.target.closest && e.target.closest(".addform");
      if (f && e.key === "Escape") { e.preventDefault(); stopMic(); if (e.target && e.target.blur) e.target.blur(); return; }
      if (f && e.key === "Enter" && e.target.name === "text" && !e.isComposing) { e.preventDefault(); f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })); }
      if (e.target.classList && e.target.classList.contains("body") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.target.click(); }
      var ed = e.target.closest && e.target.closest("[data-ed]");
      if (ed) {
        if (e.key === "Escape") { e.preventDefault(); editing = null; render(); }
        else if (e.key === "Enter" && !e.isComposing && (e.target.tagName === "INPUT" || e.target.classList.contains("e-text"))) { e.preventDefault(); saveEdit(ed.getAttribute("data-ed")); }
      }
    });
    main.addEventListener("keydown", function (e) {
      if (!e.target.getAttribute || !e.target.getAttribute("data-price")) return;
      if (e.key === "Enter") { e.preventDefault(); if (commitPrice(e.target)) e.target.blur(); }
      else if (e.key === "Escape") { e.preventDefault(); var xx = items[e.target.getAttribute("data-price")]; e.target.value = xx && typeof xx.price === "number" ? String(xx.price) : ""; e.target.classList.remove("bad"); e.target.blur(); sumNow(); }
    });
    main.addEventListener("focusout", function (e) { if (!rendering && e.target.getAttribute && e.target.getAttribute("data-price")) commitPrice(e.target); });
    main.addEventListener("input", function (e) {
      if (e.target.classList && (e.target.classList.contains("e-note") || e.target.classList.contains("notein"))) { paintNoteMax(e.target); return; }
      if (e.target.classList && e.target.classList.contains("grow")) { if (/[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/[\r\n]+/g, " "); grow(e.target); }
    });
    window.addEventListener("resize", growAll);
    main.addEventListener("input", function (e) { if (e.target.getAttribute && e.target.getAttribute("data-price")) { e.target.classList.remove("bad"); sumNow(); } });
    main.addEventListener("toggle", function (e) { if (e.target.classList && e.target.classList.contains("donebox")) doneOpen[e.target.getAttribute("data-sec")] = e.target.open; }, true);
    main.addEventListener("change", function (e) {
      var inp = e.target;
      if (!inp || !inp.classList || !inp.classList.contains("finput")) return;
      var li = inp.closest && inp.closest("[data-id]");
      var id = li && li.getAttribute("data-id");
      var picked = inp.files ? [].slice.call(inp.files) : [];
      inp.value = "";
      if (id && picked.length) queueFiles(id, picked);
    });
    main.addEventListener("click", function (e) {
      var micBtn = e.target.closest && e.target.closest("[data-mic]");
      if (micBtn) { e.preventDefault(); toggleMic(micBtn); return; }
      if (noClick && e.target.closest(".list")) { noClick = false; e.preventDefault(); return; }
      if (e.target.closest && e.target.closest(".note")) return;
      if (e.target.closest && e.target.closest(".fatt")) {
        var why = filesApi() && filesApi().blockReason && filesApi().blockReason();
        if (why) { e.preventDefault(); toast(why); return; }
      }
      var b = e.target.closest("[data-a]"); if (!b) return;
      var a = b.getAttribute("data-a");
      var li = b.closest("[data-id]"), id = li && li.getAttribute("data-id"), x = id && items[id]; if (!x) return;
      if (a === "move") { moveMenu(id); return; }
      if (a === "trash") { delWithUndo(id); return; }
      if (a === "ck") { toggleCk(id); changed(); return; }
      if (a === "note") { toggleItemNote(id); return; }
      if (a === "files") { toggleItemFiles(id); return; }
      if (a === "fopen") { openAttached(id, b.getAttribute("data-fid")); return; }
      if (a === "frename") { renameAttached(id, b.getAttribute("data-fid")); return; }
      if (a === "fdel") { removeAttached(id, b.getAttribute("data-fid")); return; }
      if (a === "edit") { if (e.target.closest && e.target.closest(".note")) return; editing = id; render(); }
      else if (a === "save") saveEdit(id);
      else if (a === "cancel") { editing = null; render(); }
      else if (a === "del") askDel(id);
    });
    M.onLang(function () { paintLegal(); render(); if (helpKind) openHelpSheet(helpKind); });
    var hb = $("hist-btn"); if (hb) hb.addEventListener("click", function () { openHistory(); });
    var bl = $("backup-link"); if (bl) bl.addEventListener("click", function () { downloadBackup(); });
    var na = $("notes-all"); if (na) na.addEventListener("click", function () { toggleAllNotes(); });
    window.addEventListener("pagehide", function () { rememberSnap(false); });
    window.RGBeforeLogout = function (proceed) {
      if (!uid || !hasUnsynced()) return true;
      beginSignOut(proceed);
      return false;
    };
    document.addEventListener("click", function (e) {
      var out = e.target && e.target.closest && e.target.closest(".rgacc-back [data-a=out]");
      if (out && uid && hasUnsynced()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        beginSignOut(function () {
          var back = document.querySelector(".rgacc-back");
          var done = function () { if (back) back.hidden = true; };
          if (A && A.logout) A.logout().then(done, done);
          else done();
        });
        return;
      }
    }, true);
    document.addEventListener("click", function (e) {
      var b = e.target && e.target.closest && e.target.closest("[data-a=loadcloud]");
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      if (window.RGSyncStatus) RGSyncStatus.openLoadAsk({ onYes: loadFromCloud });
    }, true);
    try { new MutationObserver(function () { injectLoadBtn(); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
    if (window.RGSyncStatus && RGSyncStatus.watchCloudUpdated) RGSyncStatus.watchCloudUpdated(function () { paintLastSync(); });
    function onUser(u) {
      var id = u ? u.id : "guest"; if (id === uid) { markUpdateReady(); return; }
      if (id === "guest" && uid && uid !== "guest") {
        var c = jparse(lsGet(cacheKey(uid)), null);
        var plan = window.RGSyncStatus && RGSyncStatus.signOutPlan ? RGSyncStatus.signOutPlan(c) : { backup: !!(c && c.items), dropCache: !c || !c.pending, keepCache: !!(c && c.pending) };
        if (plan.backup && c && c.items) {
          try { localStorage.setItem(cacheKey(uid) + "-signout", JSON.stringify({ t: Date.now(), items: c.items, pending: !!c.pending, seeded: !!c.seeded })); } catch (e) {}
        }
        if (plan.dropCache) lsSet(cacheKey(uid), null); // pending changes stay in the cache and in the sign-out backup
      }
      if (!id && window.RGSyncStatus) RGSyncStatus.closeDeletion();
      uid = id; editing = null; offline = false; syncErr = ""; failN = 0; holdBlocked = false; blockedCloud = null; uploadCut = false; nextTry = 0; overwriteOk = 0; if (uid && uid !== "guest") keepPreupgrade(); loadLocal(); loadHistory(); render();
      markUpdateReady();
      if (uid && uid !== "guest") {
        var offer = jparse(lsGet(cacheKey(uid) + "-signout"), null);
        if (offer && offer.pending && lsGet("rg-myideas-offer-open:" + uid) !== "1") {
          lsSet("rg-myideas-offer-open:" + uid, "1");
          askMergeBack();
        }
        sync();
      } else setStatus();
    }
    if (A && A.user) {
      onUser(A.user());
      if (A.onChange) A.onChange(onUser);
      if (A.ready && A.ready.then) A.ready.then(function () { onUser(A.user()); if (!uid) setStatus(); });
    } else {
      onUser(null);
    }
    if (!uid) setStatus();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
