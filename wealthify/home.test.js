/* Home screen and menu for Wealthify. Run: node wealthify/home.test.js */
var fs = require("fs");
var path = require("path");
var root = path.join(__dirname, "..");
var live = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
var sbx = fs.readFileSync(path.join(root, "wealthify-sandbox/index.html"), "utf8");
var liveSw = fs.readFileSync(path.join(__dirname, "sw.js"), "utf8");
var sbxSw = fs.readFileSync(path.join(root, "wealthify-sandbox/sw.js"), "utf8");
var backupSw = fs.readFileSync(path.join(root, "backups/wealthify-2027-01-01/live/sw.js"), "utf8");
var fail = 0;
function assert(cond, msg) {
  if (!cond) { fail++; console.error("FAIL " + msg); }
  else console.log("ok " + msg);
}
assert(live.indexOf("<title>Wealthify</title>") !== -1 && live.indexOf("Sandbox") === -1, "live tab title is Wealthify");
assert(live.indexOf('id="menu-lang"') === -1 && live.indexOf('id="lang-he"') === -1, "live has no language option");
assert(live.indexOf("© All rights reserved to Wealthify Apps Ltd. 2026") !== -1, "live footer is English");
assert(live.indexOf('opt.id !== "diagnosis"') !== -1 && live.indexOf('ansKey: "rg-wealth-answers-v2"') !== -1, "live hides the questionnaire tile and keeps its answers key");
assert(live.indexOf("function mergeGone") !== -1 && live.indexOf("markGone") !== -1, "live records list-item tombstones");
assert(live.indexOf('ansKey: "rg-wealth-answers-v2"') !== -1 && live.indexOf("rg-wealth-sbx-answers") === -1, "live answers stay on rg-wealth-answers-v2");
assert(live.indexOf('data-theme-key="rg-wealthify-theme"') !== -1, "live theme key is unchanged");
assert(live.indexOf('cloudApp: "wealthify"') !== -1 && live.indexOf("sbxwealthify") === -1, "live sync stays on the live Appwrite app id");
assert(live.indexOf('listsKey: "rg-wealth-lists"') !== -1 && live.indexOf('listPrefix: "rg-wealth-list-"') !== -1, "live lists stay on the live keys");
assert(live.indexOf('wealth: "rg-wealth-list-wealth-v1"') !== -1 && live.indexOf('freedom: "rg-wealth-list-freedom-v1"') !== -1, "live list keys are unchanged");
assert(liveSw.indexOf('var CACHE = "rg-wealth-v29"') !== -1 && live.indexOf("sw.js?v=29") !== -1 && live.indexOf('cache: "rg-wealth-v29"') !== -1, "live cache is rg-wealth-v29");
assert(liveSw.indexOf('k.indexOf("rg-wealth-sbx-") !== 0') !== -1, "live cache cleanup does not delete the sandbox cache");
assert(backupSw.indexOf('var CACHE = "rg-wealth-v28"') !== -1, "the backup keeps the previous live cache");
assert(sbx.indexOf('ansKey: "rg-wealth-sbx-answers-v1"') !== -1 && sbx.indexOf("rg-wealth-answers-v2") === -1, "sandbox answers stay on their own key");
assert(sbx.indexOf("<title>Wealthify Sandbox</title>") !== -1, "sandbox tab title still says Sandbox");
assert(sbxSw.indexOf('var CACHE = "rg-wealth-sbx-v9"') !== -1, "sandbox cache stays on its own version");
assert(live.indexOf('id="app-home"') !== -1 && live.indexOf('id="menu-btn"') !== -1 && live.indexOf('src="icon-192.png?v=26"') !== -1, "the home button uses the app icon");
assert(live.indexOf(".hero-home,.menubtn{width:56px;height:56px;min-width:56px;min-height:56px;box-sizing:border-box}") !== -1, "the home icon and the hamburger are the same 56px box");
var liveManifest = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8"));
assert(liveManifest.id === "./" && liveManifest.name === "Wealthify" && liveManifest.short_name === "Wealthify" && liveManifest.start_url === "./", "live manifest name is Wealthify");
if (fail) { console.error(fail + " failed"); process.exit(1); }
console.log("all checks passed");
