/* Phone-size checks for live Wealthify.
   Run: node wealthify/qa.browser.test.js
   Uses only live storage keys. Does not open the sandbox app. */
"use strict";
var http = require("http");
var fs = require("fs");
var path = require("path");
var ROOT = path.join(__dirname, "..");
var PORT = 8793;
module.paths.unshift(path.join(ROOT, "tests/node_modules"));

function typeOf(p) {
  if (p.endsWith(".html")) return "text/html; charset=utf-8";
  if (p.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (p.endsWith(".css")) return "text/css; charset=utf-8";
  if (p.endsWith(".json")) return "application/json";
  if (p.endsWith(".svg")) return "image/svg+xml";
  if (p.endsWith(".png")) return "image/png";
  if (p.endsWith(".woff2")) return "font/woff2";
  return "application/octet-stream";
}

function startServer() {
  return new Promise(function (resolve) {
    var server = http.createServer(function (req, res) {
      var rel = decodeURIComponent((req.url || "/").split("?")[0]);
      if (rel.endsWith("/")) rel += "index.html";
      var file = path.normalize(path.join(ROOT, rel));
      if (file.indexOf(ROOT) !== 0) { res.writeHead(403); res.end(); return; }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
      fs.readFile(file, function (err, buf) {
        if (err) { res.writeHead(404); res.end("missing"); return; }
        res.writeHead(200, { "content-type": typeOf(file), "cache-control": "no-store" });
        res.end(buf);
      });
    });
    server.listen(PORT, "127.0.0.1", function () { resolve(server); });
  });
}

var fail = 0;
function ok(msg) { console.log("ok " + msg); }
function bad(msg) { fail++; console.error("FAIL " + msg); }
function assert(cond, msg) { if (cond) ok(msg); else bad(msg); }

function hebrew(s) { return /[\u0590-\u05FF]/.test(s || ""); }

(async function () {
  var chromium;
  try { chromium = require("playwright").chromium; }
  catch (e) { chromium = require("playwright-core").chromium; }
  var server = await startServer();
  var browser = await chromium.launch({ channel: "chrome", headless: true });
  var page = await browser.newPage({ viewport: { width: 360, height: 800 }, locale: "en-US" });
  var errors = [];
  page.on("pageerror", function (e) { errors.push(e.message); });
  page.on("console", function (msg) { if (msg.type() === "error") errors.push(msg.text()); });

  await page.goto("http://127.0.0.1:" + PORT + "/wealthify/", { waitUntil: "domcontentloaded" });
  await page.evaluate(function () {
    localStorage.setItem("rg-lang", "he");
    localStorage.setItem("rg-wealth-answers-v2", JSON.stringify({
      v: 1, answers: { equity: "debt" }, completed: false, updated: "2026-01-01T00:00:00.000Z"
    }));
    localStorage.setItem("rg-wealth-list-wealth-v1", JSON.stringify({
      v: 1,
      items: [
        { id: "wealth-0", text: "מסחר במימון מלא", note: "", mark: null, noteOff: false },
        { id: "keep-me", text: "Keep this item", note: "", mark: null, noteOff: false }
      ]
    }));
    localStorage.setItem("rg-wealth-list-freedom-v1", JSON.stringify({ v: 1, items: [] }));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#home-tiles .hrow");

  var home = await page.evaluate(function () {
    return {
      title: document.title,
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      tiles: [].map.call(document.querySelectorAll("#home-tiles .tname"), function (n) { return n.textContent; }),
      menuLang: !!document.getElementById("menu-lang"),
      langHe: !!document.getElementById("lang-he"),
      footer: (document.querySelector("footer") || {}).textContent || "",
      priv: (document.querySelector(".privnote") || {}).textContent || "",
      body: document.body.innerText,
      answers: localStorage.getItem("rg-wealth-answers-v2"),
      sandboxAnswers: localStorage.getItem("rg-wealth-sbx-answers-v1"),
      build: (document.getElementById("build") || {}).textContent || ""
    };
  });
  assert(home.title === "Wealthify", "tab title is Wealthify");
  assert(home.lang === "en" && home.dir === "ltr", "page is English LTR");
  assert(home.tiles.indexOf("Diagnosis questionnaire") === -1 && home.tiles.indexOf("שאלון אבחון") === -1, "questionnaire tile is gone from home");
  assert(home.tiles.indexOf("Ways to create wealth") !== -1 && home.tiles.indexOf("Ways to create freedom") !== -1, "the two list tiles stay");
  assert(!home.menuLang && !home.langHe, "language controls are gone");
  assert(home.footer.indexOf("All rights reserved to Wealthify Apps Ltd. 2026") !== -1 && !hebrew(home.footer), "footer is English");
  assert(!hebrew(home.priv) && home.priv.indexOf("only you can see it") !== -1, "privacy line is English");
  assert(home.answers && home.answers.indexOf("debt") !== -1, "questionnaire answers stay in storage");
  assert(!home.sandboxAnswers, "sandbox answers key was not written");
  assert(!hebrew(home.body.replace(/\s+/g, " ")), "visible home text is English");
  assert(home.build === "wealth-v29", "version label is wealth-v29 with no rg prefix");

  await page.click("#menu-btn");
  var menuText = await page.locator("#appmenu").innerText();
  assert(menuText.indexOf("Language") === -1 && menuText.indexOf("שפה") === -1, "hamburger has no language option");
  assert(menuText.indexOf("Diagnosis") === -1 && menuText.indexOf("questionnaire") === -1, "hamburger has no questionnaire entry");
  await page.keyboard.press("Escape");

  await page.click('[data-open="wealth"]');
  await page.waitForSelector("#list-items .irow");
  var shown = await page.locator("#list-items .txt").allTextContents();
  assert(shown.indexOf("Fully funded trading") !== -1, "stored Hebrew seed text is shown in English");
  assert(shown.indexOf("Keep this item") !== -1, "existing list item is kept");

  await page.click("#menu-btn");
  await page.click("#menu-add");
  await page.fill("#add-text", "Live delete me");
  await page.click("#add-save");
  await page.waitForFunction(function () {
    return [].some.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent === "Live delete me"; });
  });

  var added = page.locator("#list-items .irow", { hasText: "Live delete me" });
  await added.locator('[data-a="edit"]').click();
  await page.click('[data-a="del"]');
  await page.click("#ask-yes");
  await page.waitForFunction(function () {
    return ![].some.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent === "Live delete me"; });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.click('[data-open="wealth"]');
  await page.waitForSelector("#list-items .irow");
  var afterReload = await page.locator("#list-items .txt").allTextContents();
  assert(afterReload.indexOf("Live delete me") === -1, "deleted item stays gone after reload");
  var stored = await page.evaluate(function () {
    return JSON.parse(localStorage.getItem("rg-wealth-list-wealth-v1") || "{}");
  });
  assert(Array.isArray(stored.gone) && stored.gone.length > 0, "deletion wrote a tombstone on the same list key");
  assert(!(stored.items || []).some(function (it) { return it.text === "Live delete me"; }), "deleted item is not in local storage");

  // Swipe right deletes, swipe left opens move. Same directions as Listify.
  var keep = page.locator("#list-items .irow", { hasText: "Keep this item" });
  var box = await keep.boundingBox();
  await page.mouse.move(box.x + 80, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 80 + box.width * 0.5, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForFunction(function () {
    return ![].some.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent === "Keep this item"; });
  });
  assert(true, "swipe right deleted the item");
  await page.click(".toast .tundo");
  await page.waitForFunction(function () {
    return [].some.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent === "Keep this item"; });
  });
  assert(true, "undo restored the swiped item");

  keep = page.locator("#list-items .irow", { hasText: "Keep this item" });
  box = await keep.boundingBox();
  await page.mouse.move(box.x + box.width - 80, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 80 - box.width * 0.5, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForSelector("#move-sheet:not([hidden])");
  var moveTitle = await page.locator("#move-title").innerText();
  assert(moveTitle === "Move item", "swipe left opens the move sheet");
  await page.click("#move-cancel");

  // Simulate the cloud merge path: cloud still has a deleted item, local has the tombstone.
  function h32(s, seed) {
    var h = (0x811c9dc5 ^ Math.imul(seed, 0x9e3779b1)) >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return ("00000000" + (h >>> 0).toString(16)).slice(-8);
  }
  function rowId(uid, app, key) {
    var s = uid + "\u0001" + app + "\u0001" + key;
    return ("r" + h32(s, 1) + h32(s, 2) + h32(s, 3) + h32(s, 4)).slice(0, 32);
  }
  var wealthRow = rowId("user-live", "wealthify", "list-wealth");
  var cloud = {
    wealth: {
      v: 1,
      items: [
        { id: "wealth-0", text: "מסחר במימון מלא", note: "", mark: null, noteOff: false },
        { id: "keep-me", text: "Keep this item", note: "", mark: null, noteOff: false },
        { id: "cloud-ghost", text: "Live delete me", note: "", mark: null, noteOff: false }
      ]
    }
  };
  var syncPage = await browser.newPage({ viewport: { width: 360, height: 800 }, locale: "en-US" });
  var syncErrors = [];
  syncPage.on("pageerror", function (e) { syncErrors.push(e.message); });
  await syncPage.route("https://fra.cloud.appwrite.io/**", function (route) {
    var req = route.request();
    var url = req.url();
    var method = req.method();
    if (url.indexOf("/account") !== -1 && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: "user-live", email: "live@example.com", name: "Live" }) });
    }
    if (url.indexOf("/rows/") !== -1 && method === "GET") {
      var value = url.indexOf(wealthRow) !== -1 ? cloud.wealth : null;
      if (value == null) {
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "missing", type: "document_not_found" }) });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ $id: "row", $updatedAt: "2027-01-01T00:00:00.000Z", app: "wealthify", value: JSON.stringify(value) })
      });
    }
    if ((method === "POST" || method === "PATCH") && req.postData()) {
      try {
        var body = JSON.parse(req.postData());
        var parsed = body && body.data && body.data.value ? JSON.parse(body.data.value) : null;
        if (parsed && parsed.items && (url.indexOf(wealthRow) !== -1 || (body.data && body.data.key === "list-wealth"))) {
          cloud.wealth = parsed;
        }
      } catch (e) {}
    }
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ $id: "row", $updatedAt: "2027-01-01T00:00:00.000Z", app: "wealthify" })
    });
  });
  await syncPage.addInitScript(function () {
    localStorage.setItem("rg-account-user", JSON.stringify({ id: "user-live", email: "live@example.com", name: "Live" }));
    localStorage.setItem("cookieFallback", "live-session");
    localStorage.setItem("rg-wealth-list-wealth-v1", JSON.stringify({
      v: 1,
      items: [
        { id: "wealth-0", text: "מסחר במימון מלא", note: "", mark: null, noteOff: false },
        { id: "keep-me", text: "Keep this item", note: "", mark: null, noteOff: false }
      ],
      gone: ["cloud-ghost"]
    }));
    localStorage.setItem("rg-wealth-list-freedom-v1", JSON.stringify({ v: 1, items: [], gone: [] }));
    localStorage.setItem("rg-wealth-lists", JSON.stringify({ v: 1, order: ["diagnosis", "wealth", "freedom"], names: {}, custom: [], gone: [] }));
  });
  await syncPage.goto("http://127.0.0.1:" + PORT + "/wealthify/", { waitUntil: "domcontentloaded" });
  await syncPage.waitForFunction(function () {
    var s = document.getElementById("status");
    return s && /Synced/.test(s.textContent || "");
  }, null, { timeout: 10000 });
  await syncPage.click('[data-open="wealth"]');
  await syncPage.waitForSelector("#list-items .irow");
  var afterSync = await syncPage.locator("#list-items .txt").allTextContents();
  assert(afterSync.indexOf("Live delete me") === -1, "cloud merge does not revive a tombstoned item");
  assert(afterSync.indexOf("Keep this item") !== -1, "cloud merge keeps items that were not deleted");
  var afterSyncStore = await syncPage.evaluate(function () {
    return JSON.parse(localStorage.getItem("rg-wealth-list-wealth-v1") || "{}");
  });
  assert((afterSyncStore.gone || []).indexOf("cloud-ghost") !== -1, "tombstone stays after cloud merge");
  assert(!syncErrors.length, "sync page has no errors: " + syncErrors.join(" | "));

  assert(!errors.length, "no console or page errors: " + errors.join(" | "));

  fs.mkdirSync("/opt/cursor/artifacts", { recursive: true });
  await page.goto("http://127.0.0.1:" + PORT + "/wealthify/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#home-tiles .hrow");
  await page.waitForTimeout(700);
  await page.screenshot({ path: "/opt/cursor/artifacts/wealthify-live-home.png", fullPage: false });
  await page.click("#menu-btn");
  await page.waitForTimeout(200);
  await page.screenshot({ path: "/opt/cursor/artifacts/wealthify-live-menu.png", fullPage: false });
  await page.keyboard.press("Escape");
  await page.click('[data-open="wealth"]');
  await page.waitForSelector("#s-list:not([hidden]) #list-items .irow");
  await page.waitForFunction(function () {
    return (document.getElementById("list-title") || {}).textContent === "Ways to create wealth";
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: "/opt/cursor/artifacts/wealthify-live-list.png", fullPage: false });

  await browser.close();
  server.close();
  if (fail) { console.error(fail + " failed"); process.exit(1); }
  console.log("all checks passed");
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
