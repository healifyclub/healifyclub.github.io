/* Protocol checks for Listify file attachments. No browser and no live Appwrite.
   Run: node my/ideas/attachments.test.js */
"use strict";
var fs = require("fs");
var path = require("path");
var assert = require("assert");

var dir = __dirname;
var src = fs.readFileSync(path.join(dir, "attachments.js"), "utf8");
var app = fs.readFileSync(path.join(dir, "app.js"), "utf8");
var html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
var ver = fs.readFileSync(path.join(dir, "version.js"), "utf8");
var account = fs.readFileSync(path.join(dir, "../../shared/rg-account.js"), "utf8");

assert.strictEqual(account.indexOf("attachments"), -1, "shared rg-account.js is not part of this feature");
assert.ok(ver.indexOf('RG_MYIDEAS_CACHE = "rg-myideas-v80"') !== -1, "cache is v80");
assert.strictEqual(app.indexOf("rg-myideas-v80"), -1, "app.js does not repeat the cache name");
assert.ok(html.indexOf("אפשר לצרף עד 250 מגה.") !== -1 && html.indexOf("You can attach up to 250 MB.") !== -1, "the page strings name the 250 MB limit");
assert.ok(html.indexOf("אפשר לצרף עד 50 קבצים לפריט.") !== -1 && html.indexOf("You can attach up to 50 files to an item.") !== -1, "the page strings name the 50-file limit");
assert.ok(html.indexOf("עד 20 קבצים") === -1 && html.indexOf("up to 20 files") === -1, "the old 20-file limit is gone from the page");
assert.ok(src.indexOf("var MAX_N = 50;") !== -1 && src.indexOf("var MAX_N = 20;") === -1, "the helper allows 50 files per item");
assert.ok(html.indexOf('fileRename: "שינוי שם {x}"') !== -1 && html.indexOf('fileRename: "Rename {x}"') !== -1, "rename labels exist in Hebrew and English");
assert.ok(app.indexOf('data-a="frename"') !== -1 && app.indexOf("function renameAttached") !== -1 && app.indexOf("function filesFolded") !== -1 && app.indexOf("function toggleItemFiles") !== -1 && app.indexOf('class="filetog') !== -1, "the editor can rename a file and the list can hide files with a per-item file icon");
assert.ok(src.indexOf("250 * 1024 * 1024") !== -1 && src.indexOf("5 * 1024 * 1024") !== -1, "the helper uses a 250 MB cap and 5 MB chunks");
assert.strictEqual(src.indexOf("10000000"), -1, "the old 10 MB byte cap is gone");
["נחתך", "לחתוך"].forEach(function (w) {
  assert.strictEqual(src.indexOf(w), -1, "attachments.js avoids " + w);
  assert.strictEqual(app.indexOf(w), -1, "app.js avoids " + w);
});
var css = html.slice(html.indexOf(".ffiles"), html.indexOf(".fvpdf"));
["orange", "purple", "red", "gray", "pink", "lightblue", "#7fb6ff"].forEach(function (w) {
  assert.strictEqual(css.toLowerCase().indexOf(w), -1, "attachment styles avoid " + w);
});
assert.ok(app.indexOf('t("attachFile")') !== -1 && app.indexOf('class="fatt"') !== -1, "each item editor has the attach control");
assert.strictEqual(app.indexOf("צרף קובץ"), -1, "the attach label is not hardcoded in the editor");
assert.ok(html.indexOf('attachFile: "צרף קובץ"') !== -1 && html.indexOf('attachFile: "Attach file"') !== -1, "Hebrew keeps צרף קובץ and English says Attach file");
assert.ok(html.indexOf('fileUploadingPct: "מעלה קובץ: {name} · {p}%"') !== -1 && html.indexOf('fileUploadingPct: "Uploading file: {name} · {p}%"') !== -1, "upload progress strings exist in Hebrew and English");
assert.ok(html.indexOf('fileEtaLeft: "נותרו כ-{t}"') !== -1 && html.indexOf('fileEtaLeft: "about {t} left"') !== -1, "ETA strings exist in Hebrew and English");
assert.ok(app.indexOf("fileUploadText") !== -1 && app.indexOf("paintFileBusy") !== -1 && src.indexOf("XMLHttpRequest") !== -1, "uploads report percentage and ETA from bytes sent");
assert.ok(src.indexOf('fd.append("permissions[]"') !== -1, "upload sends permissions[]");
assert.ok(src.indexOf('"/storage/buckets/" + BUCKET + "/files"') !== -1 && src.indexOf('BUCKET = "attachments"') !== -1, "the bucket id is attachments");

