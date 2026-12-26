/* Android viewport check for Listify attachments against a mocked Appwrite Storage.
   Run: node my/ideas/attachments.browser.test.js
   Needs playwright-core (or playwright) and Chrome. */
"use strict";
var http = require("http");
var https = require("https");
var fs = require("fs");
var path = require("path");
var { execSync } = require("child_process");

var ROOT = path.join(__dirname, "../..");
var PORT = 9881;
var UID = "qa-user";
var PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
var PDF = Buffer.from("%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<<>>\n%%EOF\n");
var ZIP_SIZE = 200 * 1024 * 1024;
var CHUNK = 5 * 1024 * 1024;
var ART = "/opt/cursor/artifacts";
var ZIP_PATH = "/tmp/listify-backup-200mb.zip";
var APPWRITE_PORT = 9897;

function writeZip(file) {
  var fd = fs.openSync(file, "w");
  var chunk = Buffer.alloc(CHUNK, 7);
  var left = ZIP_SIZE;
  while (left > 0) {
    var n = Math.min(left, chunk.length);
    fs.writeSync(fd, chunk, 0, n);
    left -= n;
  }
  fs.closeSync(fd);
}
function ensureCert() {
  if (fs.existsSync("/tmp/listify-dl-key.pem") && fs.existsSync("/tmp/listify-dl-cert.pem")) return;
  execSync('openssl req -x509 -newkey rsa:2048 -keyout /tmp/listify-dl-key.pem -out /tmp/listify-dl-cert.pem -days 1 -nodes -subj "/CN=fra.cloud.appwrite.io"', { stdio: "ignore" });
}
function cors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "X-Fallback-Cookies");
}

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
function permsOf(buf) {
  var raw = Buffer.from(buf).toString("latin1");
  return {
    raw: raw,
    fileId: raw.indexOf("unique()") !== -1,
    field: raw.indexOf('name="permissions[]"') !== -1 || raw.indexOf("permissions%5B%5D") !== -1,
    read: raw.indexOf('read("user:' + UID + '")') !== -1,
    update: raw.indexOf('update("user:' + UID + '")') !== -1,
    del: raw.indexOf('delete("user:' + UID + '")') !== -1,
    file: raw.indexOf('name="file"') !== -1,
    png: raw.indexOf(".png") !== -1,
    pdf: raw.indexOf(".pdf") !== -1
  };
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
    var uploads = [];
    var reads = [];
    var deletes = [];
    var cloud = {};
    var releases = [];
    function hold() {
      return new Promise(function (resolve) {
        var t = setTimeout(resolve, 20000);
        releases.push(function () { clearTimeout(t); resolve(); });
      });
    }
    function release() { var fn = releases.shift(); if (fn) fn(); }
    var ctx = await browser.newContext(phone);
    var page = await ctx.newPage();
    var errors = [];
    page.on("pageerror", function (err) { errors.push(String(err) + "\n" + (err && err.stack || "")); });
    page.on("console", function (msg) {
      if (msg.type() !== "error") return;
      var text = msg.text();
      if (text.indexOf("Failed to load resource") !== -1 && text.indexOf("404") !== -1) return;
      errors.push(text);
    });
    page.on("response", function (r) {
      if (r.status() >= 400 && r.url().indexOf("fra.cloud.appwrite.io") === -1) errors.push(r.status() + " " + r.url());
    });
    await page.route("https://fra.cloud.appwrite.io/**", async function (route) {
      var req = route.request();
      var url = new URL(req.url());
      var method = req.method();
      var headers = req.headers();
      if (url.pathname.indexOf("/storage/buckets/attachments/files") !== -1) {
        if (method === "POST") {
          var body = req.postDataBuffer() || Buffer.alloc(0);
          var range = headers["content-range"] || "";
          var xid = headers["x-appwrite-id"] || "";
          uploads.push({ headers: headers, type: headers["content-type"] || "", perms: permsOf(body), range: range, xid: xid, bytes: body.length });
          if (range) {
            var zipId = xid || "att-zip-1";
            await new Promise(function (resolve) { setTimeout(resolve, 280); });
            return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: zipId, name: "backup.zip", mimeType: "application/zip", sizeOriginal: body.length }) });
          }
          await hold();
          var id = uploads[uploads.length - 1].perms.pdf ? "att-pdf-1" : "att-img-1";
          return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: id, name: id, mimeType: id.indexOf("pdf") !== -1 ? "application/pdf" : "image/png", sizeOriginal: body.length }) });
        }
        if (method === "GET") {
          reads.push({ url: url.pathname, headers: headers });
          var pdf = url.pathname.indexOf("att-pdf-1") !== -1;
          return route.fulfill({ status: 200, contentType: pdf ? "application/pdf" : "image/png", body: pdf ? PDF : PNG });
        }
        if (method === "DELETE") {
          deletes.push({ url: url.pathname, headers: headers });
          return route.fulfill({ status: 204, body: "" });
        }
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
        a: { id: "a", sec: "ideas", text: "משימה עם קובץ", note: "הערה קצרה", price: 12, done: false, order: 1, created: 1000, at: 5000 },
        b: { id: "b", sec: "ideas", text: "פריט שני", done: false, order: 2, created: 1000, at: 4000 }
      },
      pending: false,
      seeded: true
    };
    await page.addInitScript(function (payload) {
      try {
        if (!window.localStorage) return;
        localStorage.setItem("rg-lang", "he");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: doc });
    await page.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(function () { return document.getElementById("build") && document.getElementById("build").textContent === "myideas-v76"; });
    await page.getByText("משימה עם קובץ", { exact: true }).waitFor();
    check(await page.getByText("פריט שני", { exact: true }).count() === 1, "the other item is on the list before any upload");
    await page.getByText("משימה עם קובץ", { exact: true }).click();
    await page.locator(".fatt").waitFor();
    check((await page.locator(".fatt").innerText()).indexOf("צרף קובץ") !== -1, "the editor shows צרף קובץ");
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(ART, "listify-attach-editor.png"), fullPage: true });
    var setFiles = page.locator(".finput").setInputFiles([
      { name: "תמונה.png", mimeType: "image/png", buffer: PNG },
      { name: "מסמך.pdf", mimeType: "application/pdf", buffer: PDF }
    ]);
    await page.locator(".fstat").waitFor();
    var smallStat = await page.locator(".fstat").innerText();
    check(smallStat.indexOf("מעלה קובץ") !== -1, "uploading shows מעלה קובץ...");
    check(/%/.test(smallStat), "a small upload shows a percentage: " + smallStat);
    check(await page.locator(".fprog").count() === 1 && !(await page.locator(".fprog").isHidden()), "a small upload shows the progress bar");
    check((await page.locator("html").getAttribute("dir")) === "rtl", "Hebrew upload progress stays in a right-to-left layout");
    await page.screenshot({ path: path.join(ART, "listify-upload-progress-small-v76.png"), fullPage: true });
    var t0 = Date.now();
    while (uploads.length < 1 && Date.now() - t0 < 8000) await page.waitForTimeout(50);
    check(uploads.length >= 1, "the first upload reached storage");
    release();
    t0 = Date.now();
    while (uploads.length < 2 && Date.now() - t0 < 8000) await page.waitForTimeout(50);
    check(uploads.length === 2, "image and PDF were uploaded separately");
    release();
    await setFiles;
    await page.locator(".fchip").nth(1).waitFor();
    check(await page.locator(".fchip").count() === 2, "both file names are shown");
    check((await page.locator(".fchip").nth(0).innerText()).indexOf("תמונה.png") !== -1, "the image chip shows its name");
    check((await page.locator(".fchip").nth(1).innerText()).indexOf("מסמך.pdf") !== -1, "the PDF chip shows its name");
    uploads.forEach(function (u, i) {
      check(u.headers["x-appwrite-project"] === "6adef4a40004c12a1e9c", "upload " + i + " sends the project header");
      check(u.headers["x-fallback-cookies"] === "fb-test-token", "upload " + i + " sends X-Fallback-Cookies");
      check((u.type || "").indexOf("multipart/form-data") === 0, "upload " + i + " is multipart");
      check(u.perms.fileId && u.perms.field && u.perms.read && u.perms.update && u.perms.del && u.perms.file, "upload " + i + " sends fileId unique() and private permissions[]");
    });
    check(uploads.some(function (u) { return u.perms.png && !u.perms.pdf; }) && uploads.some(function (u) { return u.perms.pdf; }), "one upload is the image and one is the PDF");
    var stored = await page.evaluate(function (uid) {
      return JSON.parse(localStorage.getItem("rg-myideas-v1:" + uid) || "{}");
    }, UID);
    var fa = stored.items && stored.items.a && stored.items.a.files;
    check(Array.isArray(fa) && fa.length === 2 && fa[0].id === "att-img-1" && fa[1].id === "att-pdf-1", "metadata is stored on the item");
    check(stored.items.a.note === "הערה קצרה" && stored.items.a.price === 12 && stored.items.b.text === "פריט שני", "the note, price, and the other item stayed");
    var cloudHit = false;
    var id;
    for (id in cloud) {
      var v = cloud[id];
      if (typeof v === "string" && v.indexOf("att-pdf-1") !== -1 && v.indexOf("פריט שני") !== -1 && v.indexOf("משימה עם קובץ") !== -1) cloudHit = true;
    }
    var t1 = Date.now();
    while (!cloudHit && Date.now() - t1 < 8000) {
      await page.waitForTimeout(100);
      for (id in cloud) {
        v = cloud[id];
        if (typeof v === "string" && v.indexOf("att-pdf-1") !== -1 && v.indexOf("פריט שני") !== -1) cloudHit = true;
      }
    }
    check(cloudHit, "the normal items sync kept both items and the file metadata");
    await page.screenshot({ path: path.join(ART, "listify-attach-chips.png"), fullPage: true });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("משימה עם קובץ", { exact: true }).waitFor();
    await page.locator(".fchip").nth(1).waitFor();
    check(await page.locator(".fchip").count() === 2, "both chips are still there after reload");
    check(await page.getByText("פריט שני", { exact: true }).count() === 1, "the other item is still there after reload");
    check((await page.locator("li", { hasText: "משימה עם קובץ" }).locator("input.pin").inputValue()) === "12", "the price survived reload");

    await page.locator(".fchip", { hasText: "תמונה.png" }).click();
    await page.locator("#fileview img").waitFor();
    var imgSrc = await page.locator("#fileview img").getAttribute("src");
    check(imgSrc.indexOf("blob:") === 0 && imgSrc.indexOf("appwrite.io") === -1, "the image opens from a blob URL");
    check((await page.locator("#fileview").innerText()).indexOf("הורדה") !== -1, "the image modal has a download button");
    check((await page.locator("#fileview").innerHTML()).indexOf("fra.cloud.appwrite.io") === -1, "the modal does not expose an Appwrite link");
    check(reads.some(function (r) { return r.url.indexOf("/files/att-img-1/view") !== -1 && r.headers["x-appwrite-project"] === "6adef4a40004c12a1e9c" && r.headers["x-fallback-cookies"] === "fb-test-token"; }), "opening the image uses GET /view with the session headers");
    await page.screenshot({ path: path.join(ART, "listify-attach-image.png"), fullPage: true });
    var readsBeforeDl = reads.length;
    await page.locator("#fileview [data-fv=dl]").click();
    await page.waitForTimeout(200);
    check(reads.length === readsBeforeDl, "download uses the blob already fetched");
    check(page.url().indexOf("appwrite.io") === -1, "download does not navigate to Appwrite");
    await page.locator("#fileview [data-fv=x]").click();
    await page.locator("#fileview").waitFor({ state: "detached" });

    await page.locator(".fchip", { hasText: "מסמך.pdf" }).click();
    await page.locator("#fileview iframe").waitFor();
    var frameSrc = await page.locator("#fileview iframe").getAttribute("src");
    check(frameSrc.indexOf("blob:") === 0, "the PDF opens in the modal from a blob URL");
    check(reads.some(function (r) { return r.url.indexOf("/files/att-pdf-1/view") !== -1 && r.headers["x-fallback-cookies"] === "fb-test-token"; }), "opening the PDF uses GET /view with the session headers");
    await page.screenshot({ path: path.join(ART, "listify-attach-pdf.png"), fullPage: true });
    await page.locator("#fileview [data-fv=x]").click();

    var dialogs = [];
    page.once("dialog", function (d) { dialogs.push(d.message()); return d.accept(); });
    await page.locator(".frow", { hasText: "תמונה.png" }).locator(".fchipx").click();
    await page.waitForFunction(function () { return document.querySelectorAll(".fchip").length === 1; });
    check(dialogs.length === 1 && dialogs[0].indexOf("למחוק את הקובץ") !== -1 && dialogs[0].indexOf("תמונה.png") !== -1, "delete asks before removing the file");
    check(deletes.length === 1 && deletes[0].url.indexOf("/files/att-img-1") !== -1 && deletes[0].headers["x-appwrite-project"] === "6adef4a40004c12a1e9c" && deletes[0].headers["x-fallback-cookies"] === "fb-test-token", "delete calls DELETE with the session headers");
    var afterDel = await page.evaluate(function (uid) {
      var doc = JSON.parse(localStorage.getItem("rg-myideas-v1:" + uid) || "{}");
      return { files: doc.items.a.files, b: doc.items.b.text, note: doc.items.a.note };
    }, UID);
    check(afterDel.files.length === 1 && afterDel.files[0].id === "att-pdf-1" && afterDel.b === "פריט שני" && afterDel.note === "הערה קצרה", "the PDF stays, and the other item is untouched");
    var tDel = Date.now();
    var cloudOne = false;
    while (!cloudOne && Date.now() - tDel < 8000) {
      await page.waitForTimeout(150);
      for (id in cloud) {
        try {
          var parsed = JSON.parse(cloud[id]);
          var filesNow = parsed && parsed.items && parsed.items.a && parsed.items.a.files;
          if (filesNow && filesNow.length === 1 && filesNow[0].id === "att-pdf-1") cloudOne = true;
        } catch (e3) {}
      }
    }
    if (!cloudOne) {
      var snap = await page.evaluate(function (uid) {
        var doc = JSON.parse(localStorage.getItem("rg-myideas-v1:" + uid) || "{}");
        var a = doc.items && doc.items.a;
        return a ? { at: a.at, files: a.files, f: a._f && a._f.files } : null;
      }, UID);
      console.log("DELETE DID NOT REACH CLOUD", JSON.stringify(snap), JSON.stringify(cloud).slice(0, 500));
    }
    check(cloudOne, "deleting a file syncs the shorter list without dropping the item");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".fchip").waitFor();
    check(await page.locator(".fchip").count() === 1 && (await page.locator(".fchip").innerText()).indexOf("מסמך.pdf") !== -1, "after reload only the PDF remains");
    await page.screenshot({ path: path.join(ART, "listify-attach-after-delete.png"), fullPage: true });

    var posts = uploads.length;
    var bigMsg = await page.evaluate(function () {
      return window.RGListifyFiles.upload({ name: "huge.zip", size: window.RGListifyFiles.MAX + 1, type: "application/zip" }).then(function () { return "ok"; }, function (e) { return e.message; });
    });
    check(bigMsg.indexOf("הקובץ גדול מדי") !== -1 && bigMsg.indexOf("250") !== -1 && uploads.length === posts, "a file over 250 MB is refused in the page without an upload");

    await page.getByText("משימה עם קובץ", { exact: true }).click();
    await page.locator(".fatt").waitFor();
    var zipStart = uploads.length;
    writeZip(ZIP_PATH);
    await page.locator(".finput").setInputFiles([ZIP_PATH]);
    await page.locator(".fstat").waitFor();
    var zipPcts = [];
    var zipEta = "";
    var zipStat = "";
    var tZip = Date.now();
    while (Date.now() - tZip < 20000) {
      zipStat = await page.locator(".fstat").innerText().catch(function () { return ""; });
      var mPct = zipStat.match(/(\d+)%/);
      if (mPct) zipPcts.push(Number(mPct[1]));
      if (zipStat.indexOf("נותרו") !== -1) zipEta = zipStat;
      if (zipPcts.length >= 2 && zipPcts[zipPcts.length - 1] > zipPcts[0] && zipEta) break;
      if (await page.locator(".fchip", { hasText: "listify-backup-200mb.zip" }).count()) break;
      await page.waitForTimeout(200);
    }
    check(zipStat.indexOf("מעלה קובץ") !== -1 && zipStat.indexOf("listify-backup-200mb.zip") !== -1, "the large upload names the file: " + zipStat);
    check(zipPcts.length >= 1, "the large upload shows a percentage");
    check(zipPcts.some(function (p, n) { return n && p > zipPcts[0]; }) || (zipPcts.length && zipPcts[zipPcts.length - 1] > 0), "the large upload percentage rises: " + zipPcts.join(","));
    check(zipEta.indexOf("נותרו") !== -1, "the large upload shows an ETA: " + (zipEta || zipStat));
    check(await page.locator(".fprog").count() === 1, "the large upload shows the progress bar");
    await page.screenshot({ path: path.join(ART, "listify-upload-progress-large-v76.png"), fullPage: true });
    var laterPct = zipPcts.length ? zipPcts[zipPcts.length - 1] : 0;
    var tLater = Date.now();
    while (Date.now() - tLater < 8000) {
      zipStat = await page.locator(".fstat").innerText().catch(function () { return ""; });
      var mLater = zipStat.match(/(\d+)%/);
      if (mLater && Number(mLater[1]) >= laterPct + 10) { laterPct = Number(mLater[1]); break; }
      if (await page.locator(".fchip", { hasText: "listify-backup-200mb.zip" }).count()) break;
      await page.waitForTimeout(200);
    }
    check(laterPct >= 10, "the large upload percentage keeps rising: " + laterPct + "% · " + zipStat);
    await page.screenshot({ path: path.join(ART, "listify-upload-progress-large-later-v76.png"), fullPage: true });
    await page.locator(".fchip", { hasText: "listify-backup-200mb.zip" }).waitFor({ timeout: 120000 });
    var zipUploads = uploads.slice(zipStart);
    var expectChunks = Math.ceil(ZIP_SIZE / CHUNK);
    check(zipUploads.length === expectChunks, "the ~200 MB zip was sent as " + expectChunks + " chunks, got " + zipUploads.length);
    check(zipUploads[0] && zipUploads[0].range === "bytes 0-" + (CHUNK - 1) + "/" + ZIP_SIZE && !zipUploads[0].xid, "the first chunk has Content-Range and no file id yet");
    check(zipUploads.slice(1).every(function (u) { return u.xid === "att-zip-1" && /^bytes \d+-\d+\/\d+$/.test(u.range); }), "later chunks send X-Appwrite-Id and Content-Range");
    check(zipUploads.every(function (u) { return u.headers["x-appwrite-project"] === "6adef4a40004c12a1e9c" && u.headers["x-fallback-cookies"] === "fb-test-token" && u.perms.field && u.perms.read && u.perms.update && u.perms.del; }), "every chunk keeps the session headers and private permissions");
    var lastRange = zipUploads[zipUploads.length - 1] && zipUploads[zipUploads.length - 1].range;
    check(lastRange === "bytes " + ((expectChunks - 1) * CHUNK) + "-" + (ZIP_SIZE - 1) + "/" + ZIP_SIZE, "the last chunk ends at the final byte: " + lastRange);
    var zipStored = await page.evaluate(function (uid) {
      var doc = JSON.parse(localStorage.getItem("rg-myideas-v1:" + uid) || "{}");
      return doc.items && doc.items.a && doc.items.a.files;
    }, UID);
    check(Array.isArray(zipStored) && zipStored.some(function (f) { return f.id === "att-zip-1" && f.name === "listify-backup-200mb.zip" && f.size === ZIP_SIZE; }), "the large attachment is recorded on the item");
    await page.screenshot({ path: path.join(ART, "listify-attach-large-zip.png"), fullPage: true });
    posts = uploads.length;

    await page.getByText("משימה עם קובץ", { exact: true }).click();
    await page.locator(".fatt").waitFor();
    await ctx.setOffline(true);
    await page.locator(".fatt").click();
    await page.locator("#toast .tmsg").waitFor();
    var toast = await page.locator("#toast .tmsg").innerText();
    check(toast.indexOf("אין חיבור") !== -1, "offline attach explains that a connection is required");
    check(uploads.length === posts, "offline attach does not upload");
    await ctx.setOffline(false);
    check(errors.length === 0, "the signed-in page raised no script errors: " + errors.join(" | "));
    await ctx.close();

    var outUploads = 0;
    var outCtx = await browser.newContext(phone);
    var out = await outCtx.newPage();
    var outErrors = [];
    out.on("pageerror", function (err) { outErrors.push(String(err)); });
    await out.route("https://fra.cloud.appwrite.io/**", function (route) {
      var url = new URL(route.request().url());
      if (url.pathname.indexOf("/storage/buckets/attachments/") !== -1) outUploads++;
      if (url.pathname === "/v1/account" || url.pathname === "/v1/account/") {
        return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "missing", type: "user_unauthorized" }) });
      }
      return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "missing" }) });
    });
    await out.addInitScript(function () { localStorage.setItem("rg-lang", "he"); });
    await out.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await out.locator("[data-when=out]").waitFor();
    check(await out.locator("main").isHidden(), "signed out hides the private lists");
    var signed = await out.evaluate(function () {
      var f = new File([new Uint8Array([1, 2, 3, 4])], "x.png", { type: "image/png" });
      return window.RGListifyFiles.upload(f).then(function () { return "ok"; }, function (e) {
        return window.RGListifyFiles.blockReason() + "\n" + e.message;
      });
    });
    check(signed.indexOf("כדי לצרף קבצים צריך להתחבר לחשבון.") !== -1, "signed out explains that sign-in is required");
    check(outUploads === 0, "signed out does not call storage");
    check(outErrors.length === 0, "the signed-out page raised no script errors");
    await out.screenshot({ path: path.join(ART, "listify-attach-signed-out.png"), fullPage: true });
    await outCtx.close();

    var enHold = [];
    var enCtx = await browser.newContext(phone);
    var en = await enCtx.newPage();
    var enErrors = [];
    en.on("pageerror", function (err) { enErrors.push(String(err)); });
    await en.route("https://fra.cloud.appwrite.io/**", async function (route) {
      var req = route.request();
      var url = new URL(req.url());
      if (url.pathname.indexOf("/storage/buckets/attachments/files") !== -1 && req.method() === "POST") {
        await new Promise(function (resolve) { enHold.push(resolve); });
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ $id: "att-en-1", name: "notes.txt", mimeType: "text/plain", sizeOriginal: 4 }) });
      }
      if (url.pathname === "/v1/account" || url.pathname === "/v1/account/") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ $id: UID, email: "qa@example.com", name: "QA", passwordUpdate: "2020-01-01T00:00:00.000+00:00" }) });
      }
      if (url.pathname.indexOf("/rows") !== -1 && req.method() === "GET") {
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
    await en.locator(".fatt").waitFor();
    check((await en.locator("html").getAttribute("dir")) === "ltr", "English upload progress uses a left-to-right layout");
    await en.locator(".finput").setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("note") }]);
    await en.locator(".fstat").waitFor();
    var enStat = await en.locator(".fstat").innerText();
    check(enStat.indexOf("Uploading file") !== -1 && /%/.test(enStat), "English mode shows upload percentage: " + enStat);
    check(enStat.indexOf("Estimating time left") !== -1 || enStat.indexOf("left") !== -1, "English mode shows an ETA: " + enStat);
    await en.screenshot({ path: path.join(ART, "listify-upload-progress-english-v76.png"), fullPage: true });
    enHold.forEach(function (fn) { fn(); });
    await en.locator(".fchip", { hasText: "notes.txt" }).waitFor();
    check(enErrors.length === 0, "the English upload page raised no script errors: " + enErrors.join(" | "));
    await enCtx.close();

    ensureCert();
    writeZip(ZIP_PATH);
    var dlReads = [];
    var appwrite = https.createServer({
      key: fs.readFileSync("/tmp/listify-dl-key.pem"),
      cert: fs.readFileSync("/tmp/listify-dl-cert.pem")
    }, function (req, res) {
      cors(req, res);
      if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
      var u = req.url || "";
      if (u.indexOf("/storage/buckets/attachments/files/att-zip-1/download") !== -1) {
        dlReads.push({ url: u, project: req.headers["x-appwrite-project"], fallback: req.headers["x-fallback-cookies"] });
        res.writeHead(200, { "content-type": "application/zip", "content-length": String(ZIP_SIZE) });
        fs.createReadStream(ZIP_PATH).pipe(res);
        return;
      }
      if (u === "/v1/account" || u.indexOf("/v1/account?") === 0) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ $id: UID, email: "qa@example.com", name: "QA", passwordUpdate: "2020-01-01T00:00:00.000+00:00" }));
        return;
      }
      if (u.indexOf("/rows") !== -1 && req.method === "GET") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "missing", type: "document_not_found" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
    await new Promise(function (resolve) { appwrite.listen(APPWRITE_PORT, "127.0.0.1", resolve); });
    var dlBrowser = await chromium.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--ignore-certificate-errors", "--host-resolver-rules=MAP fra.cloud.appwrite.io 127.0.0.1:" + APPWRITE_PORT]
    });
    var dlCtx = await dlBrowser.newContext(Object.assign({}, phone, { acceptDownloads: true, ignoreHTTPSErrors: true }));
    var dlPage = await dlCtx.newPage();
    var dlErrors = [];
    dlPage.on("pageerror", function (err) { dlErrors.push(String(err)); });
    dlPage.on("console", function (msg) {
      if (msg.type() !== "error") return;
      var text = msg.text();
      if (text.indexOf("Failed to load resource") !== -1 && text.indexOf("404") !== -1) return;
      dlErrors.push(text);
    });
    dlPage.on("response", function (r) {
      if (r.status() >= 400 && r.url().indexOf("fra.cloud.appwrite.io") === -1) dlErrors.push(r.status() + " " + r.url());
    });
    var dlDoc = {
      items: {
        a: { id: "a", sec: "ideas", text: "משימה עם קובץ", note: "הערה קצרה", price: 12, done: false, order: 1, created: 1000, at: 5000, files: [{ id: "att-zip-1", name: "listify-backup-200mb.zip", size: ZIP_SIZE, mime: "application/zip", at: 6000 }] }
      },
      pending: false,
      seeded: true
    };
    await dlPage.addInitScript(function (payload) {
      try {
        localStorage.setItem("rg-lang", "he");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: dlDoc });
    await dlPage.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await dlPage.locator(".fchip", { hasText: "listify-backup-200mb.zip" }).waitFor();
    var downloadPromise = dlPage.waitForEvent("download", { timeout: 120000 });
    await dlPage.locator(".fchip", { hasText: "listify-backup-200mb.zip" }).click();
    var download = await downloadPromise;
    check(download.suggestedFilename() === "listify-backup-200mb.zip", "the zip download keeps the file name");
    var downloaded = await download.path();
    check(downloaded && fs.statSync(downloaded).size === ZIP_SIZE, "Android Chrome saved the ~200 MB zip");
    check(dlReads.length === 1 && dlReads[0].project === "6adef4a40004c12a1e9c" && dlReads[0].fallback === "fb-test-token", "the large zip is fetched with the signed-in session");
    check(dlPage.url().indexOf("appwrite.io") === -1, "the large download does not navigate to Appwrite");
    check(dlErrors.length === 0, "the large download raised no script errors: " + dlErrors.join(" | "));
    await dlPage.screenshot({ path: path.join(ART, "listify-attach-large-download.png"), fullPage: true });
    await dlCtx.close();
    await dlBrowser.close();
    appwrite.close();
    try { fs.unlinkSync(ZIP_PATH); } catch (eZip) {}
  } finally {
    await browser.close();
    server.close();
  }
  if (failed) { console.error(failed + " browser check(s) failed"); process.exit(1); }
  console.log("ok attachments browser");
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
