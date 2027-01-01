/* Phone-size checks for the Wealthify sandbox.
   Run: node wealthify-sandbox/flow.test.js
   Uses isolated sandbox keys and a mocked Appwrite account. Never touches live wealthify keys. */
"use strict";
var http = require("http");
var fs = require("fs");
var path = require("path");
var ROOT = path.join(__dirname, "..");
var PORT = 8781;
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

function fail(msg) { console.error("FAIL " + msg); process.exitCode = 1; }
function ok(msg) { console.log("ok " + msg); }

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
  page.on("console", function (msg) {
    if (msg.type() !== "error") return;
    var text = msg.text() || "";
    if (text.indexOf("404") !== -1) return; // Appwrite returns 404 for a missing cloud row; RGAccount treats that as empty.
    errors.push(text);
  });

  var rows = {};
  await page.route("https://fra.cloud.appwrite.io/**", function (route) {
    var req = route.request();
    var url = req.url();
    var method = req.method();
    if (url.indexOf("/account") !== -1 && method === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: "user-test", email: "ron@example.com", name: "Ron" }) });
    }
    if (url.indexOf("/rows/") !== -1 && method === "GET") {
      var id = decodeURIComponent(url.split("/rows/")[1].split("?")[0]);
      var rec = rows[id];
      if (!rec) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "missing" }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: id, $updatedAt: "2027-01-01T00:00:00.000Z", app: rec.app, key: rec.key, value: JSON.stringify(rec.value) }) });
    }
    if (method === "POST" && /\/rows\/?$/.test(url.split("?")[0])) {
      var body = {};
      try { body = JSON.parse(req.postData() || "{}"); } catch (e) {}
      var data = body.data || {};
      var val = null;
      try { val = JSON.parse(data.value); } catch (e2) { val = data.value; }
      rows[body.rowId] = { app: data.app, key: data.key, value: val };
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: body.rowId, $updatedAt: new Date().toISOString(), app: data.app, key: data.key, value: data.value }) });
    }
    if (method === "PATCH" && url.indexOf("/rows/") !== -1) {
      var id2 = decodeURIComponent(url.split("/rows/")[1].split("?")[0]);
      var body2 = {};
      try { body2 = JSON.parse(req.postData() || "{}"); } catch (e3) {}
      var data2 = body2.data || {};
      var val2 = null;
      try { val2 = JSON.parse(data2.value); } catch (e4) { val2 = data2.value; }
      var prev = rows[id2] || {};
      rows[id2] = { app: prev.app, key: prev.key, value: val2 };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: id2, $updatedAt: new Date().toISOString(), app: prev.app, key: prev.key, value: data2.value }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  await page.addInitScript(function () {
    if (sessionStorage.getItem("sbx-seeded")) return;
    sessionStorage.setItem("sbx-seeded", "1");
    localStorage.setItem("rg-account-user", JSON.stringify({ id: "user-test", email: "ron@example.com", name: "Ron" }));
    localStorage.setItem("cookieFallback", "existing-session");
    localStorage.setItem("rg-lang", "he");
    localStorage.setItem("rg-wealth-sbx-list-wealth-v1", JSON.stringify({ v: 1, items: [
      { id: "keep-me", text: "Keep me", note: "", mark: null, noteOff: false },
      { id: "delete-me", text: "Delete me", note: "", mark: null, noteOff: false }
    ]}));
    localStorage.setItem("rg-wealth-sbx-list-freedom-v1", JSON.stringify({ v: 1, items: [
      { id: "freedom-keep", text: "Freedom item", note: "", mark: null, noteOff: false }
    ]}));
  });

  await page.goto("http://127.0.0.1:" + PORT + "/wealthify-sandbox/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);

  var home = await page.evaluate(function () {
    return {
      title: document.title,
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      name: (document.getElementById("app-home") || {}).getAttribute("aria-label") || "",
      tiles: [].map.call(document.querySelectorAll("#home-tiles .tname"), function (n) { return n.textContent; }),
      body: document.body.innerText,
      liveLeak: localStorage.getItem("rg-wealth-list-wealth-v1"),
      build: (document.getElementById("build") || {}).textContent || ""
    };
  });
  if (home.title.indexOf("Wealthify") !== -1) ok("tab title shows Wealthify");
  else fail("tab title: " + home.title);
  if (home.lang === "en" && home.dir === "ltr") ok("page is English LTR");
  else fail("lang/dir " + home.lang + " " + home.dir);
  if (home.name.indexOf("Wealthify") !== -1 && !hebrew(home.name)) ok("home button is Wealthify");
  else fail("home button: " + home.name);
  if (home.tiles.indexOf("Ways to create wealth") !== -1 && home.tiles.indexOf("Diagnosis questionnaire") !== -1) ok("home tiles are English");
  else fail("tiles: " + home.tiles.join(" | "));
  if (!hebrew(home.body)) ok("home screen has no Hebrew");
  else fail("Hebrew still visible on home: " + home.body.slice(0, 200));
  if (!home.liveLeak) ok("sandbox did not write the live list key");
  else fail("sandbox wrote live key");
  if (home.build.indexOf("rg-") !== 0 && home.build.indexOf("wealth-sbx-v9") !== -1) ok("version label has no rg prefix");
  else fail("version label: " + home.build);

  await page.click("#menu-btn");
  var menu = await page.evaluate(function () {
    var labels = [].map.call(document.querySelectorAll("#appmenu .mlab"), function (n) { return n.textContent; });
    return { labels: labels, text: document.getElementById("appmenu").innerText, langBtn: !!document.getElementById("menu-lang") };
  });
  if (!menu.langBtn && menu.labels.indexOf("Language") === -1 && menu.labels.indexOf("שפה") === -1) ok("menu has no language option");
  else fail("language still in menu: " + menu.labels.join(", "));
  if (!hebrew(menu.text)) ok("menu is English");
  else fail("Hebrew in menu: " + menu.text);
  await page.screenshot({ path: "/tmp/wealthify-sbx-menu.png" });
  await page.click("#menu-btn");

  await page.click('[data-open="wealth"]');
  await page.waitForSelector("#list-items .irow");
  await page.click("#menu-btn");
  await page.click("#menu-add");
  await page.fill("#add-text", "Brand new item");
  await page.click("#add-save");
  await page.waitForSelector('.irow .txt');
  var added = await page.evaluate(function () {
    return [].map.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent; });
  });
  if (added.indexOf("Brand new item") !== -1) ok("added an item");
  else fail("add failed: " + added.join(" | "));

  var delId = await page.evaluate(function () {
    var rows = document.querySelectorAll("#list-items .irow");
    for (var i = 0; i < rows.length; i++) {
      if ((rows[i].querySelector(".txt") || {}).textContent === "Brand new item") return rows[i].getAttribute("data-id");
    }
    return "";
  });
  await page.click('.irow[data-id="' + delId + '"] [data-a="edit"]');
  await page.click('.irow[data-id="' + delId + '"] [data-a="del"]');
  await page.click("#ask-yes");
  await page.waitForTimeout(1400);
  var afterDel = await page.evaluate(function (id) {
    var stored = JSON.parse(localStorage.getItem("rg-wealth-sbx-list-wealth-v1") || "{}");
    return {
      visible: [].map.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent; }),
      tomb: (stored.items || []).filter(function (x) { return x.id === id; })[0] || null
    };
  }, delId);
  if (afterDel.visible.indexOf("Brand new item") === -1) ok("deleted item left the list after sync");
  else fail("deleted item came back after sync: " + afterDel.visible.join(" | "));
  if (afterDel.tomb && afterDel.tomb.deleted) ok("delete wrote a tombstone");
  else fail("no tombstone: " + JSON.stringify(afterDel.tomb));

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  await page.click('[data-open="wealth"]');
  var afterReload = await page.evaluate(function () {
    return [].map.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent; });
  });
  if (afterReload.indexOf("Brand new item") === -1 && afterReload.indexOf("Keep me") !== -1) ok("deleted item stayed gone after reload and sync");
  else fail("reload restored deleted item: " + afterReload.join(" | "));

  var cloudHasTomb = false;
  Object.keys(rows).forEach(function (id) {
    var rec = rows[id];
    if (rec && rec.key === "list-wealth" && rec.value && Array.isArray(rec.value.items)) {
      rec.value.items.forEach(function (it) { if (it && it.id === delId && it.deleted) cloudHasTomb = true; });
    }
  });
  if (cloudHasTomb) ok("cloud copy kept the deletion tombstone");
  else fail("cloud copy lost the tombstone");

  // Simulate another device that still has the live item, then merge via reload.
  await page.evaluate(function (id) {
    var stored = JSON.parse(localStorage.getItem("rg-wealth-sbx-list-wealth-v1") || "{}");
    stored.items = (stored.items || []).map(function (it) {
      if (it && it.id === id) return { id: id, text: "Brand new item", note: "", mark: null, noteOff: false, at: 1 };
      return it;
    });
    localStorage.setItem("rg-wealth-sbx-list-wealth-v1", JSON.stringify(stored));
  }, delId);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1400);
  await page.click('[data-open="wealth"]');
  var merged = await page.evaluate(function () {
    return [].map.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent; });
  });
  if (merged.indexOf("Brand new item") === -1) ok("sync merge did not revive a tombstoned item from another device copy");
  else fail("merge revived deleted item: " + merged.join(" | "));

  var swipeId = await page.evaluate(function () {
    var row = document.querySelector("#list-items .irow");
    return row ? row.getAttribute("data-id") : "";
  });
  var box = await page.locator('.irow[data-id="' + swipeId + '"]').boundingBox();
  await page.mouse.move(box.x + 80, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 80 + box.width * 0.5, box.y + box.height / 2, { steps: 10 });
  await page.screenshot({ path: "/tmp/wealthify-sbx-swipe-right.png" });
  await page.mouse.up();
  await page.waitForTimeout(300);
  var afterSwipeDel = await page.evaluate(function (id) {
    return {
      visible: !!document.querySelector('.irow[data-id="' + id + '"]'),
      toast: (document.getElementById("toast") || {}).innerText || ""
    };
  }, swipeId);
  if (!afterSwipeDel.visible && /Undo/i.test(afterSwipeDel.toast)) ok("swipe right deleted with undo, like Listify");
  else fail("swipe right: visible=" + afterSwipeDel.visible + " toast=" + afterSwipeDel.toast);

  await page.click("#toast .tundo");
  await page.waitForTimeout(200);
  var undone = await page.evaluate(function (id) { return !!document.querySelector('.irow[data-id="' + id + '"]'); }, swipeId);
  if (undone) ok("undo restored the swiped item");
  else fail("undo did not restore");

  var moveBox = await page.locator('.irow[data-id="' + swipeId + '"]').boundingBox();
  await page.mouse.move(moveBox.x + moveBox.width - 40, moveBox.y + moveBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(moveBox.x + 20, moveBox.y + moveBox.height / 2, { steps: 10 });
  await page.screenshot({ path: "/tmp/wealthify-sbx-swipe-left.png" });
  await page.mouse.up();
  await page.waitForTimeout(300);
  var moveOpen = await page.evaluate(function () {
    var sheet = document.getElementById("move-sheet");
    return { hidden: !sheet || sheet.hidden, text: sheet ? sheet.innerText : "" };
  });
  if (!moveOpen.hidden && /Move to which list/i.test(moveOpen.text)) ok("swipe left opened the move sheet, like Listify");
  else fail("swipe left: " + JSON.stringify(moveOpen));
  await page.click("#move-list .mi");
  await page.waitForTimeout(300);
  await page.click("#app-home");
  await page.click('[data-open="freedom"]');
  var moved = await page.evaluate(function (id) {
    return {
      here: !!document.querySelector('.irow[data-id="' + id + '"]'),
      texts: [].map.call(document.querySelectorAll("#list-items .txt"), function (n) { return n.textContent; })
    };
  }, swipeId);
  if (moved.here) ok("swipe-left move placed the item on the other list");
  else fail("moved item missing on freedom: " + moved.texts.join(" | "));

  var listText = await page.evaluate(function () { return document.body.innerText; });
  if (!hebrew(listText)) ok("list screen has no Hebrew");
  else fail("Hebrew on list: " + listText.slice(0, 200));

  if (!errors.length) ok("no console errors");
  else fail(errors.join(" | "));

  await browser.close();
  server.close();
  if (process.exitCode) process.exit(process.exitCode);
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