var store = {};
var calls = [];
var session = { user: { id: "user1" }, onLine: true };
var nodes = {};
var clicked = [];
function el(tag) {
  var node = { tagName: tag, children: [], attrs: {}, style: {}, className: "", textContent: "", id: "", parentNode: null };
  node.setAttribute = function (k, v) { node.attrs[k] = v; if (k === "id") node.id = v; };
  node.getAttribute = function (k) { return node.attrs[k]; };
  node.appendChild = function (c) { c.parentNode = node; node.children.push(c); if (c.id) nodes[c.id] = c; return c; };
  node.removeChild = function (c) { node.children = node.children.filter(function (x) { return x !== c; }); if (c.id) delete nodes[c.id]; };
  node.addEventListener = function (type, fn) { node.listeners = node.listeners || {}; node.listeners[type] = fn; };
  node.focus = function () {};
  node.click = function () { node.clicked = true; clicked.push(node); };
  node.closest = function () { return null; };
  return node;
}
var documentStub = {
  getElementById: function (id) { return nodes[id] || null; },
  createElement: function (tag) { return el(tag); },
  body: el("body")
};
documentStub.body.appendChild = function (c) { c.parentNode = documentStub.body; documentStub.body.children.push(c); if (c.id) nodes[c.id] = c; return c; };
var windowStub = { RGAccount: { user: function () { return session.user; } }, RGListifyFiles: null };
if (typeof URL.createObjectURL !== "function") URL.createObjectURL = function () { return "blob:local-test"; };
if (typeof URL.revokeObjectURL !== "function") URL.revokeObjectURL = function () {};
var realCreate = URL.createObjectURL;
URL.createObjectURL = function (blob) {
  try { return realCreate.call(URL, blob); }
  catch (e) { return "blob:local-test"; }
};

function response(status, json, blob) {
  return {
    ok: status >= 200 && status < 300,
    status: status,
    headers: { get: function () { return null; } },
    text: function () { return Promise.resolve(json == null ? "" : JSON.stringify(json)); },
    blob: function () { return Promise.resolve(blob || new Blob(["data"], { type: "application/octet-stream" })); }
  };
}
var chunkState = { failAt: 0, posts: 0, id: "chunkfile1" };
function fetchStub(url, opts) {
  calls.push({ url: String(url), opts: opts });
  var u = String(url);
  if (opts.method === "POST" && u.indexOf("/storage/buckets/attachments/files") !== -1) {
    chunkState.posts++;
    if (chunkState.failAt && chunkState.posts === chunkState.failAt) {
      return Promise.resolve(response(500, { message: "cut" }));
    }
    var range = opts.headers["Content-Range"] || "";
    var xid = opts.headers["X-Appwrite-Id"] || "";
    if (range) {
      return Promise.resolve(response(201, { $id: xid || chunkState.id, mimeType: "application/zip", chunksUploaded: chunkState.posts }));
    }
    return Promise.resolve(response(201, { $id: "file" + calls.length, mimeType: "image/png", sizeOriginal: 4 }));
  }
  if (opts.method === "GET") return Promise.resolve(response(200, null, new Blob(["bytes"], { type: "image/png" })));
  if (opts.method === "DELETE") return Promise.resolve(response(204, null));
  return Promise.resolve(response(500, { message: "no" }));
}
var ls = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { store[k] = String(v); },
  removeItem: function (k) { delete store[k]; }
};
var nav = { get onLine() { return session.onLine; } };
var load = new Function("window", "document", "localStorage", "navigator", "fetch", fs.readFileSync(path.join(dir, "attachments.js"), "utf8") + "\nreturn window.RGListifyFiles;");
var api = load(windowStub, documentStub, ls, nav, fetchStub);

