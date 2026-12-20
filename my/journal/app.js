/* Journalify / יומןלי (my/journal/) — private, per-user journal. Data goes through rg-store.js (Appwrite row
   app="myjournal", key="items", localStorage rg-myjournal-v1:<user id>). A large deletion asks before upload.
   Item kinds:
     topic { name }                                   a topic the user created
     entry { text, topic?: <topic id>, day }          one paragraph; created = date/time it was written */
(function () {
  "use strict";
  var M = window.RGMy, t = M.t;
  function $(id) { return document.getElementById(id); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function clean(s, n) { return String(s || "").replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n); }
  function pad(n) { return String(n).padStart(2, "0"); }
  function dayKey(d) { d = d || new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function loc() { return M.lang() === "he" ? "he-IL" : "en-GB"; }

  var view = lsGet("rg-myjournal-view") === "topic" ? "topic" : "day";
  var statOpen = lsGet("rg-myjournal-stat") !== "0";
  var filt = "", q = "", editId = null, msg = "", deferred = false, pickTopic = lsGet("rg-myjournal-topic") || "";
  /* Topic editor, same menu as Listify's categories: ⋮ then סידור / שינוי שם / מחיקה, ▲▼ and ☰, ＋ to add.
     Order is a pos field on the topic item (the same items row). No new storage key. */
  var catOpen = false, bmOpt = null, bmMove = false, bmSort = null, noClick = false, quiet = 0;
  var BUILD = "rg-myjournal-v23";
  var S = RGStore("myjournal", { onChange: function () { if (!quiet) render(); }, onStatus: setStatus, busy: typing });
  function typing() { var a = document.activeElement; return !!(a && a.closest && a.closest("#panels") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); }
  function applyStatChrome() {
    var slot = document.querySelector(".syncslot"), s = $("status"), b = slot && slot.querySelector(".synctog"), peek = slot && slot.querySelector(".syncpeek");
    if (!slot || !s) return;
    var attn = s.classList.contains("off"), has = !!(s.textContent || attn);
    slot.hidden = !has;
    slot.classList.toggle("shut", !statOpen);
    slot.classList.toggle("attn", attn);
    if (peek) peek.textContent = t("statusPeek");
    if (b) {
      b.setAttribute("aria-expanded", statOpen ? "true" : "false");
      b.setAttribute("aria-label", t(statOpen ? "statusHide" : "statusShow"));
      var tip = s.title || s.textContent || "";
      if (tip) b.title = tip;
    }
  }
  function toggleStat() {
    statOpen = !statOpen;
    lsSet("rg-myjournal-stat", statOpen ? "1" : "0");
    applyStatChrome();
  }
  function setStatus() {
    var s = $("status"); if (!s) return;
    var st = S.state(), SS = window.RGSyncStatus;
    if (!SS) { s.className = "status" + (st === "offline" ? " off" : ""); s.textContent = st ? t(st) : ""; }
    else {
      SS.fillStatus(s, st, st && st !== "blocked" ? t(st) : "");
      if (st === "blocked") SS.openDeletion({ onYes: function () { S.confirmBulk(); }, onNo: function () { S.restoreBulk(); } });
      else SS.closeDeletion();
    }
    applyStatChrome();
  }

  /* Topics with no pos stay in name order, which is how they were listed before reorder existed.
     After a reorder every topic has pos, and that order syncs with the topic record. */
  function topicRank(x) { return x && typeof x.pos === "number" ? x.pos : 1e15; }
  function topics() {
    return S.list("topic").sort(function (a, b) {
      var d = topicRank(a) - topicRank(b);
      if (d) return d;
      var c = String(a.name).localeCompare(String(b.name), loc());
      if (c) return c;
      return (a.created || 0) - (b.created || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  }
  function topicName(id) { var x = id && S.get(id); return x && x.kind === "topic" ? x.name : t("noTopic"); }
  function entries() { return S.list("entry").sort(function (a, b) { return b.created - a.created; }); }
  function dayLabel(k) {
    var y = dayKey(new Date(Date.now() - 86400000));
    if (k === dayKey()) return t("today"); if (k === y) return t("yesterday");
    var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString(loc(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }
  function timeOf(ts) { return new Date(ts).toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" }); }
  function topicOptions(sel, withNew) {
    var o = '<option value="">' + esc(t("noTopic")) + "</option>";
    topics().forEach(function (x) { o += '<option value="' + esc(x.id) + '"' + (x.id === sel ? " selected" : "") + ">" + esc(x.name) + "</option>"; });
    if (withNew) o += '<option value="__new">' + esc(t("newTopicOpt")) + "</option>";
    return o;
  }

  function panelWrite() {
    if (pickTopic && !S.get(pickTopic)) pickTopic = "";
    return '<section class="card sec"><h2>' + esc(t("writeTitle")) + "</h2>" +
      '<form data-form="w"><label class="fld"><span>' + esc(t("para")) + '</span><textarea class="inp" name="text" rows="5" maxlength="5000" placeholder="' + esc(t("phPara")) + '"></textarea></label>' +
      '<label class="fld"><span>' + esc(t("topic")) + '</span><select class="inp sel" name="topic" data-a="pick">' + topicOptions(pickTopic, true) + "</select></label>" +
      '<label class="fld hidden" id="newTopicRow"><span>' + esc(t("newTopicName")) + '</span><input class="inp" name="newTopic" maxlength="60" placeholder="' + esc(t("phTopic")) + '"></label>' +
      '<button class="btn pri big" type="submit">' + esc(t("save")) + "</button></form>" +
      (msg ? '<div class="saved">' + esc(msg) + "</div>" : "") + "</section>";
  }
  function entryLi(x, showTopic) {
    if (editId === x.id) {
      return '<li class="jentry"><form data-form="e" data-id="' + esc(x.id) + '" class="grow">' +
        '<textarea class="inp" name="text" rows="5" maxlength="5000">' + esc(x.text) + "</textarea>" +
        '<label class="fld"><span>' + esc(t("topic")) + '</span><select class="inp sel" name="topic">' + topicOptions(x.topic || "", false) + "</select></label>" +
        '<div class="btns"><button class="btn pri sm" type="submit">' + esc(t("saveEdit")) + '</button><button class="btn sm" type="button" data-a="cancel">' + esc(t("cancel")) + "</button></div></form></li>";
    }
    var meta = timeOf(x.created) + (showTopic ? " · " + esc(topicName(x.topic)) : " · " + esc(dayLabel(x.day || dayKey(new Date(x.created)))));
    if (x.edited) meta += " · " + esc(t("edited"));
    return '<li class="jentry"><div class="grow"><span class="meta">' + meta + '</span><p class="jtext">' + esc(x.text) + "</p>" +
      '<div class="btns"><button class="btn sm" type="button" data-a="edit" data-id="' + esc(x.id) + '">✎ ' + esc(t("edit")) + '</button><button class="btn sm dng" type="button" data-a="del" data-id="' + esc(x.id) + '">🗑 ' + esc(t("del")) + "</button></div></div></li>";
  }
  function panelList() {
    var all = entries(), ql = q.trim().toLowerCase();
    var list = all.filter(function (x) { return (!filt || (filt === "__none" ? !x.topic || !S.get(x.topic) : x.topic === filt)) && (!ql || String(x.text).toLowerCase().indexOf(ql) > -1); });
    var h = '<section class="card sec"><div class="jhead"><h2>' + esc(t("myLog")) + " <small>(" + all.length + ")</small></h2>" +
      '<div class="syncslot"><div class="status" id="status" role="status" aria-live="polite"></div><span class="syncpeek"></span>' +
      '<button type="button" class="synctog" data-a="stat" aria-expanded="' + (statOpen ? "true" : "false") + '" aria-label="' + esc(t(statOpen ? "statusHide" : "statusShow")) + '">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button></div></div>' +
      '<div class="chips" role="group"><button type="button" data-a="view" data-v="day" aria-pressed="' + (view === "day") + '">📅 ' + esc(t("byDay")) + '</button><button type="button" data-a="view" data-v="topic" aria-pressed="' + (view === "topic") + '">🏷 ' + esc(t("byTopic")) + "</button></div>" +
      '<div class="row2 jfilters"><select class="inp sel" data-a="filt"><option value="">' + esc(t("allTopics")) + "</option>";
    topics().forEach(function (x) { h += '<option value="' + esc(x.id) + '"' + (filt === x.id ? " selected" : "") + ">" + esc(x.name) + "</option>"; });
    h += '<option value="__none"' + (filt === "__none" ? " selected" : "") + ">" + esc(t("noTopic")) + "</option></select>" +
      '<input class="inp" type="search" data-a="q" value="' + esc(q) + '" placeholder="' + esc(t("search")) + '"></div>';
    if (!all.length) return h + '<p class="empty">' + esc(t("noEntries")) + "</p></section>";
    if (!list.length) return h + '<p class="empty">' + esc(t("noMatch")) + "</p></section>";
    var groups = [], idx = {};
    list.forEach(function (x) {
      var k = view === "day" ? (x.day || dayKey(new Date(x.created))) : (x.topic && S.get(x.topic) ? x.topic : "__none");
      if (!(k in idx)) { idx[k] = groups.length; groups.push({ k: k, items: [] }); }
      groups[idx[k]].items.push(x);
    });
    if (view === "topic") {
      var order = topics().map(function (x) { return x.id; });
      groups.sort(function (a, b) {
        if (a.k === "__none") return 1; if (b.k === "__none") return -1;
        var ia = order.indexOf(a.k), ib = order.indexOf(b.k);
        return (ia < 0 ? 1e15 : ia) - (ib < 0 ? 1e15 : ib);
      });
    }
    groups.forEach(function (g) {
      var lab = view === "day" ? dayLabel(g.k) : (g.k === "__none" ? t("noTopic") : topicName(g.k));
      h += '<div class="day">' + esc(lab) + " · " + g.items.length + '</div><ul class="list">' + g.items.map(function (x) { return entryLi(x, view === "day"); }).join("") + "</ul>";
    });
    return h + "</section>";
  }
  function panelTopics() {
    var tp = topics(), label = filt && S.get(filt) ? topicName(filt) : t("allTopics");
    return '<section class="card sec"><details class="jtopics"><summary><h2>' + esc(t("topicsTitle")) + " (" + tp.length + ")</h2></summary>" +
      '<div class="listbar jcatbar" id="boxbar">' +
      '<button type="button" class="picker boxpick' + (tp.length ? "" : " empty") + '" id="box-picker" aria-haspopup="listbox" aria-expanded="' + (catOpen ? "true" : "false") + '" aria-controls="bmenu" aria-label="' + esc(t("catLabel") + ": " + label) + '">' +
      '<span class="pname" id="box-name">' + esc(label) + '</span>' +
      '<span class="pchev" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span></button>' +
      '<div class="pmenu" id="bmenu" role="listbox"' + (catOpen ? "" : " hidden") + "></div></div>" +
      '<div class="btns"><button class="btn sm" type="button" data-a="export">⬇ ' + esc(t("export")) + "</button></div></details></section>";
  }

  function paintBuild() {
    var el = $("build");
    if (el) el.textContent = BUILD.indexOf("rg-") === 0 ? BUILD.slice(3) : BUILD;
  }
  function render(force) {
    paintBuild();
    var panels = $("panels"); if (!panels) return;
    if (!S.uid()) { panels.innerHTML = ""; setStatus(); return; }
    if (bmSort) { setStatus(); return; }
    if (!force && typing()) { deferred = true; setStatus(); return; }
    deferred = false;
    var keep = {}; panels.querySelectorAll("form [name]").forEach(function (i) { keep[i.closest("form").getAttribute("data-form") + "/" + i.name] = i.value; });
    var open = catOpen || bmMove || !!panels.querySelector("details.jtopics[open]");
    var st = 0, menu = $("bmenu"), list = menu && menu.querySelector(".pm-list");
    if (list) st = list.scrollTop;
    panels.innerHTML = panelWrite() + panelList() + panelTopics();
    panels.querySelectorAll("form [name]").forEach(function (i) { var v = keep[i.closest("form").getAttribute("data-form") + "/" + i.name]; if (v && i.tagName !== "SELECT") i.value = v; });
    if (open) { var det = panels.querySelector("details.jtopics"); if (det) det.open = true; }
    fillCatMenu();
    var ul = $("bmenu") && $("bmenu").querySelector(".pm-list"); if (ul) ul.scrollTop = st;
    newRow(); setStatus();
  }
  function newRow() { var s = $("panels").querySelector('[data-a="pick"]'), r = $("newTopicRow"); if (s && r) r.classList.toggle("hidden", s.value !== "__new"); }
  function findTopic(name) { var n = name.toLowerCase(); return topics().filter(function (x) { return String(x.name).toLowerCase() === n; })[0]; }
  function addTopic(name) {
    name = clean(name, 60); if (!name) return "";
    var ex = findTopic(name); if (ex) return ex.id;
    var list = S.list("topic"), obj = { kind: "topic", name: name };
    if (list.some(function (x) { return typeof x.pos === "number"; })) {
      obj.pos = list.reduce(function (m, x) { return Math.max(m, typeof x.pos === "number" ? x.pos : -1); }, -1) + 1;
    }
    return S.add(obj);
  }

  function exportJson() {
    var data = { app: "Journalify", exported: new Date().toISOString(), topics: topics().map(function (x) { return { id: x.id, name: x.name }; }),
      entries: entries().map(function (x) { return { date: new Date(x.created).toISOString(), topic: x.topic ? topicName(x.topic) : "", text: x.text }; }) };
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "journalify-" + dayKey() + ".json"; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* Same reorder gesture as Listify: the lifted row follows the finger and the others slide aside. */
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
    function tick() {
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
  function closeSheet() { var w = $("sheet"); if (!w) return; w.parentNode.removeChild(w); }
  function sheet(html, onClick) {
    closeSheet();
    var w = document.createElement("div"); w.className = "sheetwrap"; w.id = "sheet";
    w.innerHTML = '<div class="sheet card" role="dialog" aria-modal="true">' + html + "</div>";
    document.body.appendChild(w);
    var opened = Date.now();
    w.addEventListener("click", function (e) {
      if (e.target !== w) { var b = e.target.closest("[data-s]"); if (b) onClick(b.getAttribute("data-s")); return; }
      if (Date.now() - opened < 450) return;
      closeSheet();
    });
    w.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
    var f = w.querySelector("input") || w.querySelector("button");
    if (f) setTimeout(function () { f.focus(); if (f.select) f.select(); }, 30);
    return w;
  }
  function nameSheet(title, value, isNew, done, ph) {
    ph = ph || t("catPh");
    var w = sheet('<h3>' + esc(title) + '</h3><form class="sform" autocomplete="off"><input type="text" class="s-name" maxlength="60" enterkeyhint="done" value="' + esc(value || "") + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">' +
      '<div class="row"><button type="submit" class="btn pri">' + esc(t(isNew ? "create" : "saveName")) + '</button><button type="button" class="btn" data-s="x">' + esc(t("cancel")) + "</button></div></form>",
      function (a) { if (a === "x") closeSheet(); });
    w.querySelector("form").addEventListener("submit", function (e) {
      e.preventDefault();
      var v = clean(w.querySelector(".s-name").value, 60);
      if (!v) { w.querySelector(".s-name").focus(); return; }
      closeSheet(); done(v);
    });
  }
  function closeCatMenu() {
    if (bmSort) return;
    catOpen = false; bmOpt = null; bmMove = false;
    var m = $("bmenu"), p = $("box-picker");
    if (m) m.hidden = true;
    if (p) p.setAttribute("aria-expanded", "false");
  }
  function fillCatMenu() {
    var m = $("bmenu"); if (!m || bmSort) return;
    var list = topics(), cur = filt && S.get(filt) ? filt : "";
    var st = m.querySelector(".pm-list") ? m.querySelector(".pm-list").scrollTop : 0;
    var head = '<div class="pm-head"><span class="pm-title">' + esc(bmMove ? t("moveNote") : t("catLabel")) + "</span>" +
      (bmMove ? '<button type="button" class="pm-edit on" data-box="mvend">' + esc(t("editDone")) + "</button>" : "") + "</div>";
    var rows = (list.length ? "" : '<li class="pm-empty">' + esc(t("noTopics")) + "</li>") + list.map(function (b, i) {
      var id = b.id, name = b.name, on = id === cur;
      if (bmMove) return '<li class="erow mvrow' + (on ? " cur" : "") + '" data-box="' + esc(id) + '"><span class="handle pm-h" aria-label="' + esc(t("dragHandle") + ": " + name) + '">☰</span>' +
        '<span class="pm-mname">' + esc(name) + "</span>" +
        '<button type="button" class="eic" data-box="upp:' + esc(id) + '"' + (i === 0 ? " disabled" : "") + ' aria-label="' + esc(t("moveUp") + ": " + name) + '">▲</button>' +
        '<button type="button" class="eic" data-box="dwn:' + esc(id) + '"' + (i === list.length - 1 ? " disabled" : "") + ' aria-label="' + esc(t("moveDown") + ": " + name) + '">▼</button></li>';
      var open = bmOpt === id;
      return '<li class="erow' + (on ? " cur" : "") + '" data-box="' + esc(id) + '">' +
        '<button type="button" class="popt pm-name" role="option" data-box="' + esc(id) + '" aria-selected="' + on + '"><span class="pn">' + esc(name) + '</span><span class="pk" aria-hidden="true">' + (on ? "✓" : "") + "</span></button>" +
        '<button type="button" class="eic pm-more' + (open ? " on" : "") + '" data-box="opt:' + esc(id) + '" aria-expanded="' + open + '" aria-label="' + esc(t("optMenu") + ": " + name) + '">⋮</button></li>' +
        (open ? '<li class="pm-opts" data-opts="' + esc(id) + '">' +
          '<button type="button" class="pm-oi" data-box="mov:' + esc(id) + '"><span aria-hidden="true">↕</span>' + esc(t("optMove")) + "</button>" +
          '<button type="button" class="pm-oi" data-box="ren:' + esc(id) + '"><span aria-hidden="true">✏️</span>' + esc(t("renameShort")) + "</button>" +
          '<button type="button" class="pm-oi pm-del" data-box="del:' + esc(id) + '"><span aria-hidden="true">🗑</span>' + esc(t("catDel")) + "</button></li>" : "");
    }).join("");
    m.innerHTML = head + '<ul class="pm-list' + (bmMove ? " editing" : "") + '">' + rows + "</ul>" +
      (bmMove ? "" : '<button type="button" class="popt padd" data-box="+">' + esc("＋ " + t("catAdd")) + "</button>");
    var ul = m.querySelector(".pm-list"); if (ul) ul.scrollTop = st;
    if (bmOpt != null && !bmMove) { var ob = m.querySelector(".pm-opts"); if (ob) try { ob.scrollIntoView({ block: "nearest" }); } catch (e) {} }
  }
  function setTopicOrder(ids) {
    quiet++;
    try {
      ids.forEach(function (id, n) {
        var x = S.get(id);
        if (x && x.pos !== n) S.upd(id, { pos: n });
      });
    } finally { quiet--; }
    render(true);
  }
  /* Deleting a topic asks first. Entries stay: their topic field is cleared, so they show under ללא נושא. */
  function deleteTopic(id) {
    var x = S.get(id); if (!x) return;
    if (!confirm(t("confirmDelT").replace("{n}", x.name || ""))) return;
    quiet++;
    try {
      S.list("entry").forEach(function (en) { if (en.topic === id) S.upd(en.id, { topic: null }); });
      S.del(id);
    } finally { quiet--; }
    if (filt === id) filt = "";
    if (pickTopic === id) { pickTopic = ""; lsSet("rg-myjournal-topic", ""); }
    bmOpt = null;
    closeCatMenu();
    render(true);
  }
  function catAction(p) {
    if (p === "+") {
      nameSheet(t("catAdd"), "", true, function (v) {
        if (findTopic(v)) { alert(t("topicExists")); return; }
        var id;
        quiet++;
        try { id = addTopic(v); } finally { quiet--; }
        if (!id) return;
        filt = id; pickTopic = id; lsSet("rg-myjournal-topic", id);
        closeCatMenu(); render(true);
      }, t("catPh"));
      return;
    }
    if (p === "mvend") { bmMove = false; fillCatMenu(); return; }
    if (p.indexOf("mov:") === 0) { bmOpt = null; bmMove = true; fillCatMenu(); var mv = $("bmenu"); if (mv) try { mv.scrollIntoView({ block: "nearest" }); } catch (e2) {} return; }
    if (p.indexOf("upp:") === 0 || p.indexOf("dwn:") === 0) {
      var mid = p.slice(4), ids = topics().map(function (b) { return b.id; }), bi = ids.indexOf(mid), bj = p.indexOf("upp:") === 0 ? bi - 1 : bi + 1;
      if (bi < 0 || bj < 0 || bj >= ids.length) return;
      ids.splice(bj, 0, ids.splice(bi, 1)[0]);
      setTopicOrder(ids);
      var mb = $("bmenu") && $("bmenu").querySelector('button[data-box="' + p + '"]');
      if (mb && !mb.disabled) mb.focus();
      else { var li2 = $("bmenu") && $("bmenu").querySelector('li[data-box="' + mid + '"]'); if (li2) li2.scrollIntoView({ block: "nearest" }); }
      return;
    }
    if (p.indexOf("opt:") === 0) { var oid = p.slice(4); bmOpt = bmOpt === oid ? null : oid; fillCatMenu(); return; }
    if (p.indexOf("ren:") === 0) {
      var rid = p.slice(4), rr = S.get(rid); if (!rr) return;
      bmOpt = null; fillCatMenu();
      nameSheet(t("catRename"), rr.name || "", false, function (v) {
        if (!v || v === (rr.name || "")) return;
        var ex = findTopic(v); if (ex && ex.id !== rid) { alert(t("topicExists")); return; }
        S.upd(rid, { name: v });
      }, t("catPh"));
      return;
    }
    if (p.indexOf("del:") === 0) { deleteTopic(p.slice(4)); return; }
    filt = p || "";
    render(true);
  }
  function bootCatDrag(panels) {
    var sd = null;
    panels.addEventListener("pointerdown", function (e) {
      var h = e.target.closest(".pm-h"); if (!h || !bmMove || bmSort || (e.pointerType === "mouse" && e.button !== 0)) return;
      var m = $("bmenu"); if (!m || !m.contains(h)) return;
      e.preventDefault(); e.stopPropagation();
      var list = m.querySelector(".pm-list"), li = h.closest("li"), rows = [].slice.call(list.children);
      sd = { pid: e.pointerId };
      bmSort = makeSorter(rows, li, e.clientY, m.scrollHeight > m.clientHeight + 2 ? m : null);
      try { h.setPointerCapture(e.pointerId); } catch (e2) {}
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (e3) {}
    });
    panels.addEventListener("pointermove", function (e) { if (bmSort && sd && e.pointerId === sd.pid) { e.preventDefault(); bmSort.move(e.clientY); } });
    function upE(e) {
      if (!bmSort || !sd || e.pointerId !== sd.pid) return;
      var r = bmSort.end(); bmSort = null; sd = null; noClick = true; setTimeout(function () { noClick = false; }, 350);
      if (r.moved) setTopicOrder(r.order.map(function (li) { return li.getAttribute("data-box"); })); else fillCatMenu();
    }
    panels.addEventListener("pointerup", upE);
    panels.addEventListener("pointercancel", upE);
  }

  /* Header menu, same drawer as Listify: the icon and ☰ stay on screen, and each row clicks a control that already exists. */
  function closeBarMenus() {
    document.querySelectorAll(".rgtb-menu").forEach(function (m) {
      m.hidden = true;
      var b = m.parentNode && m.parentNode.querySelector(".rgtb-b");
      if (b) b.setAttribute("aria-expanded", "false");
    });
  }
  function quietBar() {
    document.querySelectorAll(".rgtb .rgtb-b, .rgtb .rgacc-btn").forEach(function (n) { n.setAttribute("tabindex", "-1"); });
  }
  function closeAppMenu() {
    var m = $("appmenu"), b = $("menu-btn");
    if (m) m.hidden = true;
    if (b) b.setAttribute("aria-expanded", "false");
  }
  function openAppMenu() {
    var m = $("appmenu"), b = $("menu-btn");
    if (!m) return;
    closeBarMenus();
    if (catOpen) closeCatMenu();
    paintMenuChrome();
    m.hidden = false;
    if (b) b.setAttribute("aria-expanded", "true");
  }
  function goAppHome() {
    closeAppMenu();
    closeBarMenus();
    var bg = $("rgbg-sheet"); if (bg) bg.hidden = true;
    try { window.scrollTo({ top: 0 }); } catch (e) {}
  }
  function openTopics() {
    var d = document.querySelector("details.jtopics");
    if (!d) return;
    d.open = true;
    var sum = d.querySelector("summary");
    try { (sum || d).scrollIntoView({ block: "start" }); } catch (e) {}
  }
  function setView(v) {
    if (v !== "day" && v !== "topic") return;
    view = v;
    lsSet("rg-myjournal-view", view);
    render(true);
    var chips = document.querySelector(".chips");
    if (chips) try { chips.scrollIntoView({ block: "nearest" }); } catch (e) {}
  }
  function openSearch() {
    var el = document.querySelector('#panels [data-a="q"]');
    if (!el) return;
    try { el.scrollIntoView({ block: "center" }); } catch (e) {}
    el.focus();
  }
  function clickBar(sel) {
    var n = document.querySelector(sel);
    if (!n) return false;
    n.click();
    return true;
  }
  function installedDisplay() {
    try {
      if (navigator.standalone === true) return true;
      if (!window.matchMedia) return false;
      return window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches || window.matchMedia("(display-mode: minimal-ui)").matches;
    } catch (e) { return false; }
  }
  function paintMenuChrome() {
    ["app-home", "menu-btn"].forEach(function (id) {
      var n = $(id); if (!n) return;
      var lab = n.getAttribute("aria-label");
      if (lab) n.title = lab;
    });
    var inst = $("menu-install");
    if (inst) inst.hidden = installedDisplay();
    var day = $("menu-day"), topic = $("menu-topic");
    if (day) day.setAttribute("aria-checked", view === "day" ? "true" : "false");
    if (topic) topic.setAttribute("aria-checked", view === "topic" ? "true" : "false");
    var syncBtn = $("menu-sync"), syncLab = syncBtn && syncBtn.querySelector(".mlab");
    if (syncLab) syncLab.textContent = t(statOpen ? "statusHide" : "statusShow");
  }
  function runAppMenu(act) {
    closeAppMenu();
    if (act === "lang") { setTimeout(function () { clickBar(".rgtb-lang > .rgtb-b"); }, 30); return; }
    if (act === "zoom") { setTimeout(function () { clickBar(".rgtb-zoom > .rgtb-b"); }, 30); return; }
    if (act === "night") { if (!clickBar(".rgtb-theme")) clickBar("#theme-btn"); return; }
    if (act === "theme") { setTimeout(function () { clickBar(".rgtb-bg"); }, 30); return; }
    if (act === "export") { exportJson(); return; }
    if (act === "topics") { openTopics(); return; }
    if (act === "day") { setView("day"); return; }
    if (act === "topic") { setView("topic"); return; }
    if (act === "search") { openSearch(); return; }
    if (act === "sync") { toggleStat(); return; }
    if (act === "install") { clickBar("#install-btn"); return; }
    if (act === "acct") { setTimeout(function () { if (!clickBar(".rgtb .rgacc-btn")) clickBar(".rgacc-btn"); }, 30); return; }
  }
  function bootAppMenu() {
    var home = $("app-home"), btn = $("menu-btn"), menu = $("appmenu");
    paintMenuChrome();
    if (window.matchMedia) {
      ["standalone", "fullscreen", "minimal-ui"].forEach(function (mode) {
        try {
          var mq = window.matchMedia("(display-mode: " + mode + ")");
          if (mq.addEventListener) mq.addEventListener("change", paintMenuChrome);
          else if (mq.addListener) mq.addListener(paintMenuChrome);
        } catch (e) {}
      });
    }
    document.addEventListener("DOMContentLoaded", quietBar);
    setTimeout(quietBar, 0);
    setTimeout(quietBar, 400);
    if (home) home.addEventListener("click", function () { goAppHome(); });
    if (btn) btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (menu && menu.hidden) openAppMenu(); else closeAppMenu();
    });
    if (menu) menu.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-menu]");
      if (!b) return;
      e.stopPropagation();
      runAppMenu(b.getAttribute("data-menu"));
    });
    document.addEventListener("click", function (e) {
      if (!menu || menu.hidden) return;
      if (e.target.closest && (e.target.closest("#appmenu") || e.target.closest("#menu-btn") || e.target.closest(".rgtb-menu") || e.target.closest(".rgacc-back") || e.target.closest("#rgbg-sheet"))) return;
      closeAppMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && menu && !menu.hidden && !$("sheet")) { closeAppMenu(); if (btn) btn.focus(); }
    });
  }

  function boot() {
    var panels = $("panels");
    panels.addEventListener("focusout", function () { setTimeout(function () { if (deferred && !typing()) render(); }, 0); });
    panels.addEventListener("change", function (e) {
      var a = e.target.getAttribute("data-a");
      if (a === "pick") { if (e.target.value !== "__new") { pickTopic = e.target.value; lsSet("rg-myjournal-topic", pickTopic); } newRow(); if (e.target.value === "__new") { var n = panels.querySelector('[name="newTopic"]'); if (n) n.focus(); } }
      if (a === "filt") { filt = e.target.value; render(true); }
    });
    panels.addEventListener("input", function (e) {
      if (e.target.getAttribute("data-a") === "q") { q = e.target.value; var pos = e.target.selectionStart; render(true); var n = panels.querySelector('[data-a="q"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (er) {} } }
    });
    panels.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target, kind = f.getAttribute("data-form");
      if (kind === "w") {
        var text = clean(f.text.value, 5000); if (!text) { f.text.focus(); return; }
        var tp = f.topic.value;
        if (tp === "__new") { tp = addTopic(f.newTopic.value); if (!tp) { f.newTopic.focus(); return; } }
        pickTopic = tp; lsSet("rg-myjournal-topic", tp);
        f.text.value = ""; if (f.newTopic) f.newTopic.value = "";
        S.add({ kind: "entry", text: text, topic: tp, day: dayKey() });
        msg = t("saved"); document.activeElement && document.activeElement.blur && document.activeElement.blur(); render(true);
        setTimeout(function () { msg = ""; if (!typing()) render(); }, 4000);
      } else if (kind === "e") {
        var id = f.getAttribute("data-id"), tx = clean(f.text.value, 5000); if (!tx) { f.text.focus(); return; }
        S.upd(id, { text: tx, topic: f.topic.value || null, edited: Date.now() }); editId = null; document.activeElement.blur(); render(true);
      }
    });
    panels.addEventListener("click", function (e) {
      if (noClick) { noClick = false; return; }
      if (e.target.closest("#box-picker")) {
        e.stopPropagation();
        if (catOpen) closeCatMenu(); else { catOpen = true; var det = panels.querySelector("details.jtopics"); if (det) det.open = true; fillCatMenu(); var m = $("bmenu"), p = $("box-picker"); if (m) m.hidden = false; if (p) p.setAttribute("aria-expanded", "true"); var tail = m && (m.querySelector(".padd") || m); if (tail) try { tail.scrollIntoView({ block: "nearest" }); } catch (e1) {} }
        return;
      }
      var boxBtn = e.target.closest("button[data-box]");
      if (boxBtn && panels.contains(boxBtn)) { e.stopPropagation(); catAction(boxBtn.getAttribute("data-box")); return; }
      var b = e.target.closest("[data-a]"); if (!b || b.tagName === "SELECT" || b.tagName === "INPUT") return;
      var a = b.getAttribute("data-a"), id = b.getAttribute("data-id");
      if (a === "stat") { toggleStat(); }
      else if (a === "view") { view = b.getAttribute("data-v"); lsSet("rg-myjournal-view", view); render(true); }
      else if (a === "edit") { editId = id; render(true); var ta = panels.querySelector('form[data-form="e"] textarea'); if (ta) ta.focus(); }
      else if (a === "cancel") { editId = null; render(true); }
      else if (a === "del") { if (confirm(t("confirmDel"))) { S.del(id); if (editId === id) editId = null; render(true); } }
      else if (a === "export") exportJson();
    });
    panels.addEventListener("toggle", function (e) {
      var d = e.target;
      if (!d.classList || !d.classList.contains("jtopics") || d.open || bmSort) return;
      catOpen = false; bmMove = false; bmOpt = null;
    }, true);
    document.addEventListener("click", function (e) {
      if (e.target.closest(".jcatbar") || e.target.closest("#sheet")) return;
      if (catOpen) closeCatMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !$("sheet") && catOpen) { closeCatMenu(); var p = $("box-picker"); if (p) p.focus(); }
    });
    bootCatDrag(panels);
    try { bootAppMenu(); } catch (e) { setTimeout(function () { throw e; }); }
    M.onLang(function () { paintMenuChrome(); render(true); });
    render(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
