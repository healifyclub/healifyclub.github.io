/* Balancify EN checks. Run: node balancify-en/app.test.js */
var fs = require("fs");
var path = require("path");
var vm = require("vm");
var assert = require("assert");
var dir = __dirname;
function read(name) { return fs.readFileSync(path.join(dir, name), "utf8"); }
var ctx = { window: {} };
vm.runInNewContext(read("data.js"), ctx);
var data = ctx.window.BAL_DATA;
var M = require("./model.js");
var SS = require("./rg-sync-status.js");
var HEB = /[\u0590-\u05FF]/;

assert.strictEqual(data.APP_NAME.en, "Balancify");
assert.strictEqual(data.subtitle.en.indexOf("calm, balance and flow") !== -1, true);

var fresh = M.buildFromLegacy(data, function () { return null; }, 1000);
var lists = M.lists(fresh.items);
assert.strictEqual(lists.length, 5, "five starting lists");
assert.strictEqual(M.nameOf(lists[0], "en"), "High stress level?");
assert.strictEqual(M.nameOf(lists[1], "en"), "Disconnection or dissociation?");
assert.strictEqual(M.nameOf(lists[2], "en"), "Inner chaos and unease?");
assert.ok(M.nameOf(lists[3], "en").indexOf("wellness") !== -1, "4th list is the wellness list");
assert.strictEqual(M.nameOf(lists[4], "en"), "Power visualizations");
lists.forEach(function (c) {
  assert.ok(!HEB.test(M.nameOf(c, "en")), "English list name: " + M.nameOf(c, "en"));
  M.itemsInList(fresh.items, c.cat).forEach(function (x) {
    var text = M.textOf(x, "en"), note = M.noteOf(x, "en");
    assert.ok(text && !HEB.test(text), "English item " + x.id + ": " + text);
    assert.ok(!HEB.test(note), "English note " + x.id + ": " + note);
    (x.links || []).forEach(function (l) { assert.ok(l.en && !HEB.test(l.en), "English link"); });
  });
});
var stress = M.itemsInList(fresh.items, "stress");
assert.strictEqual(M.textOf(stress[0], "en"), "Movement");
assert.ok(M.noteOf(stress[0], "en").indexOf("jumps") !== -1, "detail becomes the English note");
var air = M.itemsInList(fresh.items, "wellness").filter(function (x) { return M.textOf(x, "en") === "Air purification"; })[0];
assert.ok(air && M.noteOf(air, "en").indexOf("HEPA") !== -1, "info text becomes the note");
assert.ok(M.itemsInList(fresh.items, "power").some(function (x) { return M.textOf(x, "en").indexOf("What am I trying") === 0; }), "research questions stay as items");
assert.ok(!M.itemsInList(fresh.items, "wellness").some(function (x) { return M.noteOf(x, "en") === "Explanation coming soon"; }), "placeholder explanations are not notes");
var toolkit = M.itemsInList(fresh.items, "power").filter(function (x) { return M.textOf(x, "en") === "Toolkit"; })[0];
assert.ok(toolkit, "the toolkit item uses the existing English wording");

var hidden = { v: 2, notes: { "b:chaos:0": { he: "הערה שלי", en: "My note" } }, titles: { "b:stress:1": { he: "קול חדש", en: "New voice" } }, custom: { "u:mine": { id: "u:mine", list: "chaos", he: "פריט שלי", en: "Mine", note: { he: "נשמר", en: "Kept" }, seq: 5 } }, hidden: { "b:stress:0": 1 }, loc: { "b:dissoc:0": "chaos" }, order: {}, marks: { "b:stress:2": "ok" } };
var kept = M.buildFromLegacy(data, function (k) {
  if (k === M.USER_KEY) return JSON.stringify(hidden);
  if (k === M.CHK_PREFIX + "chaos") return JSON.stringify(["תה"]);
  return null;
}, 1000);
assert.ok(!kept.items["b:stress:0"], "a hidden item stays out");
assert.strictEqual(M.textOf(kept.items["b:stress:1"], "en"), "New voice");
assert.strictEqual(M.noteOf(kept.items["b:chaos:0"], "en"), "My note");
assert.strictEqual(kept.items["u:mine"].sec, "chaos");
assert.strictEqual(M.noteOf(kept.items["u:mine"], "en"), "Kept");
assert.strictEqual(kept.items["b:dissoc:0"].sec, "chaos", "moved item stays on the list it was moved to");
assert.strictEqual(kept.items["b:stress:2"].mark, "ok");
var tea = M.itemsInList(kept.items, "chaos").filter(function (x) { return x.en === "Tea"; })[0];
assert.strictEqual(tea && tea.mark, "ok", "a checked guideline is kept as a mark");

