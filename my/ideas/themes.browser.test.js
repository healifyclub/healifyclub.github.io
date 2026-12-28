/* Phone-sized checks: Snow, Fire, Sky, and Fjord appear in Listify's Theme picker and apply cleanly.
   Run: node my/ideas/themes.browser.test.js
   Needs playwright-core (or playwright) and Chrome. */
"use strict";
var http = require("http");
var fs = require("fs");
var path = require("path");

var ROOT = path.join(__dirname, "../..");
var PORT = 9887;
var UID = "qa-user";
var ART = "/opt/cursor/artifacts";
var THEMES = [
  { id: "11", en: "Snow", he: "שלג", night: "#081624", light: "#dceaf4" },
  { id: "12", en: "Fire", he: "אש", night: "#1a0c08", light: "#f6e0b8" },
  { id: "13", en: "Sky", he: "שמיים", night: "#0a2458", light: "#b7d8f8" },
  { id: "14", en: "Fjord", he: "פיורד", night: "#072028", light: "#c5d8dc" }
];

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
function lum(hex) {
  var n = hex.replace("#", "");
  var rgb = [0, 2, 4].map(function (i) {
    var c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  var l1 = lum(a), l2 = lum(b);
  var hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}
function rgbToHex(rgb) {
  var m = String(rgb).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return "";
  return "#" + [m[1], m[2], m[3]].map(function (x) {
    var h = Number(x).toString(16);
    return h.length === 1 ? "0" + h : h;
  }).join("");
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
    deviceScaleFactor: 2,
    serviceWorkers: "block"
  };
  var doc = {
    items: {
      a: { id: "a", sec: "ideas", text: "רעיון לפיורד", note: "הערה קריאה על הרקע", done: false, order: 1, created: 1000, at: 5000 }
    },
    pending: false,
    seeded: true
  };

  async function open(ctx, lang) {
    var page = await ctx.newPage();
    var errors = [];
    page.on("pageerror", function (err) { errors.push(String(err)); });
    await mockCloud(page);
    await page.addInitScript(function (payload) {
      try {
        localStorage.setItem("rg-lang", payload.lang);
        localStorage.setItem("rg-myideas-tab-cur", "ideas");
        localStorage.setItem("cookieFallback", "fb-test-token");
        localStorage.setItem("rg-account-user", JSON.stringify(payload.user));
        localStorage.setItem("rg-myideas-v1:" + payload.user.id, JSON.stringify(payload.doc));
      } catch (e) {}
    }, { user: { id: UID, email: "qa@example.com", name: "QA" }, doc: doc, lang: lang || "he" });
    await page.goto("http://127.0.0.1:" + PORT + "/my/ideas/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(function () { return document.getElementById("build") && document.getElementById("build").textContent === "myideas-v81"; });
    await page.locator('[data-id="a"]').waitFor();
    return { page: page, errors: errors };
  }
  async function openPicker(page) {
    await page.click("#menu-btn");
    await page.click("#menu-theme");
    await page.waitForSelector("#rgbg-sheet:not([hidden])");
    await page.waitForTimeout(80);
  }
  async function pick(page, id) {
    await page.click('#rgbg-sheet .rgbg-sw[data-i="' + id + '"]');
    await page.waitForFunction(function (want) {
      var light = document.documentElement.getAttribute("data-theme") === "light";
      return document.documentElement.getAttribute(light ? "data-rglbg" : "data-rgbg") === want;
    }, id);
  }

  try {
    THEMES.forEach(function (t) {
      check(contrast("#ffffff", t.night) >= 4.5, t.en + " night background keeps white text at contrast " + contrast("#ffffff", t.night).toFixed(2));
      check(contrast("#0b1f4d", t.light) >= 4.5, t.en + " light background keeps navy text at contrast " + contrast("#0b1f4d", t.light).toFixed(2));
    });

    var mobile = await browser.newContext(phone);
    var opened = await open(mobile, "he");
    var page = opened.page;

    await openPicker(page);
    var heNames = await page.evaluate(function () {
      return Array.prototype.map.call(document.querySelectorAll("#rgbg-sheet .rgbg-sw .nm"), function (n) { return n.textContent; });
    });
    check(heNames.indexOf("רקע מקורי") !== -1 && heNames.indexOf("זוהר צפוני") !== -1 && heNames.indexOf("זהב של חצות") !== -1, "the Hebrew picker still lists the original themes");
    check(heNames.indexOf("שלג") !== -1 && heNames.indexOf("אש") !== -1 && heNames.indexOf("שמיים") !== -1 && heNames.indexOf("פיורד") !== -1, "the Hebrew Theme picker shows שלג, אש, שמיים, and פיורד");
    await page.locator('#rgbg-sheet .rgbg-sw[data-i="14"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(ART, "listify_themes_picker_v81.png") });

    var i;
    for (i = 0; i < THEMES.length; i++) {
      var theme = THEMES[i];
      await pick(page, theme.id);
      var applied = await page.evaluate(function () {
        var meta = document.querySelector('meta[name="theme-color"]');
        var body = getComputedStyle(document.body);
        var foot = document.querySelector("footer");
        return {
          bg: document.documentElement.getAttribute("data-rgbg"),
          color: meta ? meta.getAttribute("content") : "",
          stored: localStorage.getItem("rg-myideas-bg"),
          bodyBg: body.backgroundColor,
          foot: foot ? getComputedStyle(foot).color : "",
          fg: getComputedStyle(document.body).color
        };
      });
      check(applied.bg === theme.id && applied.stored === theme.id, theme.he + " applies and stores rg-myideas-bg=" + theme.id);
      check(applied.color === theme.night, theme.he + " updates theme-color to " + theme.night);
      var footHex = rgbToHex(applied.foot);
      var fgHex = rgbToHex(applied.fg);
      check(footHex && contrast(footHex, theme.night) >= 4.5, theme.he + " night footer stays readable (" + footHex + " on " + theme.night + ")");
      check(fgHex && contrast(fgHex, theme.night) >= 4.5, theme.he + " night body text stays readable (" + fgHex + " on " + theme.night + ")");
    }

    await pick(page, "14");
    await page.keyboard.press("Escape");
    await page.waitForFunction(function () { return document.getElementById("rgbg-sheet").hidden; });
    await page.screenshot({ path: path.join(ART, "listify_theme_fjord_v81.png") });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(function () { return document.getElementById("build") && document.getElementById("build").textContent === "myideas-v81"; });
    var persisted = await page.evaluate(function () {
      var meta = document.querySelector('meta[name="theme-color"]');
      return {
        bg: document.documentElement.getAttribute("data-rgbg"),
        stored: localStorage.getItem("rg-myideas-bg"),
        color: meta ? meta.getAttribute("content") : ""
      };
    });
    check(persisted.bg === "14" && persisted.stored === "14" && persisted.color === "#072028", "Fjord persists across reload and keeps theme-color");

    await page.click("#menu-btn");
    await page.click("#menu-night");
    await page.waitForFunction(function () { return document.documentElement.getAttribute("data-theme") === "light"; });
    await openPicker(page);
    for (i = 0; i < THEMES.length; i++) {
      theme = THEMES[i];
      await pick(page, theme.id);
      var lightApplied = await page.evaluate(function () {
        var meta = document.querySelector('meta[name="theme-color"]');
        var foot = document.querySelector("footer");
        return {
          bg: document.documentElement.getAttribute("data-rglbg"),
          color: meta ? meta.getAttribute("content") : "",
          stored: localStorage.getItem("rg-myideas-bg-light"),
          foot: foot ? getComputedStyle(foot).color : "",
          fg: getComputedStyle(document.body).color
        };
      });
      check(lightApplied.bg === theme.id && lightApplied.stored === theme.id, theme.he + " applies in light mode and stores rg-myideas-bg-light=" + theme.id);
      check(lightApplied.color === theme.light, theme.he + " light mode updates theme-color to " + theme.light);
      footHex = rgbToHex(lightApplied.foot);
      fgHex = rgbToHex(lightApplied.fg);
      check(footHex && contrast(footHex, theme.light) >= 4.5, theme.he + " light footer stays readable (" + footHex + " on " + theme.light + ")");
      check(fgHex && contrast(fgHex, theme.light) >= 4.5, theme.he + " light body text stays readable (" + fgHex + " on " + theme.light + ")");
    }
    check(opened.errors.length === 0, "the Hebrew theme page runs without a script error");
    if (opened.errors.length) console.error(opened.errors.join(" | "));
    await mobile.close();

    var enCtx = await browser.newContext(phone);
    var enOpened = await open(enCtx, "en");
    var enPage = enOpened.page;
    await openPicker(enPage);
    var enNames = await enPage.evaluate(function () {
      return Array.prototype.map.call(document.querySelectorAll("#rgbg-sheet .rgbg-sw .nm"), function (n) { return n.textContent; });
    });
    check(enNames.indexOf("Original") !== -1 && enNames.indexOf("Aurora") !== -1 && enNames.indexOf("Midnight gold") !== -1, "the English picker still lists the original themes");
    check(enNames.indexOf("Snow") !== -1 && enNames.indexOf("Fire") !== -1 && enNames.indexOf("Sky") !== -1 && enNames.indexOf("Fjord") !== -1, "the English Theme picker shows Snow, Fire, Sky, and Fjord");
    await pick(enPage, "11");
    var snow = await enPage.evaluate(function () {
      return { bg: document.documentElement.getAttribute("data-rgbg"), stored: localStorage.getItem("rg-myideas-bg") };
    });
    check(snow.bg === "11" && snow.stored === "11", "Snow applies cleanly from the English picker");
    check(enOpened.errors.length === 0, "the English theme page runs without a script error");
    if (enOpened.errors.length) console.error(enOpened.errors.join(" | "));
    await enCtx.close();
  } finally {
    await browser.close();
    server.close();
  }
  if (failed) { console.error(failed + " theme check(s) failed"); process.exit(1); }
  console.log("theme checks passed");
}

main().catch(function (err) {
  console.error(err && err.stack || err);
  process.exit(1);
});
