/* Phone-sized checks for renaming attachments, hiding them with notes, and the 50-file cap.
   Run: node my/ideas/files-ux.browser.test.js
   Needs playwright-core (or playwright) and Chrome. */
"use strict";
var http = require("http");
var fs = require("fs");
var path = require("path");

var ROOT = path.join(__dirname, "../..");
var PORT = 9883;
var UID = "qa-user";
var ART = "/opt/cursor/artifacts";
var PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function types(p) {
  if (p.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (p.endsWith(".html")) return "text/html; charset=utf-8";
  if (p.endsWith(".css")) return "text/css; charset=utf-8";
  if (p.endsWith(".svg")) return "image/svg+xml";
  if (p.endsWith(".json")) return "application/json";
  if (p.endsWith(".png")) return "image/png";
  if (p.endsWith(".woff2")) return "font/woff2";
  return "application/octet-stream";
}
function serve() {
  return http.createServer(function (req, res) {
    var u = decodeURIComponent((req.url || "/").split("?")[0]);
    var file = path.normalize(path.join(ROOT, u));
    if (file.indexOf(ROOT) !== 0) { res.writeHead(403); res.end(); return; }
    fs.stat(file, function (err, st) {
      if (!err && st.isDirectory()) file = path.join(file, "index.html");
      fs.readFile(file, function (e2, buf) {
        if (e2) { res.writeHead(404); res.end("missing"); return; }
        res.writeHead(200, { "content-type": types(file), "cache-control": "no-store" });
        res.end(buf);
      });
    });
  });
}
function fiftyFiles() {
  var out = [], i;
  for (i = 1; i <= 50; i++) {
    out.push({ id: "att-n-" + i, name: "file-" + i + ".txt", size: 4, mime: "text/plain", at: 6000 + i });
  }
  return out;
}

async function main() {
  var chromium;
  try { chromium = require("playwright").chromium; }
  catch (e) { chromium = require("playwright-core").chromium; }
  fs.mkdirSync(ART, { recursive: true });
  var server = serve();
  await new Promise(function (resolve) { server.listen(PORT, "127.0.0.1", resolve); });
  var chrome = process.env.CHROME || "/usr/local/bin/google-chrome";
  var browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  var failed = 0;
  function check(cond, msg) {
    if (!cond) { console.error("FAIL " + msg); failed++; }
    else console.log("ok " + msg);
  }
  var phone = {
    viewport: { width: 390, height: 844 },
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2.625,
    serviceWorkers: "block"
  };
  try {
    var cloud = {};
    var uploads = [];
    var ctx = await browser.newContext(phone);
    var page = await ctx.newPage();
    var errors = [];
    page.on("pageerror", function (err) { errors.push(String(err)); });
    page.on("console", function (msg) {
      if (msg.type() !== "error") return;
      var text = msg.text();
      if (text.indexOf("Failed to load resource") !== -1 && text.indexOf("404") !== -1) return;
      errors.push(text);
    });
    await page.route("https://fra.cloud.appwrite.io/**", async function (route) {
      var req = route.request();
      var url = new URL(req.url());
      var method = req.method();
      if (url.pathname.indexOf("/storage/buckets/attachments/files") !== -1) {
        if (method === "POST") {
          uploads.push(url.pathname);
          return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: "att-new-1", mimeType: "text/plain", sizeOriginal: 4 }) });
        }
        if (method === "GET") return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
        if (method === "DELETE") return route.fulfill({ status: 204, body: "" });
      }
      if (url.pathname === "/v1/account" || url.pathname === "/v1/account/") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: UID, email: "qa@example.com", name: "QA", passwordUpdate: "2020-01-01T00:00:00.000+00:00" }) });
      }
      var row = url.pathname.match(/\/rows\/([^/]+)$/);
      if (url.pathname.indexOf("/rows") !== -1 && method === "POST") {
        var created = {};
        try { created = JSON.parse(req.postData() || "{}"); } catch (e) {}
        cloud[created.rowId] = created.data && created.data.value;
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: created.rowId, value: cloud[created.rowId] || "" }) });
      }
      if (row && method === "GET") {
        if (!Object.prototype.hasOwnProperty.call(cloud, row[1])) {
          return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "missing", type: "document_not_found" }) });
        }
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: row[1], value: cloud[row[1]] }) });
      }
      if (row && (method === "PATCH" || method === "PUT")) {
        var patched = {};
        try { patched = JSON.parse(req.postData() || "{}"); } catch (e2) {}
        cloud[row[1]] = patched.data && patched.data.value;
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: row[1], value: cloud[row[1]] || "" }) });
      }
      if (method === "DELETE") return route.fulfill({ status: 204, body: "" });
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    var doc = {
      items: {
        a: {
          id: "a", sec: "ideas", text: "משימה עם קובץ", note: "הערה קצרה", done: false, order: 1, created: 1000, at: 5000,
          files: [{ id: "att-img-1", name: "תמונה.png", size: 68, mime: "image/png", at: 6000 }]
        },
        b: { id: "b", sec: "ideas", text: "פריט שני", done: false, order: 2, created: 1000, at: 4000 }
      },
      pending: false,
      seeded: true
    };
    await page.addInitScript(function (payload) {
      try {
        localStorage.setItem("rg-lang", "he");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: doc });
    await page.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(function () { return document.getElementById("build") && document.getElementById("build").textContent === "myideas-v79"; });
    await page.getByText("משימה עם קובץ", { exact: true }).waitFor();
    check(await page.locator('[data-id="a"] .fchip').count() === 1, "the list shows the attached file while notes are shown");
    check(await page.locator('[data-id="a"] .note').count() === 1 && !(await page.locator('[data-id="a"] .note').evaluate(function (n) { return n.classList.contains("note-off"); })), "the note is visible before hiding");
    await page.screenshot({ path: path.join(ART, "listify-notes-files-shown-v77.png"), fullPage: true });

    await page.click("#menu-btn");
    await page.click("#menu-notes");
    await page.waitForFunction(function () {
      var chips = document.querySelector('[data-id="a"] .fchips');
      var note = document.querySelector('[data-id="a"] .note');
      return chips && chips.classList.contains("fchips-off") && note && note.classList.contains("note-off");
    });
    check(await page.locator('[data-id="a"] .fchips').evaluate(function (n) { return getComputedStyle(n).display === "none"; }), "hiding notes also hides the attached files in the list");
    check(await page.locator('[data-id="a"] .note').evaluate(function (n) { return getComputedStyle(n).display === "none"; }), "the note itself is hidden");
    await page.screenshot({ path: path.join(ART, "listify-notes-files-hidden-v77.png"), fullPage: true });

    await page.getByText("משימה עם קובץ", { exact: true }).click();
    await page.locator(".ed .fchip").waitFor();
    check(await page.locator(".ed .fchip").count() === 1, "the editor still shows the attached file while notes are hidden");
    check(await page.locator(".ed .fchipr").count() === 1, "the editor shows a rename control on the attachment chip");
    check((await page.locator(".ed .fchipr").getAttribute("aria-label") || "").indexOf("שינוי שם") !== -1, "the Hebrew rename control has an accessible name");
    var tap = await page.locator(".ed .fchipr").boundingBox();
    check(tap && tap.width >= 44 && tap.height >= 44, "the rename control is a 44px tap target");
    await page.screenshot({ path: path.join(ART, "listify-file-rename-control-v77.png"), fullPage: true });

    await page.locator(".ed .fchipr").click();
    await page.waitForSelector("#sheet .s-name");
    await page.waitForTimeout(500);
    await page.fill("#sheet .s-name", "   ");
    await page.click('#sheet button[type=submit]');
    check(await page.locator("#sheet .s-name").count() === 1, "a blank name is rejected and the rename sheet stays open");
    await page.fill("#sheet .s-name", "  דוח\u0007 סופי.png  ");
    await page.click('#sheet button[type=submit]');
    await page.waitForFunction(function () { return !document.getElementById("sheet"); });
    await page.locator(".ed .fchip", { hasText: "דוח סופי.png" }).waitFor();
    var stored = await page.evaluate(function (uid) {
      return JSON.parse(localStorage.getItem("rg-myideas-v1:" + uid) || "{}");
    }, UID);
    var fa = stored.items && stored.items.a && stored.items.a.files && stored.items.a.files[0];
    check(fa && fa.name === "דוח סופי.png" && fa.id === "att-img-1" && fa.size === 68 && fa.mime === "image/png", "rename updates the display name and keeps id, size, and mime");
    check(uploads.length === 0, "rename does not re-upload the file");
    var cloudHit = false, id, t1 = Date.now();
    while (!cloudHit && Date.now() - t1 < 8000) {
      await page.waitForTimeout(120);
      for (id in cloud) {
        if (typeof cloud[id] === "string" && cloud[id].indexOf("דוח סופי.png") !== -1 && cloud[id].indexOf("att-img-1") !== -1) cloudHit = true;
      }
    }
    check(cloudHit, "the renamed file syncs with the normal items save");
    await page.screenshot({ path: path.join(ART, "listify-file-renamed-v77.png"), fullPage: true });
    await page.locator('.ed [data-a="cancel"]').click();
    await page.locator('[data-id="a"] .fchips.fchips-off').waitFor({ state: "attached" });
    check((await page.locator('[data-id="a"] .fchip').textContent()).indexOf("דוח סופי.png") !== -1, "the list chip keeps the new name even while files are hidden");

    await page.click("#menu-btn");
    await page.click("#menu-notes");
    await page.waitForFunction(function () {
      var chips = document.querySelector('[data-id="a"] .fchips');
      return chips && !chips.classList.contains("fchips-off");
    });
    check(await page.locator('[data-id="a"] .fchips').evaluate(function (n) { return getComputedStyle(n).display !== "none"; }), "showing notes shows the attached files again");
    check((await page.locator('[data-id="a"] .fchip').innerText()).indexOf("דוח סופי.png") !== -1, "the shown chip uses the renamed file name");
    await page.screenshot({ path: path.join(ART, "listify-notes-files-shown-after-rename-v77.png"), fullPage: true });

    await page.locator('[data-id="a"] .notetog').click();
    await page.waitForFunction(function () {
      var note = document.querySelector('[data-id="a"] .note');
      var chips = document.querySelector('[data-id="a"] .fchips');
      return note && note.classList.contains("note-off") && chips && !chips.classList.contains("fchips-off");
    });
    check(true, "hiding one item note leaves that item's attached files visible");
    await page.locator('[data-id="a"] .filetog').click();
    await page.waitForFunction(function () {
      var chips = document.querySelector('[data-id="a"] .fchips');
      var tog = document.querySelector('[data-id="a"] .filetog');
      return chips && chips.classList.contains("fchips-off") && tog && !tog.classList.contains("on");
    });
    check(await page.locator('[data-id="a"] .filetog').count() === 1, "the file icon stays visible while that item's files are hidden");
    await page.locator('[data-id="a"] .filetog').click();
    await page.waitForFunction(function () {
      var chips = document.querySelector('[data-id="a"] .fchips');
      var tog = document.querySelector('[data-id="a"] .filetog');
      return chips && !chips.classList.contains("fchips-off") && tog && tog.classList.contains("on");
    });
    await page.locator('[data-id="a"] .notetog').click();
    await page.waitForFunction(function () {
      var note = document.querySelector('[data-id="a"] .note');
      return note && !note.classList.contains("note-off");
    });

    check(errors.length === 0, "the Hebrew rename and hide page raised no script errors: " + errors.join(" | "));
    await ctx.close();

    var enCtx = await browser.newContext(phone);
    var en = await enCtx.newPage();
    var enErrors = [];
    en.on("pageerror", function (err) { enErrors.push(String(err)); });
    await en.route("https://fra.cloud.appwrite.io/**", function (route) {
      var url = new URL(route.request().url());
      if (url.pathname === "/v1/account" || url.pathname === "/v1/account/") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: UID, email: "qa@example.com", name: "QA", passwordUpdate: "2020-01-01T00:00:00.000+00:00" }) });
      }
      if (url.pathname.indexOf("/rows") !== -1 && route.request().method() === "GET") {
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "missing", type: "document_not_found" }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await en.addInitScript(function (payload) {
      try {
        localStorage.setItem("rg-lang", "en");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: doc });
    await en.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await en.getByText("משימה עם קובץ", { exact: true }).click();
    await en.locator(".ed .fchipr").waitFor();
    check((await en.locator("html").getAttribute("dir")) === "ltr", "English rename stays left-to-right");
    check((await en.locator(".ed .fchipr").getAttribute("aria-label") || "").indexOf("Rename") !== -1, "the English rename control has an accessible name");
    await en.locator(".ed .fchipr").click();
    await en.waitForSelector("#sheet .s-name");
    check((await en.locator("#sheet h3").innerText()).indexOf("Rename file") !== -1, "the English rename sheet title is Rename file");
    check(enErrors.length === 0, "the English rename page raised no script errors: " + enErrors.join(" | "));
    await enCtx.close();

    var capCtx = await browser.newContext(phone);
    var cap = await capCtx.newPage();
    var capErrors = [];
    var capUploads = 0;
    cap.on("pageerror", function (err) { capErrors.push(String(err)); });
    await cap.route("https://fra.cloud.appwrite.io/**", function (route) {
      var req = route.request();
      var url = new URL(req.url());
      if (url.pathname.indexOf("/storage/buckets/attachments/files") !== -1 && req.method() === "POST") {
        capUploads++;
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: "att-extra", mimeType: "text/plain", sizeOriginal: 4 }) });
      }
      if (url.pathname === "/v1/account" || url.pathname === "/v1/account/") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: UID, email: "qa@example.com", name: "QA", passwordUpdate: "2020-01-01T00:00:00.000+00:00" }) });
      }
      if (url.pathname.indexOf("/rows") !== -1 && req.method() === "GET") {
        return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "missing", type: "document_not_found" }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    var capDoc = {
      items: {
        a: { id: "a", sec: "ideas", text: "משימה עם קובץ", note: "הערה קצרה", done: false, order: 1, created: 1000, at: 5000, files: fiftyFiles() }
      },
      pending: false,
      seeded: true
    };
    await cap.addInitScript(function (payload) {
      try {
        localStorage.setItem("rg-lang", "he");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: capDoc });
    await cap.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await cap.getByText("משימה עם קובץ", { exact: true }).click();
    await cap.locator(".ed .fchip").nth(49).waitFor();
    check(await cap.locator(".ed .fchip").count() === 50, "an item can keep 50 attached files");
    check(await cap.evaluate(function () { return window.RGListifyFiles.MAX_N === 50; }), "the page helper reports a 50-file cap");
    await cap.locator(".finput").setInputFiles([{ name: "extra.txt", mimeType: "text/plain", buffer: Buffer.from("more") }]);
    await cap.locator("#toast").waitFor();
    var toast = await cap.locator("#toast").innerText();
    check(toast.indexOf("50") !== -1 && toast.indexOf("קבצים") !== -1, "the 51st file is refused with the 50-file message: " + toast);
    check(capUploads === 0, "the 51st file is not uploaded");
    check(await cap.locator(".ed .fchip").count() === 50, "the item still has 50 files after the refused attach");
    check(capErrors.length === 0, "the 50-file page raised no script errors: " + capErrors.join(" | "));
    await capCtx.close();
  } finally {
    await browser.close();
    server.close();
  }
  if (failed) { console.error(failed + " browser check(s) failed"); process.exit(1); }
  console.log("ok files ux browser");
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