var plan = M.planSync(fresh.items, null, SS.mergeRecords);
assert.strictEqual(plan.upload, true, "first sync uploads");
assert.strictEqual(plan.keptLocal, true, "first sync keeps every local record");
assert.strictEqual(Object.keys(plan.items).length, Object.keys(fresh.items).length);
var cloud = { items: { extra: { id: "extra", sec: "stress", he: "From the cloud", en: "From the cloud", at: 50, order: 99, _f: { en: 50, "~": 50 } } } };
var both = M.planSync(fresh.items, cloud, SS.mergeRecords);
assert.ok(both.items.extra && both.items["b:stress:1"], "cloud and local records are both kept");
assert.strictEqual(both.keptLocal, true);
assert.strictEqual(M.versionLabel("rg-balancify-en-v1"), "balancify-en-v1");
assert.strictEqual(M.APP, "balancify-en");
assert.strictEqual(M.KEY, "items");
assert.strictEqual(M.USER_KEY, "rg-balancify-en-user");
assert.strictEqual(M.ORD_KEY, "rg-balancify-en-order");
assert.strictEqual(M.CHK_PREFIX, "rg-balancify-en-checked-");
assert.strictEqual(M.DOC_KEY, "rg-balancify-en-doc");
assert.strictEqual(M.CLAIM_KEY, "rg-balancify-en-claimed");
assert.strictEqual(M.cacheKey("u1"), "rg-balancify-en-v1:u1");
assert.strictEqual(M.histKey("u1"), "rg-balancify-en-hist2:u1");
assert.strictEqual(M.histKey(""), "rg-balancify-en-hist2:local");
assert.strictEqual(M.lastKey("u1"), "rg-balancify-en-lastsync:u1");
assert.strictEqual(M.noteKey("u1"), "rg-balancify-en-notefold:u1");
assert.strictEqual(M.noteKey(""), "rg-balancify-en-notefold:local");

/* Hebrew Balancify keys are a different namespace. Reading them must not seed this app. */
var hebrewDoc = { v: 1, seeded: true, items: { secret: { id: "secret", type: "cat", cat: "secret", nameEn: "SECRET HEBREW DOC", at: 5 } } };
var hebrewStore = {};
hebrewStore["rg-balancify-doc"] = JSON.stringify(hebrewDoc);
hebrewStore["rg-balancify-user"] = JSON.stringify({ v: 2, titles: { "b:stress:1": { he: "קול חי", en: "LEAKED" } }, notes: {}, custom: {}, hidden: {}, loc: {}, order: {}, marks: {} });
hebrewStore["rg-balancify-order"] = JSON.stringify({ chaos: ["Hot chocolate", "Tea"] });
hebrewStore["rg-balancify-checked-stress"] = JSON.stringify(["Touch"]);
hebrewStore["rg-balancify-theme"] = "light";
hebrewStore["rg-balancify-bg"] = "forest";
var hebrewBefore = JSON.stringify(hebrewStore);
var asked = [];
function hebrewGet(k) {
  asked.push(k);
  return Object.prototype.hasOwnProperty.call(hebrewStore, k) ? hebrewStore[k] : null;
}
var isolated = M.adopt(data, hebrewGet);
assert.ok(asked.length > 0 && asked.every(function (k) { return k.indexOf("rg-balancify-en-") === 0; }), "only English-app keys are read: " + asked.join(","));
assert.strictEqual(JSON.stringify(hebrewStore), hebrewBefore, "Hebrew keys are left untouched");
assert.strictEqual(isolated.fresh, true);
assert.ok(!isolated.doc.items.secret, "a Hebrew document is not opened");
assert.strictEqual(M.textOf(isolated.doc.items["b:stress:1"], "en"), "Voice", "a Hebrew title edit is not applied");
assert.notStrictEqual(M.itemsInList(isolated.doc.items, "chaos")[0].en, "Hot chocolate", "a Hebrew order is not applied");
var touch = M.itemsInList(isolated.doc.items, "stress").filter(function (x) { return x.en === "Touch"; })[0];
assert.ok(!touch.mark, "a Hebrew check mark is not applied");

