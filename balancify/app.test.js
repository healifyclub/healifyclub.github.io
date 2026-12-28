/* Old /balancify/ URL now redirects to private Healify. Run: node balancify/app.test.js */
var fs = require("fs");
var path = require("path");
var assert = require("assert");
var dir = __dirname;
var html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
assert.ok(html.indexOf('url=../healify/') !== -1, "balancify/index.html redirects to healify/");
assert.ok(html.indexOf('location.replace("../healify/"+location.search+location.hash)') !== -1, "redirect keeps query and hash");
var bakData = fs.readFileSync(path.join(dir, "..", "backups", "url-move-2026-12-28", "balancify", "data.js"));
var liveData = fs.readFileSync(path.join(dir, "data.js"));
var movedData = fs.readFileSync(path.join(dir, "..", "healify", "data.js"));
assert.ok(Buffer.compare(bakData, liveData) === 0, "balancify/data.js is byte-for-byte unchanged");
assert.ok(Buffer.compare(bakData, movedData) === 0, "healify/data.js matches the backed-up balancify/data.js");
console.log("balancify redirect tests ok");
