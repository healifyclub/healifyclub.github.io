/* Sandbox-only checks. Run: node wealthify-sandbox/home.test.js */
var fs = require("fs");
var path = require("path");
var sbx = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
var sbxSw = fs.readFileSync(path.join(__dirname, "sw.js"), "utf8");
var fail = 0;
function assert(cond, msg) {
  if (!cond) { fail++; console.error("FAIL " + msg); }
  else console.log("ok " + msg);
}
assert(sbx.indexOf("<title>Wealthify Sandbox</title>") !== -1, "sandbox tab title says Wealthify Sandbox");
assert(sbx.indexOf('id="menu-lang"') === -1 && sbx.indexOf('id="lang-he"') === -1, "sandbox has no language option");
assert(sbx.indexOf("© All rights reserved to Wealthify Apps Ltd. 2026") !== -1, "sandbox footer is English");
assert(sbx.indexOf('opt.id !== "diagnosis"') !== -1, "sandbox hides the questionnaire home tile");
assert(sbx.indexOf('ansKey: "rg-wealth-sbx-answers-v1"') !== -1, "sandbox keeps the questionnaire answers key");
assert(sbx.indexOf("function mergeGone") !== -1 && sbx.indexOf("markGone") !== -1, "sandbox records list-item tombstones");
assert(sbxSw.indexOf('var CACHE = "rg-wealth-sbx-v9"') !== -1 && sbx.indexOf("sw.js?v=9") !== -1 && sbx.indexOf('cache: "rg-wealth-sbx-v9"') !== -1, "sandbox cache is rg-wealth-sbx-v9");
assert(sbx.indexOf('cloudApp: "sbxwealthify"') !== -1 && sbx.indexOf("rg-wealth-answers-v2") === -1, "sandbox stays on its own cloud app and keys");
if (fail) { console.error(fail + " failed"); process.exit(1); }
console.log("all checks passed");