var html = read("index.html"), app = read("app.js"), css = read("style.css"), sw = read("sw.js"), man = read("manifest.json"), ver = read("version.js"), sync = read("rg-sync-status.js"), model = read("model.js");
assert.ok(html.indexOf('lang="en"') !== -1 && html.indexOf('dir="ltr"') !== -1, "the document is English LTR");
assert.ok(html.indexOf('d.lang="en"') !== -1 && html.indexOf('d.dir="ltr"') !== -1, "English LTR is locked before first paint");
assert.ok(html.indexOf("<title>Balancify EN</title>") !== -1 && html.indexOf('apple-mobile-web-app-title" content="Balancify EN"') !== -1, "the tab and Apple title are Balancify EN");
assert.ok(!HEB.test(html), "the page source has no Hebrew");
assert.ok(html.indexOf('id="lang-menu"') === -1 && html.indexOf('data-menu="lang"') === -1 && html.indexOf('id="lang-he"') === -1 && html.indexOf('id="lang-en"') === -1 && html.indexOf('class="lang"') === -1, "there is no language switcher");
assert.ok(html.indexOf('getItem("rg-lang")') === -1 && html.indexOf("rg-lang") === -1, "this app does not read or sync the shared language key");
["Back", "Notes", "Add", "Print", "Search", "History", "Backup", "Zoom", "Display", "Colors", "Account"].forEach(function (word) {
  assert.ok(html.indexOf(">" + word + "<") !== -1, "menu has " + word);
});
assert.ok(html.indexOf("📲 Install app") !== -1 && html.indexOf("rg-balancify-en-inst-off") !== -1, "the install button is English and uses its own dismiss key");
assert.ok(html.indexOf('syncPrefs(["rg-balancify-en-theme", "rg-balancify-en-bg"])') !== -1, "only this app's theme and background sync");
assert.ok(html.indexOf("rg-balancify-en-theme") !== -1 && html.indexOf("rg-balancify-en-bg") !== -1, "theme and background use English-app keys");
assert.ok(app.indexOf('var lang = "en"') !== -1 && app.indexOf('lang = "en"') !== -1, "the UI language variable is English");
assert.ok(app.indexOf('d.lang = "en"') !== -1 && app.indexOf('d.dir = "ltr"') !== -1 && app.indexOf('document.title = "Balancify EN"') !== -1, "the document is forced to English LTR");
assert.ok(app.indexOf("LANG_KEY") === -1 && app.indexOf('lang = "he"') === -1 && app.indexOf('clickBar(".rgtb-lang') === -1 && app.indexOf('data-menu="lang"') === -1, "nothing switches the language");
assert.ok(app.indexOf('querySelectorAll(".rgtb-lang")') !== -1, "the shared language control is removed");
assert.ok(css.indexOf(".rgtb-lang{display:none") !== -1, "the shared language control stays hidden");
assert.ok(app.indexOf('url("../balancify/bg/') !== -1 && html.indexOf("../balancify/bg/") !== -1, "backgrounds are reused from the Hebrew app folder");

var manJson = JSON.parse(man);
assert.strictEqual(manJson.name, "Balancify EN");
assert.strictEqual(manJson.short_name, "Balancify EN");
assert.strictEqual(manJson.start_url, "./");
assert.strictEqual(manJson.scope, "./");
assert.strictEqual(manJson.id, "/balancify-en/");
assert.strictEqual(manJson.lang, "en");
assert.strictEqual(manJson.dir, "ltr");
assert.ok(ver.indexOf('RG_BALANCIFY_EN_CACHE = "rg-balancify-en-v1"') !== -1, "cache name is rg-balancify-en-v1");
assert.ok(sw.indexOf("RG_BALANCIFY_EN_CACHE") !== -1 && sw.indexOf('indexOf("rg-balancify-en-")') !== -1, "the worker only manages its own cache prefix");
assert.ok(sw.indexOf('indexOf("rg-balancify-")') === -1, "the worker does not delete Hebrew Balancify caches");
assert.strictEqual(SS.LAST_PREFIX, "rg-balancify-en-lastsync:");
assert.ok(sync.indexOf('appName !== "balancify-en"') !== -1, "cloud rows are the English app id");
assert.ok(sync.indexOf('dir", "ltr"') !== -1 && !HEB.test(sync), "sync prompts are English");
assert.ok(model.indexOf('var APP = "balancify-en"') !== -1, "model app id is balancify-en");

function strayKeys(src) {
  var re = /rg-balancify-(?!en(?:-|$))/g, m, out = [];
  while ((m = re.exec(src))) out.push(m[0] + src.slice(m.index, m.index + 28));
  return out;
}
["app.js", "model.js", "rg-sync-status.js", "index.html", "sw.js", "version.js", "manifest.json", "style.css"].forEach(function (name) {
  var found = strayKeys(read(name));
  assert.deepStrictEqual(found, [], name + " must not use a Hebrew Balancify storage key");
});

["purple", "pink", "orange", "#888", "#999", "#ccc", "#f4b183", "#c4602e"].forEach(function (bad) {
  assert.ok(css.toLowerCase().indexOf(bad) === -1, "css has no " + bad);
});

console.log("balancify-en tests ok");