function fields(fd) {
  var out = {};
  fd.forEach(function (v, k) { (out[k] = out[k] || []).push(v); });
  return out;
}
function last() { return calls[calls.length - 1]; }

(async function () {
  store.cookieFallback = "fb-test-token";
  var smallProg = [];
  var meta = await api.upload(new File([new Uint8Array([1, 2, 3, 4])], "photo.png", { type: "image/png" }), function (p) { smallProg.push(p); });
  assert.ok(smallProg.length >= 2, "a small upload reports progress");
  assert.strictEqual(smallProg[0].loaded, 0);
  assert.strictEqual(smallProg[smallProg.length - 1].loaded, 4);
  assert.strictEqual(smallProg[smallProg.length - 1].total, 4);
  var up = last();
  assert.strictEqual(up.url, "https://fra.cloud.appwrite.io/v1/storage/buckets/attachments/files");
  assert.strictEqual(up.opts.method, "POST");
  assert.strictEqual(up.opts.credentials, "include");
  assert.strictEqual(up.opts.headers["X-Appwrite-Project"], "6adef4a40004c12a1e9c");
  assert.strictEqual(up.opts.headers["X-Fallback-Cookies"], "fb-test-token");
  assert.strictEqual(up.opts.headers["content-type"], undefined);
  assert.strictEqual(up.opts.headers["Content-Type"], undefined);
  assert.strictEqual(up.opts.headers["Content-Range"], undefined);
  var got = fields(up.opts.body);
  assert.deepStrictEqual(got.fileId, ["unique()"]);
  assert.deepStrictEqual(got["permissions[]"], ['read("user:user1")', 'update("user:user1")', 'delete("user:user1")']);
  assert.strictEqual(got.file.length, 1);
  assert.strictEqual(meta.name, "photo.png");
  assert.strictEqual(meta.mime, "image/png");
  assert.strictEqual(meta.size, 4);
  assert.ok(/^file\d+$/.test(meta.id));

  var n = calls.length;
  session.user = null;
  var signed = await api.upload(new File([new Uint8Array([1])], "a.png", { type: "image/png" })).then(function () { return ""; }, function (e) { return e.message; });
  assert.strictEqual(signed, api.MSG.needAccount);
  assert.strictEqual(calls.length, n, "signed out does not call storage");
  assert.strictEqual(api.blockReason(), api.MSG.needAccount);

  session.user = { id: "user1" };
  session.onLine = false;
  var off = await api.upload(new File([new Uint8Array([1])], "a.png", { type: "image/png" })).then(function () { return ""; }, function (e) { return e.message; });
  assert.strictEqual(off, api.MSG.needNet);
  assert.strictEqual(calls.length, n, "offline does not call storage");
  session.onLine = true;

  assert.strictEqual(api.MAX, 250 * 1024 * 1024);
  assert.strictEqual(api.MAX_N, 50);
  assert.ok(api.MSG.tooMany.indexOf("50") !== -1, api.MSG.tooMany);
  var many = [];
  for (var i = 0; i < 52; i++) many.push({ id: "f" + i, name: "n" + i + ".txt", size: 1, mime: "text/plain", at: i });
  assert.strictEqual(api.normalize(many).length, 50, "normalize keeps 50 files and drops the rest");
  assert.strictEqual(api.renameName("  דוח\u0007 סופי.pdf  "), "דוח סופי.pdf");
  assert.strictEqual(api.renameName("   "), "");
  assert.strictEqual(api.renameName("\u0000\u0001"), "");
  assert.strictEqual(api.renameName("a/b\\c.txt"), "a b c.txt");
  assert.ok(api.MSG.tooBig.indexOf("250") !== -1, api.MSG.tooBig);
  var big = await api.upload({ name: "big.zip", size: api.MAX + 1, type: "application/zip" }).then(function () { return ""; }, function (e) { return e.message; });
  assert.strictEqual(big, api.MSG.tooBig);
  assert.strictEqual(calls.length, n, "an oversized file is refused before upload");

  var chunkSize = 5 * 1024 * 1024;
  var zipSize = 12 * 1024 * 1024 + 100;
  var zip = new File([new Uint8Array(zipSize)], "backup.zip", { type: "application/zip" });
  chunkState.posts = 0;
  chunkState.failAt = 0;
  var zipProg = [];
  var zipMeta = await api.upload(zip, function (p) { zipProg.push(p); });
  assert.ok(zipProg.length >= 4, "a chunked upload reports progress as chunks go up");
  assert.strictEqual(zipProg[0].loaded, 0);
  assert.strictEqual(zipProg[zipProg.length - 1].loaded, zipSize);
  assert.ok(zipProg.some(function (p) { return p.loaded > 0 && p.loaded < zipSize; }), "chunked progress rises before the file is finished");
  zipProg.forEach(function (p, n) {
    assert.strictEqual(p.total, zipSize);
    if (n) assert.ok(p.loaded >= zipProg[n - 1].loaded, "chunked progress does not go backwards");
  });
  var chunkCalls = calls.slice(n);
  assert.strictEqual(zipMeta.id, "chunkfile1");
  assert.strictEqual(zipMeta.name, "backup.zip");
  assert.strictEqual(zipMeta.size, zipSize);
  assert.strictEqual(chunkCalls.length, 3, "a file over 5 MB is sent in 5 MB chunks");
  assert.strictEqual(chunkCalls[0].opts.headers["Content-Range"], "bytes 0-" + (chunkSize - 1) + "/" + zipSize);
  assert.strictEqual(chunkCalls[0].opts.headers["X-Appwrite-Id"], undefined);
  assert.strictEqual(chunkCalls[1].opts.headers["Content-Range"], "bytes " + chunkSize + "-" + (chunkSize * 2 - 1) + "/" + zipSize);
  assert.strictEqual(chunkCalls[1].opts.headers["X-Appwrite-Id"], "chunkfile1");
  assert.strictEqual(chunkCalls[2].opts.headers["Content-Range"], "bytes " + (chunkSize * 2) + "-" + (zipSize - 1) + "/" + zipSize);
  assert.strictEqual(chunkCalls[2].opts.headers["X-Appwrite-Id"], "chunkfile1");
  chunkCalls.forEach(function (c) {
    assert.strictEqual(c.opts.credentials, "include");
    assert.strictEqual(c.opts.headers["X-Appwrite-Project"], "6adef4a40004c12a1e9c");
    assert.strictEqual(c.opts.headers["X-Fallback-Cookies"], "fb-test-token");
    var gotChunk = fields(c.opts.body);
    assert.deepStrictEqual(gotChunk["permissions[]"], ['read("user:user1")', 'update("user:user1")', 'delete("user:user1")']);
    assert.ok(gotChunk.file[0].size <= chunkSize);
  });
  assert.strictEqual(fields(chunkCalls[0].opts.body).file[0].size, chunkSize);
  assert.strictEqual(fields(chunkCalls[2].opts.body).file[0].size, zipSize - chunkSize * 2);

  n = calls.length;
  chunkState.posts = 0;
  chunkState.failAt = 2;
  var cut = await api.upload(zip).then(function () { return ""; }, function (e) { return e.message; });
  assert.strictEqual(cut, api.MSG.upFail);
  var afterCut = calls.slice(n);
  assert.ok(afterCut.some(function (c) { return c.opts.method === "DELETE" && c.url.indexOf("/files/chunkfile1") !== -1; }), "a failed chunk deletes the unfinished file");
  chunkState.failAt = 0;
  chunkState.posts = 0;

  var clean = api.normalize([{ id: "ok_1", name: "../a/b.png", size: 3, mime: "image/png", at: 5 }, { id: "bad id", name: "x" }, null]);
  assert.strictEqual(clean.length, 1);
  assert.strictEqual(clean[0].name, ".. a b.png");
  assert.strictEqual(api.kindOf({ mime: "image/png", name: "a.png" }), "image");
  assert.strictEqual(api.kindOf({ mime: "application/pdf", name: "a.pdf" }), "pdf");
  assert.strictEqual(api.kindOf({ mime: "text/plain", name: "a.txt" }), "");

  nodes = {};
  documentStub.body.children = [];
  var opened = await api.open({ id: "pic1", name: "תמונה.png", size: 4, mime: "image/png", at: 1 });
  var view = last();
  assert.strictEqual(view.opts.method, "GET");
  assert.strictEqual(view.opts.credentials, "include");
  assert.ok(view.url.indexOf("/storage/buckets/attachments/files/pic1/view") !== -1, view.url);
  assert.strictEqual(view.opts.headers["X-Appwrite-Project"], "6adef4a40004c12a1e9c");
  assert.strictEqual(view.opts.headers["X-Fallback-Cookies"], "fb-test-token");
  function dump(node, acc) {
    acc = acc || [];
    if (!node || acc.indexOf(node) !== -1) return acc;
    acc.push(node);
    ["src", "href", "textContent", "className"].forEach(function (k) { if (node[k]) acc.push(String(node[k])); });
    (node.children || []).forEach(function (c) { dump(c, acc); });
    return acc;
  }
  assert.strictEqual(dump(documentStub.body).join("\n").indexOf("fra.cloud.appwrite.io"), -1, "the viewer has no raw Appwrite link");
  assert.strictEqual(opened.id, "pic1");
  function find(node, tag, acc) {
    acc = acc || [];
    if (node && node.tagName === tag) acc.push(node);
    (node && node.children || []).forEach(function (c) { find(c, tag, acc); });
    return acc;
  }
  var imgs = find(documentStub.body, "img");
  assert.strictEqual(imgs.length, 1);
  assert.ok(String(imgs[0].src).indexOf("blob:") === 0, imgs[0].src);
  assert.strictEqual(String(imgs[0].src).indexOf("appwrite.io"), -1);

  var saved = await api.open({ id: "doc1", name: "notes.txt", size: 2, mime: "text/plain", at: 2 });
  var down = last();
  assert.ok(down.url.indexOf("/files/doc1/download") !== -1, down.url);
  assert.strictEqual(saved.name, "notes.txt");
  var savedZip = await api.open({ id: "zip1", name: "backup.zip", size: 12 * 1024 * 1024, mime: "application/zip", at: 3 });
  var zipDown = last();
  assert.ok(zipDown.url.indexOf("/files/zip1/download") !== -1, zipDown.url);
  assert.strictEqual(zipDown.opts.credentials, "include");
  assert.strictEqual(zipDown.opts.headers["X-Fallback-Cookies"], "fb-test-token");
  assert.strictEqual(savedZip.name, "backup.zip");
  var anchors = clicked.filter(function (n) { return n.tagName === "a"; });
  assert.ok(anchors.length >= 1);
  assert.ok(String(anchors[anchors.length - 1].href).indexOf("blob:") === 0, anchors[anchors.length - 1].href);
  assert.strictEqual(String(anchors[anchors.length - 1].href).indexOf("appwrite.io"), -1);

  await api.remove("pic1");
  var del = last();
  assert.strictEqual(del.opts.method, "DELETE");
  assert.strictEqual(del.opts.credentials, "include");
  assert.ok(del.url.indexOf("/storage/buckets/attachments/files/pic1") !== -1, del.url);
  assert.strictEqual(del.opts.headers["X-Fallback-Cookies"], "fb-test-token");

  console.log("ok attachments protocol");
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
