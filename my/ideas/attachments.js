/* Private file attachments for live Listify (my/ideas/).
   Uses the same Appwrite session as RGAccount (cookies + X-Fallback-Cookies).
   Does not read or write list items. The app stores metadata on the item and syncs it
   with the normal myideas/items row. Every file is limited to the signed-in user.
   Files larger than 5 MB go up in Appwrite chunks; a failed large upload deletes the
   unfinished Storage file so the item is left unchanged. */
(function () {
  "use strict";
  if (window.RGListifyFiles) return;
  var ENDPOINT = "https://fra.cloud.appwrite.io/v1";
  var PROJECT = "6adef4a40004c12a1e9c";
  var BUCKET = "attachments";
  var FB_KEY = "cookieFallback";
  var MAX = 250 * 1024 * 1024; // 250 MB; the live bucket is being raised to this size
  var MAX_N = 50;
  var CHUNK = 5 * 1024 * 1024; // Appwrite requires chunks of at most 5 MB
  /* Hebrew stays the fallback. On the page, the same wording lives in RGMY_STRINGS and follows the language. */
  var HE = {
    needAccount: "כדי לצרף קבצים צריך להתחבר לחשבון.",
    needNet: "אין חיבור. כדי לצרף קבצים צריך חיבור לאינטרנט והתחברות לחשבון.",
    tooBig: "הקובץ גדול מדי. אפשר לצרף עד 250 מגה.",
    tooMany: "אפשר לצרף עד 50 קבצים לפריט.",
    uploading: "מעלה קובץ...",
    upFail: "לא הצלחנו לצרף את הקובץ. נסה שוב.",
    openFail: "לא הצלחנו לפתוח את הקובץ.",
    delFail: "לא הצלחנו למחוק את הקובץ. נסה שוב.",
    download: "הורדה",
    close: "סגירה"
  };
  var EN = {
    needAccount: "Sign in to attach files.",
    needNet: "No connection. Attaching files needs an internet connection and a signed-in account.",
    tooBig: "This file is too large. You can attach up to 250 MB.",
    tooMany: "You can attach up to 50 files to an item.",
    uploading: "Uploading file...",
    upFail: "The file could not be attached. Try again.",
    openFail: "The file could not be opened.",
    delFail: "The file could not be deleted. Try again.",
    download: "Download",
    close: "Close"
  };
  var MSG_KEY = {
    needAccount: "fileNeedAccount", needNet: "fileNeedNet", tooBig: "fileTooBig", tooMany: "fileTooMany",
    uploading: "fileUploading", upFail: "fileUpFail", openFail: "fileOpenFail", delFail: "fileDelFail",
    download: "fileDownload", close: "fileClose"
  };
  function uiLang() {
    try { if (window.RGMy && typeof window.RGMy.lang === "function") return window.RGMy.lang() === "en" ? "en" : "he"; } catch (e) {}
    try { if (document.documentElement && document.documentElement.lang === "en") return "en"; } catch (e2) {}
    try { if (localStorage.getItem("rg-lang") === "en") return "en"; } catch (e3) {}
    return "he";
  }
  function text(code) {
    var key = MSG_KEY[code], s = "";
    try {
      if (key && window.RGMy && typeof window.RGMy.t === "function") s = window.RGMy.t(key) || "";
    } catch (e) {}
    if (s) return s;
    return (uiLang() === "en" ? EN : HE)[code] || HE[code] || "";
  }
  var MSG = {};
  Object.keys(HE).forEach(function (code) {
    Object.defineProperty(MSG, code, { enumerable: true, get: function () { return text(code); } });
  });

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  function fail(code, message) { var e = new Error(message); e.code = code; return e; }
  function uid() {
    var A = window.RGAccount, u = A && A.user && A.user(), id = u && u.id ? String(u.id) : "";
    return /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(id) ? id : "";
  }
  function safeId(id) { return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(id); }
  function cleanName(s) {
    var n = String(s || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]/g, " ").replace(/\s+/g, " ").trim();
    return (n || "קובץ").slice(0, 180);
  }
  /* Rename keeps the Storage id. Empty or control-only names are refused. */
  function renameName(s) {
    var n = String(s || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]/g, " ").replace(/\s+/g, " ").trim();
    return n ? n.slice(0, 180) : "";
  }
  function blockReason() {
    if (!uid()) return MSG.needAccount;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return MSG.needNet;
    return "";
  }
  function blocked() {
    var why = blockReason();
    return why ? fail(why === MSG.needAccount ? "signed_out" : "offline", why) : null;
  }
  function httpErr(status, fallback) {
    if (status === 401 || status === 403) return fail("signed_out", MSG.needAccount);
    if (status === 413) return fail("too_big", MSG.tooBig);
    var e = fail(status === 404 ? "missing" : "http", fallback);
    e.status = status;
    return e;
  }
  function headers(asBlob, extra) {
    var h = { "X-Appwrite-Project": PROJECT }, k;
    if (!asBlob) h.accept = "application/json";
    var fb = lsGet(FB_KEY);
    if (fb) h["X-Fallback-Cookies"] = fb;
    if (extra) for (k in extra) if (Object.prototype.hasOwnProperty.call(extra, k) && extra[k]) h[k] = extra[k];
    return h;
  }
  function rememberFallback(r) {
    var nf = r.headers && r.headers.get && r.headers.get("X-Fallback-Cookies");
    if (nf) lsSet(FB_KEY, nf);
  }
  function send(method, path, body, asBlob, fallback, extra) {
    return fetch(ENDPOINT + path, { method: method, headers: headers(asBlob, extra), credentials: "include", cache: "no-store", body: body }).then(function (r) {
      rememberFallback(r);
      if (asBlob) {
        if (!r.ok) return r.text().then(function () { throw httpErr(r.status, fallback); });
        return r.blob();
      }
      return r.text().then(function (txt) {
        var j = txt ? parse(txt) : null;
        if (!r.ok) throw httpErr(r.status, fallback);
        return j;
      });
    }, function () { throw fail("offline", MSG.needNet); });
  }
  /* Uploads use XMLHttpRequest when the browser has it, so each chunk can report bytes sent.
     Node protocol tests have no XHR, so they keep the fetch path and still get chunk-level progress. */
  function sendUpload(path, body, fallback, extra, onUpload) {
    if (typeof XMLHttpRequest !== "function") return send("POST", path, body, false, fallback, extra);
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open("POST", ENDPOINT + path);
      xhr.withCredentials = true;
      var h = headers(false, extra), k;
      for (k in h) if (Object.prototype.hasOwnProperty.call(h, k) && h[k]) xhr.setRequestHeader(k, h[k]);
      if (typeof onUpload === "function" && xhr.upload) {
        xhr.upload.addEventListener("progress", function (ev) {
          onUpload(ev.loaded || 0, ev.lengthComputable ? ev.total : 0);
        });
      }
      xhr.onload = function () {
        /* Read only exposed headers. getResponseHeader on a hidden CORS header logs a console error. */
        var nf = "", all = "";
        try { all = xhr.getAllResponseHeaders() || ""; } catch (e) {}
        var m = /(?:^|\r?\n)x-fallback-cookies:\s*([^\r\n]+)/i.exec(all);
        if (m && m[1]) nf = m[1].replace(/^\s+|\s+$/g, "");
        if (nf) lsSet(FB_KEY, nf);
        var txt = xhr.responseText || "";
        var j = txt ? parse(txt) : null;
        if (xhr.status < 200 || xhr.status >= 300) { reject(httpErr(xhr.status, fallback)); return; }
        resolve(j);
      };
      xhr.onerror = function () { reject(fail("offline", MSG.needNet)); };
      xhr.onabort = function () { reject(fail("offline", MSG.needNet)); };
      xhr.send(body);
    });
  }
  function reportProgress(onProgress, loaded, total) {
    if (typeof onProgress !== "function") return;
    var n = typeof loaded === "number" && isFinite(loaded) ? loaded : 0;
    var t = typeof total === "number" && isFinite(total) && total > 0 ? total : 0;
    if (n < 0) n = 0;
    if (t && n > t) n = t;
    onProgress({ loaded: n, total: t });
  }
  function chunkSent(start, end, loaded, xhrTotal) {
    var span = end - start;
    if (!(span > 0)) return start;
    if (xhrTotal > 0) return start + Math.min(span, Math.round(Math.min(1, loaded / xhrTotal) * span));
    return start;
  }
  function filePath(id, tail) {
    return "/storage/buckets/" + BUCKET + "/files" + (id ? "/" + encodeURIComponent(id) : "") + (tail || "");
  }
  function normalize(list) {
    if (!Array.isArray(list)) return [];
    var out = [], i, x, size;
    for (i = 0; i < list.length && out.length < MAX_N; i++) {
      x = list[i];
      if (!x || !safeId(x.id)) continue;
      size = typeof x.size === "number" && isFinite(x.size) && x.size >= 0 ? x.size : 0;
      out.push({
        id: x.id,
        name: cleanName(x.name),
        size: size,
        mime: String(x.mime || "application/octet-stream").slice(0, 120),
        at: typeof x.at === "number" && isFinite(x.at) ? x.at : 0
      });
    }
    return out;
  }
  function kindOf(meta) {
    var m = String(meta && meta.mime || "").toLowerCase();
    var n = String(meta && meta.name || "").toLowerCase();
    if (m.indexOf("image/") === 0 || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(n)) return "image";
    if (m === "application/pdf" || /\.pdf$/.test(n)) return "pdf";
    return "";
  }
  function fileForm(part, name) {
    var id = uid(), fd = new FormData();
    fd.append("fileId", "unique()");
    fd.append("file", part, name);
    ["read", "update", "delete"].forEach(function (op) { fd.append("permissions[]", op + '("user:' + id + '")'); });
    return fd;
  }
  function savedMeta(file, res) {
    var fid = res && (res.$id || res.id);
    if (!safeId(fid)) throw fail("bad", MSG.upFail);
    return {
      id: fid,
      name: cleanName((file && file.name) || (res && res.name) || ""),
      size: file.size,
      mime: String((file && file.type) || (res && res.mimeType) || "application/octet-stream").slice(0, 120),
      at: Date.now()
    };
  }
  function dropPartial(fid) {
    if (!safeId(fid)) return Promise.resolve();
    return send("DELETE", filePath(fid, ""), undefined, false, MSG.delFail).then(function () {}, function () {});
  }
  function uploadSmall(file, onProgress) {
    var name = cleanName(file.name);
    reportProgress(onProgress, 0, file.size);
    return sendUpload(filePath(""), fileForm(file, name), MSG.upFail, null, function (loaded, xhrTotal) {
      reportProgress(onProgress, chunkSent(0, file.size, loaded, xhrTotal), file.size);
    }).then(function (res) {
      reportProgress(onProgress, file.size, file.size);
      return savedMeta(file, res);
    });
  }
  function uploadChunked(file, onProgress) {
    var name = cleanName(file.name);
    var total = file.size;
    var start = 0;
    var fid = "";
    var last = null;
    reportProgress(onProgress, 0, total);
    function next() {
      var stop = blocked();
      if (stop) return Promise.reject(stop);
      if (start >= total) return Promise.resolve(last);
      var end = Math.min(start + CHUNK, total);
      var part = file.slice(start, end, file.type || "application/octet-stream");
      var extra = { "Content-Range": "bytes " + start + "-" + (end - 1) + "/" + total };
      if (fid) extra["X-Appwrite-Id"] = fid;
      return sendUpload(filePath(""), fileForm(part, name), MSG.upFail, extra, function (loaded, xhrTotal) {
        reportProgress(onProgress, chunkSent(start, end, loaded, xhrTotal), total);
      }).then(function (res) {
        last = res;
        if (!fid) {
          fid = res && (res.$id || res.id);
          if (!safeId(fid)) throw fail("bad", MSG.upFail);
        }
        start = end;
        reportProgress(onProgress, start, total);
        return next();
      });
    }
    return next().then(function (res) {
      reportProgress(onProgress, total, total);
      return savedMeta(file, { $id: fid, name: name, mimeType: (res && res.mimeType) || file.type });
    }, function (err) {
      return dropPartial(fid).then(function () { throw err; });
    });
  }
  function upload(file, onProgress) {
    var stop = blocked();
    if (stop) return Promise.reject(stop);
    if (!file || typeof file.size !== "number") return Promise.reject(fail("bad", MSG.upFail));
    if (file.size > MAX) return Promise.reject(fail("too_big", MSG.tooBig));
    if (file.size > CHUNK && typeof file.slice === "function") return uploadChunked(file, onProgress);
    return uploadSmall(file, onProgress);
  }
  function remove(fileId) {
    var stop = blocked();
    if (stop) return Promise.reject(stop);
    if (!safeId(fileId)) return Promise.reject(fail("bad", MSG.delFail));
    return send("DELETE", filePath(fileId, ""), undefined, false, MSG.delFail).then(function () { return true; });
  }
  var viewUrl = "";
  function closeView() {
    var w = document.getElementById("fileview");
    if (w && w.parentNode) w.parentNode.removeChild(w);
    if (viewUrl) { try { URL.revokeObjectURL(viewUrl); } catch (e) {} viewUrl = ""; }
  }
  function saveAs(name, blob) {
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url;
    a.download = cleanName(name);
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 60000);
  }
  function show(meta, blob, kind) {
    closeView();
    viewUrl = URL.createObjectURL(blob);
    var w = document.createElement("div");
    w.id = "fileview";
    w.className = "sheetwrap fileview";
    var sheet = document.createElement("div");
    sheet.className = "sheet card fvsheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    var head = document.createElement("div");
    head.className = "ehead";
    var title = document.createElement("h3");
    title.textContent = meta.name;
    var close = document.createElement("button");
    close.type = "button";
    close.className = "btn";
    close.setAttribute("data-fv", "x");
    close.textContent = MSG.close;
    head.appendChild(title);
    head.appendChild(close);
    var body = document.createElement("div");
    body.className = "fvbody";
    if (kind === "image") {
      var img = document.createElement("img");
      img.className = "fvimg";
      img.alt = meta.name;
      img.src = viewUrl;
      body.appendChild(img);
    } else {
      var frame = document.createElement("iframe");
      frame.className = "fvpdf";
      frame.title = meta.name;
      frame.src = viewUrl;
      body.appendChild(frame);
    }
    var row = document.createElement("div");
    row.className = "row";
    var dl = document.createElement("button");
    dl.type = "button";
    dl.className = "btn pri";
    dl.setAttribute("data-fv", "dl");
    dl.textContent = MSG.download;
    row.appendChild(dl);
    sheet.appendChild(head);
    sheet.appendChild(body);
    sheet.appendChild(row);
    w.appendChild(sheet);
    w.addEventListener("click", function (e) {
      if (e.target === w) { closeView(); return; }
      var b = e.target.closest && e.target.closest("[data-fv]");
      if (!b) return;
      if (b.getAttribute("data-fv") === "dl") saveAs(meta.name, blob);
      else closeView();
    });
    w.addEventListener("keydown", function (e) { if (e.key === "Escape") closeView(); });
    document.body.appendChild(w);
    close.focus();
  }
  function open(meta) {
    var stop = blocked();
    if (stop) return Promise.reject(stop);
    var clean = normalize([meta])[0];
    if (!clean) return Promise.reject(fail("bad", MSG.openFail));
    var kind = kindOf(clean);
    var mode = kind ? "view" : "download";
    /* The file stays private: it is fetched with the signed-in session, then saved from a blob URL.
       A ~200 MB zip is not copied a second time before the download starts. */
    return send("GET", filePath(clean.id, "/" + mode), undefined, true, MSG.openFail).then(function (blob) {
      var type = (blob && blob.type) || clean.mime || "application/octet-stream";
      if (blob && !blob.type && blob.size <= CHUNK) blob = new Blob([blob], { type: type });
      if (kind) show(clean, blob, kind);
      else saveAs(clean.name, blob);
      return clean;
    });
  }

  window.RGListifyFiles = {
    MAX: MAX,
    MAX_N: MAX_N,
    MSG: MSG,
    blockReason: blockReason,
    normalize: normalize,
    renameName: renameName,
    kindOf: kindOf,
    upload: upload,
    open: open,
    remove: remove,
    close: closeView
  };
})();
