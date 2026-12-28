/* Phone and desktop checks: copy a snippet from a long note, and the per-item file icon.
   Run: node my/ideas/note-select.browser.test.js
   Needs playwright-core (or playwright) and Chrome. */
"use strict";
var http = require("http");
var fs = require("fs");
var path = require("path");

var ROOT = path.join(__dirname, "../..");
var PORT = 9885;
var UID = "qa-user";
var ART = "/opt/cursor/artifacts";
var LONG = "הערה ארוכה מאוד עם הרבה מילים כדי שאפשר יהיה לבחור קטע קצר מתוך הטקסט בלי לפתוח את העורך. עוד משפט ארוך שממלא כמה שורות ברשימה כדי שהבחירה תהיה ברורה.";
var SNIP = "קטע קצר";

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
function mockCloud(page) {
  return page.route("https://fra.cloud.appwrite.io/**", function (route) {
    var url = new URL(route.request().url());
    if (url.pathname === "/v1/account" || url.pathname === "/v1/account/") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: UID, email: "qa@example.com", name: "QA", passwordUpdate: "2020-01-01T00:00:00.000+00:00" }) });
    }
    if (url.pathname.indexOf("/rows") !== -1 && route.request().method() === "GET") {
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "missing", type: "document_not_found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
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
    userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A075F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2.625,
    serviceWorkers: "block"
  };
  var desk = { viewport: { width: 1100, height: 800 }, serviceWorkers: "block" };
  var doc = {
    items: {
      n1: { id: "n1", sec: "ideas", text: "פריט עם הערה ארוכה", note: LONG, done: false, order: 1, created: 1000, at: 5000 },
      n2: { id: "n2", sec: "ideas", text: "פריט שני לגרירה", done: false, order: 2, created: 1000, at: 4000 },
      both: { id: "both", sec: "ideas", text: "פריט עם הערה וקבצים", note: "הערה קצרה לפריט עם קבצים", done: false, order: 3, created: 1000, at: 3000, files: [{ id: "att-both-1", name: "חוזה.pdf", size: 12, mime: "application/pdf", at: 3100 }] },
      files: { id: "files", sec: "ideas", text: "פריט עם קבצים בלבד", done: false, order: 4, created: 1000, at: 2000, files: [{ id: "att-only-1", name: "קבלה.png", size: 8, mime: "image/png", at: 2100 }] },
      plain: { id: "plain", sec: "ideas", text: "פריט בלי הערה ובלי קבצים", done: false, order: 5, created: 1000, at: 1000 }
    },
    pending: false,
    seeded: true
  };

  async function open(ctx) {
    var page = await ctx.newPage();
    var errors = [];
    page.on("pageerror", function (err) { errors.push(String(err)); });
    await mockCloud(page);
    await page.addInitScript(function (payload) {
      try {
        localStorage.setItem("rg-lang", "he");
        localStorage.setItem("rg-myideas-tab-cur", "ideas");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: doc });
    await page.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(function () { return document.getElementById("build") && document.getElementById("build").textContent === "myideas-v80"; });
    await page.locator('[data-id="n1"] .note').waitFor();
    return { page: page, errors: errors };
  }

  try {
    var mobile = await browser.newContext(phone);
    var opened = await open(mobile);
    var page = opened.page;

    var noteMeta = await page.evaluate(function () {
      var n = document.querySelector('[data-id="n1"] .note');
      var cs = getComputedStyle(n);
      return {
        edit: n.getAttribute("data-a"),
        select: cs.userSelect || cs.webkitUserSelect,
        callout: cs.webkitTouchCallout,
        cursor: cs.cursor,
        touch: cs.touchAction
      };
    });
    check(!noteMeta.edit, "the list note has no data-a=edit");
    check(noteMeta.select === "text", "on a phone the note stays user-select:text (" + noteMeta.select + ")");
    check(noteMeta.cursor === "text", "the note uses a text cursor");
    check(noteMeta.touch === "auto", "the note leaves touch-action auto so Android selection handles can move");

    await page.locator('[data-id="n1"] .note').tap();
    await page.waitForTimeout(250);
    check(await page.locator(".ed").count() === 0, "tapping the note does not open the item editor");

    var selected = await page.evaluate(function (snip) {
      var n = document.querySelector('[data-id="n1"] .note');
      var walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
      var node, hay = "", start = -1, end = -1, hit = null;
      while ((node = walker.nextNode())) {
        var i = node.nodeValue.indexOf(snip);
        if (i !== -1) { hit = node; start = i; end = i + snip.length; break; }
        hay += node.nodeValue;
      }
      if (!hit) return { ok: false, text: "" };
      var range = document.createRange();
      range.setStart(hit, start);
      range.setEnd(hit, end);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      n.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      return { ok: true, text: String(sel), editor: !!document.querySelector(".ed") };
    }, SNIP);
    check(selected.ok && selected.text === SNIP && !selected.editor, "selecting a short snippet inside the long note keeps the selection and stays in list view (" + selected.text + ")");
    await page.screenshot({ path: path.join(ART, "listify-note-snippet-selected-v79.png"), fullPage: true });

    await page.locator('[data-id="n1"] .note').tap();
    var still = await page.evaluate(function () { return { text: String(window.getSelection()), editor: !!document.querySelector(".ed") }; });
    check(still.text.indexOf(SNIP) !== -1 && !still.editor, "tapping inside the note keeps the selected snippet and does not open edit mode");

    await page.evaluate(function () { var s = window.getSelection(); if (s) s.removeAllRanges(); });
    await page.locator('[data-id="n1"] .body').tap();
    await page.locator(".ed").waitFor();
    check(await page.locator(".ed").count() === 1, "tapping the item title still opens the editor");
    await page.locator('.ed [data-a="cancel"]').click();
    await page.locator('[data-id="n1"] .note').waitFor();

    check(await page.locator('[data-id="plain"] .filetog').count() === 0 && await page.locator('[data-id="n1"] .filetog').count() === 0, "items without files do not show the file icon");
    check(await page.locator('[data-id="both"] .notetog').count() === 1 && await page.locator('[data-id="both"] .filetog').count() === 1, "an item with a note and files shows both the i and the file icon");
    check(await page.locator('[data-id="files"] .notetog').count() === 0 && await page.locator('[data-id="files"] .filetog').count() === 1, "an item with only files shows the file icon and no i");
    check(await page.locator('[data-id="both"] .filetog').evaluate(function (b) { return b.classList.contains("on"); }), "the file icon is lit while files are shown");
    var fileLook = await page.evaluate(function () {
      var both = document.querySelector('[data-id="both"]');
      var only = document.querySelector('[data-id="files"]');
      var tog = both.querySelector(".filetog");
      var noteTog = both.querySelector(".notetog");
      var tb = tog.getBoundingClientRect();
      var nb = noteTog.getBoundingClientRect();
      return {
        w: Math.round(tb.width), h: Math.round(tb.height),
        color: getComputedStyle(tog).color,
        noteColor: getComputedStyle(noteTog).color,
        bothTop: Math.round(tb.top - both.querySelector(".txt").getBoundingClientRect().top),
        onlyHasNote: !!only.querySelector(".note"),
        rowW: Math.round(both.getBoundingClientRect().width),
        togRight: Math.round(tb.right),
        rowRight: Math.round(both.getBoundingClientRect().right)
      };
    });
    check(fileLook.w >= 32 && fileLook.w <= 40 && fileLook.h >= 32 && fileLook.h <= 40, "the file icon tap target matches the 36px note toggle");
    check(fileLook.color === "rgb(245, 197, 66)" && fileLook.noteColor === "rgb(245, 197, 66)", "a shown file icon is gold like a shown note i");
    check(fileLook.togRight <= fileLook.rowRight + 1, "the file icon stays inside the row on a phone");
    await page.screenshot({ path: path.join(ART, "listify-file-icon-shown-v79.png"), fullPage: true });

    await page.click("#menu-btn");
    await page.click("#menu-notes");
    await page.waitForFunction(function () {
      var chips = document.querySelector('[data-id="both"] .fchips');
      var only = document.querySelector('[data-id="files"] .fchips');
      var tog = document.querySelector('[data-id="both"] .filetog');
      return chips && chips.classList.contains("fchips-off") && only && only.classList.contains("fchips-off") && tog && !tog.classList.contains("on");
    });
    check(await page.locator('[data-id="both"] .filetog').count() === 1 && await page.locator('[data-id="files"] .filetog').count() === 1, "hidden files still show the file icon on items that have files");
    var dim = await page.evaluate(function () { return getComputedStyle(document.querySelector('[data-id="files"] .filetog')).color; });
    check(dim === "rgb(90, 116, 168)", "a hidden file icon is muted blue in dark mode (" + dim + ")");
    check(await page.locator('[data-id="files"] .fchips').evaluate(function (n) { return getComputedStyle(n).display === "none"; }), "the files-only item hides its chips");
    await page.screenshot({ path: path.join(ART, "listify-file-icon-hidden-v79.png"), fullPage: true });

    await page.locator('[data-id="files"] .filetog').tap();
    await page.waitForFunction(function () {
      var chips = document.querySelector('[data-id="files"] .fchips');
      var tog = document.querySelector('[data-id="files"] .filetog');
      return chips && !chips.classList.contains("fchips-off") && tog && tog.classList.contains("on");
    });
    check(await page.locator(".ed").count() === 0, "tapping the file icon shows that item's files without opening the editor");
    check(await page.locator('[data-id="both"] .fchips').evaluate(function (n) { return n.classList.contains("fchips-off"); }), "showing one item's files leaves the other item's files hidden");

    await page.locator('[data-id="both"] .notetog').tap();
    await page.waitForFunction(function () {
      var note = document.querySelector('[data-id="both"] .note');
      return note && !note.classList.contains("note-off");
    });
    check(await page.locator('[data-id="both"] .fchips').evaluate(function (n) { return n.classList.contains("fchips-off"); }), "showing one item's note does not force that item's files open");

    await page.evaluate(function () { document.documentElement.setAttribute("data-theme", "light"); });
    var lightDim = await page.evaluate(function () { return getComputedStyle(document.querySelector('[data-id="both"] .filetog')).color; });
    check(lightDim === "rgb(11, 31, 77)", "a hidden file icon is navy in light mode");
    await page.screenshot({ path: path.join(ART, "listify-file-icon-light-v79.png"), fullPage: true });

    check(opened.errors.length === 0, "the phone note and file page raised no script errors: " + opened.errors.join(" | "));
    await mobile.close();

    var desktop = await browser.newContext(desk);
    var deskOpened = await open(desktop);
    var dpage = deskOpened.page;
    var noteBox = await dpage.locator('[data-id="n1"] .note').boundingBox();
    await dpage.mouse.move(noteBox.x + 12, noteBox.y + 10);
    await dpage.mouse.down();
    await dpage.mouse.move(noteBox.x + Math.min(noteBox.width - 12, 120), noteBox.y + 10, { steps: 12 });
    await dpage.mouse.up();
    var deskSel = await dpage.evaluate(function () { return { text: String(window.getSelection()).trim(), editor: !!document.querySelector(".ed") }; });
    check(deskSel.text.length >= 2 && !deskSel.editor, "a desktop drag inside the note selects text and does not open the editor (" + deskSel.text + ")");
    await dpage.locator('[data-id="n1"] .note').click();
    check(await dpage.locator(".ed").count() === 0, "clicking the note on desktop does not open the editor");
    await dpage.evaluate(function () { var s = window.getSelection(); if (s) s.removeAllRanges(); });
    await dpage.locator('[data-id="n1"] .body').click();
    await dpage.locator(".ed").waitFor();
    check(true, "clicking the item title on desktop still opens the editor");
    await dpage.locator('.ed [data-a="cancel"]').click();
    await dpage.locator('[data-id="n1"] .note').waitFor();

    var beforeOrder = await dpage.evaluate(function () {
      return Array.prototype.map.call(document.querySelectorAll("#list-active > li[data-id]"), function (li) { return li.getAttribute("data-id"); }).join(",");
    });
    var h1 = await dpage.locator('[data-id="n1"] .ihandle').boundingBox();
    var row2 = await dpage.locator('[data-id="n2"]').boundingBox();
    await dpage.mouse.move(h1.x + h1.width / 2, h1.y + h1.height / 2);
    await dpage.mouse.down();
    await dpage.mouse.move(h1.x + h1.width / 2, row2.y + row2.height + 8, { steps: 16 });
    await dpage.mouse.up();
    await dpage.waitForTimeout(450);
    var afterOrder = await dpage.evaluate(function () {
      return Array.prototype.map.call(document.querySelectorAll("#list-active > li[data-id]"), function (li) { return li.getAttribute("data-id"); }).join(",");
    });
    check(afterOrder !== beforeOrder && afterOrder.split(",")[0] !== "n1", "dragging ☰ still reorders the item (" + beforeOrder + " -> " + afterOrder + ")");

    var swipeId = afterOrder.split(",")[0];
    var bodyBox = await dpage.locator('[data-id="' + swipeId + '"] .body').boundingBox();
    await dpage.mouse.move(bodyBox.x + bodyBox.width * 0.72, bodyBox.y + bodyBox.height / 2);
    await dpage.mouse.down();
    await dpage.mouse.move(bodyBox.x + bodyBox.width * 0.72 - Math.max(140, bodyBox.width * 0.6), bodyBox.y + bodyBox.height / 2, { steps: 18 });
    await dpage.mouse.up();
    await dpage.waitForSelector("#sheet");
    check(await dpage.locator("#sheet").count() === 1, "swiping on the item title still opens the move sheet");
    check(deskOpened.errors.length === 0, "the desktop note page raised no script errors: " + deskOpened.errors.join(" | "));
    await desktop.close();
  } finally {
    await browser.close();
    server.close();
  }
  if (failed) { console.error(failed + " note/file check(s) failed"); process.exit(1); }
  console.log("ok note select and file icon browser");
}

main().catch(function (err) {
  console.error(err && err.stack || err);
  process.exit(1);
});
