/* Yomanli / יומןלי (yomanli/) — public journal. Guest entries stay on this device. Signed-in entries use
   Appwrite app "pubyomanli", readable and writable by that user only. Starts empty.
   A large deletion asks before it is uploaded (yomanli/rg-sync-status.js). כן, העלי לענן uploads.
   לא, שחזרי מחיקות puts cloud entries back, keeps newer local edits and additions, then syncs.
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

  var view = lsGet("rg-pub-yomanli-view") === "topic" ? "topic" : "day";
  var statOpen = lsGet("rg-pub-yomanli-stat") !== "0";
  var filt = "", q = "", editId = null, msg = "", deferred = false, pickTopic = lsGet("rg-pub-yomanli-topic") || "";
  var S = RGStore("pubyomanli", { onChange: function () { render(); }, onStatus: setStatus, busy: typing });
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
    lsSet("rg-pub-yomanli-stat", statOpen ? "1" : "0");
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

  function topics() { return S.list("topic").sort(function (a, b) { return String(a.name).localeCompare(String(b.name), loc()); }); }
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
    if (view === "topic") groups.sort(function (a, b) { if (a.k === "__none") return 1; if (b.k === "__none") return -1; return topicName(a.k).localeCompare(topicName(b.k), loc()); });
    groups.forEach(function (g) {
      var lab = view === "day" ? dayLabel(g.k) : (g.k === "__none" ? t("noTopic") : topicName(g.k));
      h += '<div class="day">' + esc(lab) + " · " + g.items.length + '</div><ul class="list">' + g.items.map(function (x) { return entryLi(x, view === "day"); }).join("") + "</ul>";
    });
    return h + "</section>";
  }
  function panelTopics() {
    var tp = topics(), cnt = {};
    S.list("entry").forEach(function (x) { if (x.topic) cnt[x.topic] = (cnt[x.topic] || 0) + 1; });
    var h = '<section class="card sec"><details class="jtopics"><summary><h2>' + esc(t("topicsTitle")) + " (" + tp.length + ")</h2></summary>" +
      '<form data-form="t" class="row2"><input class="inp" name="name" maxlength="60" placeholder="' + esc(t("phTopic")) + '"><button class="btn pri" type="submit">' + esc(t("add")) + "</button></form>";
    if (!tp.length) h += '<p class="empty">' + esc(t("noTopics")) + "</p>";
    else h += '<ul class="list">' + tp.map(function (x) {
      return '<li><span class="grow">' + esc(x.name) + '<span class="meta">' + (cnt[x.id] || 0) + " " + esc(t("entriesN")) + '</span></span><button class="btn sm" type="button" data-a="ren" data-id="' + esc(x.id) + '">✎</button><button class="btn sm dng" type="button" data-a="delT" data-id="' + esc(x.id) + '" aria-label="' + esc(t("del")) + '">🗑</button></li>';
    }).join("") + "</ul>";
    return h + '<div class="btns"><button class="btn sm" type="button" data-a="export">⬇ ' + esc(t("export")) + "</button></div></details></section>";
  }

  function render(force) {
    var panels = $("panels"); if (!panels) return;
    if (!S.uid()) { panels.innerHTML = ""; setStatus(); return; }
    if (!force && typing()) { deferred = true; setStatus(); return; }
    deferred = false;
    var keep = {}; panels.querySelectorAll("form [name]").forEach(function (i) { keep[i.closest("form").getAttribute("data-form") + "/" + i.name] = i.value; });
    var open = !!panels.querySelector("details.jtopics[open]");
    panels.innerHTML = panelWrite() + panelList() + panelTopics();
    panels.querySelectorAll("form [name]").forEach(function (i) { var v = keep[i.closest("form").getAttribute("data-form") + "/" + i.name]; if (v && i.tagName !== "SELECT") i.value = v; });
    if (open) panels.querySelector("details.jtopics").open = true;
    newRow(); setStatus();
  }
  function newRow() { var s = $("panels").querySelector('[data-a="pick"]'), r = $("newTopicRow"); if (s && r) r.classList.toggle("hidden", s.value !== "__new"); }
  function findTopic(name) { var n = name.toLowerCase(); return topics().filter(function (x) { return String(x.name).toLowerCase() === n; })[0]; }
  function addTopic(name) { name = clean(name, 60); if (!name) return ""; var ex = findTopic(name); return ex ? ex.id : S.add({ kind: "topic", name: name }); }

  function exportJson() {
    var data = { app: "Yomanli", exported: new Date().toISOString(), topics: topics().map(function (x) { return { id: x.id, name: x.name }; }),
      entries: entries().map(function (x) { return { date: new Date(x.created).toISOString(), topic: x.topic ? topicName(x.topic) : "", text: x.text }; }) };
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "journalify-" + dayKey() + ".json"; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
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
    lsSet("rg-pub-yomanli-view", view);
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
      if (e.target.closest && (e.target.closest("#appmenu") || e.target.closest("#menu-btn"))) return;
      closeAppMenu();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && menu && !menu.hidden) { closeAppMenu(); if (btn) btn.focus(); }
    });
  }

  function boot() {
    var panels = $("panels");
    panels.addEventListener("focusout", function () { setTimeout(function () { if (deferred && !typing()) render(); }, 0); });
    panels.addEventListener("change", function (e) {
      var a = e.target.getAttribute("data-a");
      if (a === "pick") { if (e.target.value !== "__new") { pickTopic = e.target.value; lsSet("rg-pub-yomanli-topic", pickTopic); } newRow(); if (e.target.value === "__new") { var n = panels.querySelector('[name="newTopic"]'); if (n) n.focus(); } }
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
        pickTopic = tp; lsSet("rg-pub-yomanli-topic", tp);
        f.text.value = ""; if (f.newTopic) f.newTopic.value = "";
        S.add({ kind: "entry", text: text, topic: tp, day: dayKey() });
        msg = t("saved"); document.activeElement && document.activeElement.blur && document.activeElement.blur(); render(true);
        setTimeout(function () { msg = ""; if (!typing()) render(); }, 4000);
      } else if (kind === "e") {
        var id = f.getAttribute("data-id"), tx = clean(f.text.value, 5000); if (!tx) { f.text.focus(); return; }
        S.upd(id, { text: tx, topic: f.topic.value || null, edited: Date.now() }); editId = null; document.activeElement.blur(); render(true);
      } else if (kind === "t") {
        var nm = clean(f.name.value, 60); if (!nm) return;
        if (findTopic(nm)) { alert(t("topicExists")); return; }
        f.name.value = ""; addTopic(nm); document.activeElement.blur(); render(true);
      }
    });
    panels.addEventListener("click", function (e) {
      var b = e.target.closest("[data-a]"); if (!b || b.tagName === "SELECT" || b.tagName === "INPUT") return;
      var a = b.getAttribute("data-a"), id = b.getAttribute("data-id");
      if (a === "stat") { toggleStat(); }
      else if (a === "view") { view = b.getAttribute("data-v"); lsSet("rg-pub-yomanli-view", view); render(true); }
      else if (a === "edit") { editId = id; render(true); var ta = panels.querySelector('form[data-form="e"] textarea'); if (ta) ta.focus(); }
      else if (a === "cancel") { editId = null; render(true); }
      else if (a === "del") { if (confirm(t("confirmDel"))) { S.del(id); if (editId === id) editId = null; render(true); } }
      else if (a === "delT") { if (confirm(t("confirmDelT").replace("{n}", topicName(id)))) { S.del(id); if (filt === id) filt = ""; render(true); } }
      else if (a === "ren") { var x = S.get(id); if (!x) return; var nm = prompt(t("renameQ"), x.name); nm = clean(nm, 60); if (nm && nm !== x.name) { var ex = findTopic(nm); if (ex && ex.id !== id) { alert(t("topicExists")); return; } S.upd(id, { name: nm }); render(true); } }
      else if (a === "export") exportJson();
    });
    try { bootAppMenu(); } catch (e) { setTimeout(function () { throw e; }); }
    M.onLang(function () { paintMenuChrome(); render(true); });
    render(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
