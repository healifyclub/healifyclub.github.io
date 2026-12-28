/* Shared Base Pay + Premium helper for the public Healify launch pages. */
window.HEALIFY_BASE_PAY = {
  recipientAddress: "0x663cd7bba702458b1d7829a95a96a39c5b54c6db", // Paste your Base 0x USDC wallet address here
  network: "base",
  currency: "USDC",
  plans: [
    { id: "monthly", label: "Monthly", price: "10.00", period: "/month", badge: "" },
    { id: "yearly", label: "Yearly", price: "100.00", period: "/year", badge: "Save $20" },
    { id: "lifetime", label: "Lifetime", price: "500.00", period: "one-time", badge: "Forever" }
  ]
};

(function () {
  "use strict";

  var APP_COPY = {
    Listify: {
      free: "Lists, notes, voice input, and core themes stay free forever.",
      premium: "Large file attachments, full theme packs, and export backups."
    },
    Balancify: {
      free: "The full core coping and balance library stays free forever.",
      premium: "Progress history, custom routines, extra calming themes, and Supporter access."
    },
    Flyify: {
      free: "The full playable game with zero ads stays free forever.",
      premium: "Extra skies, unlockable styles and trails, plus challenge and zen modes."
    },
    Soundify: {
      free: "Core calming sounds and the player stay free forever.",
      premium: "Full soundscape library, custom mixes, sleep timers, and offline packs."
    },
    Healify: {
      free: "Every unpaid tier stays accessible forever, with 0 ads forever.",
      premium: "Premium unlocks the extra tools in each app. Pay in USDC on Base."
    }
  };

  var WAIT_KEY = "pub-healify-waitlist";
  var METRIC_KEY = "pub-healify-metrics";
  var CLOUD = window.HEALIFY_PUBLIC_CLOUD || {};

  function cfg() { return window.HEALIFY_BASE_PAY || {}; }
  function addr() { return String(cfg().recipientAddress || "").trim(); }
  function addrReady() { return /^0x[0-9a-fA-F]{40}$/.test(addr()); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function jparse(s, d) { try { var v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; } }

  function saveLocal(key, row) {
    var list = jparse(lsGet(key), []);
    if (!Array.isArray(list)) list = [];
    list.push(row);
    lsSet(key, JSON.stringify(list));
  }

  function cloudSave(kind, row) {
    var collection = kind === "metrics" ? CLOUD.metricsCollection : CLOUD.waitlistCollection;
    if (!CLOUD.endpoint || !CLOUD.project || !collection) return Promise.resolve(false);
    var url = String(CLOUD.endpoint).replace(/\/$/, "") + "/databases/" + encodeURIComponent(CLOUD.database || "public") +
      "/collections/" + encodeURIComponent(collection) + "/documents";
    return fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Appwrite-Project": CLOUD.project
      },
      body: JSON.stringify({ documentId: "unique()", data: row })
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  window.HealifyWaitlist = {
    save: function (row) {
      row = row || {};
      row.at = row.at || Date.now();
      saveLocal(WAIT_KEY, row);
      return cloudSave("waitlist", row).then(function () { return true; }).catch(function () { return true; });
    }
  };

  function bumpMetric(kind, app) {
    var data = jparse(lsGet(METRIC_KEY), { visits: {}, installs: {}, standalone: {} });
    if (!data.visits) data.visits = {};
    if (!data.installs) data.installs = {};
    if (!data.standalone) data.standalone = {};
    var bucket = data[kind] || (data[kind] = {});
    bucket[app] = (bucket[app] || 0) + 1;
    lsSet(METRIC_KEY, JSON.stringify(data));
    cloudSave("metrics", { kind: kind, app: app, at: Date.now() });
    return data;
  }

  window.HealifyMetrics = {
    trackVisit: function (app) {
      try { bumpMetric("visits", app || "healify"); } catch (e) {}
    },
    trackInstall: function (app) {
      try { bumpMetric("installs", app || "healify"); } catch (e) {}
    },
    trackStandalone: function (app) {
      try { bumpMetric("standalone", app || "healify"); } catch (e) {}
    },
    read: function () {
      return jparse(lsGet(METRIC_KEY), { visits: {}, installs: {}, standalone: {} });
    }
  };

  function currentApp() {
    var el = document.documentElement;
    return (el && el.getAttribute("data-healify-app")) || "healify";
  }

  function standalone() {
    try {
      return (window.matchMedia && (matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches)) || navigator.standalone === true;
    } catch (e) { return false; }
  }

  try {
    window.HealifyMetrics.trackVisit(currentApp());
    if (standalone()) window.HealifyMetrics.trackStandalone(currentApp());
    addEventListener("appinstalled", function () {
      try { window.HealifyMetrics.trackInstall(currentApp()); } catch (e) {}
    });
  } catch (e) {}

  var sdkPromise = null;
  function loadPaySdk() {
    if (sdkPromise) return sdkPromise;
    sdkPromise = import("https://esm.sh/@base-org/account").then(function (mod) {
      return mod && (mod.pay || (mod.default && mod.default.pay)) ? mod : null;
    }).catch(function () { return null; });
    return sdkPromise;
  }

  function ensureCss() {
    if (document.getElementById("healify-premium-css")) return;
    var s = document.createElement("style");
    s.id = "healify-premium-css";
    s.textContent = [
      ".hp-back{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;padding:12px;background:rgba(10,26,63,.72)}",
      ".hp-sheet{width:100%;max-width:440px;max-height:92vh;overflow:auto;background:#0a1a3f;color:#fff8dc;border:1.5px solid #f5c542;border-radius:20px 20px 16px 16px;padding:16px 14px calc(16px + env(safe-area-inset-bottom));font:15px/1.45 Heebo,system-ui,sans-serif}",
      ".hp-sheet h2{margin:0 28px 8px 0;color:#f5c542;font-size:1.2rem}",
      ".hp-x{position:absolute;top:10px;right:12px;width:36px;height:36px;border-radius:50%;border:1.5px solid #f5c542;background:#0b2a6b;color:#f5c542;font-size:20px}",
      ".hp-rel{position:relative}",
      ".hp-copy{margin:0 0 12px;color:#ffe58a}",
      ".hp-plans{display:grid;gap:8px}",
      ".hp-plan{display:block;width:100%;text-align:start;border:1.5px solid rgba(245,197,66,.55);background:#0b2a6b;color:#fff8dc;border-radius:14px;padding:12px}",
      ".hp-plan[aria-pressed=true]{border-color:#f5c542;box-shadow:0 0 0 2px rgba(245,197,66,.35)}",
      ".hp-plan b{color:#f5c542;font-size:1.15rem}",
      ".hp-badge{display:inline-block;margin-inline-start:6px;padding:1px 8px;border-radius:999px;background:#f5c542;color:#0b2a6b;font-size:12px;font-weight:800}",
      ".hp-pay,.hp-alt{display:block;width:100%;min-height:46px;margin-top:10px;border-radius:12px;font:inherit;font-weight:800}",
      ".hp-pay{border:0;background:#f5c542;color:#0b2a6b}",
      ".hp-pay:disabled{opacity:.85}",
      ".hp-alt{border:1.5px solid #f5c542;background:transparent;color:#f5c542}",
      ".hp-guard{margin:10px 0 0;color:#ffe58a;font-weight:700}",
      ".hp-manual{margin-top:12px;padding-top:10px;border-top:1px solid rgba(245,197,66,.35)}",
      ".hp-manual input{width:100%;min-height:42px;margin:6px 0;border-radius:10px;border:1.5px solid #f5c542;background:#0b2a6b;color:#fff8dc;padding:0 10px;font:inherit}",
      ".hp-note{margin:8px 0 0;color:#ffe58a;font-size:13px}",
      ".hp-ok{margin:8px 0 0;color:#f5c542;font-weight:700}"
    ].join("");
    document.head.appendChild(s);
  }

  var selected = "monthly";
  var openApp = "Healify";

  function planById(id) {
    var plans = cfg().plans || [];
    for (var i = 0; i < plans.length; i++) if (plans[i].id === id) return plans[i];
    return plans[0];
  }

  function closeModal() {
    var back = document.getElementById("healify-premium");
    if (back && back.parentNode) back.parentNode.removeChild(back);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return false; });
    }
    return Promise.resolve(false);
  }

  function renderModal() {
    ensureCss();
    closeModal();
    var copy = APP_COPY[openApp] || APP_COPY.Healify;
    var plans = cfg().plans || [];
    var ready = addrReady();
    var back = document.createElement("div");
    back.id = "healify-premium";
    back.className = "hp-back";
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    back.setAttribute("aria-labelledby", "hp-title");
    var html = '<div class="hp-sheet hp-rel">';
    html += '<button type="button" class="hp-x" id="hp-close" aria-label="Close">×</button>';
    html += '<h2 id="hp-title">Upgrade to Premium (USDC on Base)</h2>';
    html += '<p class="hp-copy"><b>Free forever:</b> ' + copy.free + "</p>";
    html += '<p class="hp-copy"><b>Premium:</b> ' + copy.premium + "</p>";
    html += '<div class="hp-plans">';
    plans.forEach(function (p) {
      html += '<button type="button" class="hp-plan" data-plan="' + p.id + '" aria-pressed="' + (p.id === selected ? "true" : "false") + '">';
      html += "<b>$" + p.price.replace(/\.00$/, "") + "</b> " + p.period;
      if (p.badge) html += '<span class="hp-badge">' + p.badge + "</span>";
      html += "<div>" + p.label + "</div></button>";
    });
    html += "</div>";
    html += '<button type="button" class="hp-pay" id="hp-pay">' + (ready ? "Pay with Base Pay" : "Base wallet address being connected — payments will unlock once the founder's Base address is added") + "</button>";
    if (!ready) html += '<p class="hp-guard">You can still preview the plans and join the waitlist. No transfer is started until the Base address is added.</p>';
    html += '<div class="hp-manual"><b>Direct USDC on Base</b>';
    html += '<p class="hp-note">Send USDC on the Base network, then paste your email and transaction hash.</p>';
    html += '<p class="hp-note" id="hp-addr">' + (ready ? addr() : "Address pending") + "</p>";
    html += '<button type="button" class="hp-alt" id="hp-copy">Copy address</button>';
    html += '<input id="hp-email" type="email" placeholder="Email" autocomplete="email">';
    html += '<input id="hp-tx" type="text" placeholder="Transaction hash" autocomplete="off">';
    html += '<button type="button" class="hp-alt" id="hp-submit">Submit payment notice</button>';
    html += '<input id="hp-wait" type="email" placeholder="Waitlist email" autocomplete="email">';
    html += '<button type="button" class="hp-alt" id="hp-join">Join waitlist / notify list</button>';
    html += '<p class="hp-ok" id="hp-ok" hidden></p></div></div>';
    back.innerHTML = html;
    document.body.appendChild(back);

    back.addEventListener("click", function (e) { if (e.target === back) closeModal(); });
    document.getElementById("hp-close").onclick = closeModal;
    back.querySelectorAll("[data-plan]").forEach(function (btn) {
      btn.onclick = function () {
        selected = btn.getAttribute("data-plan");
        renderModal();
      };
    });
    document.getElementById("hp-pay").onclick = function () {
      var ok = document.getElementById("hp-ok");
      if (!addrReady()) {
        ok.hidden = false;
        ok.textContent = "Payments will unlock once the founder's Base address is added. Join the waitlist below.";
        return;
      }
      var plan = planById(selected);
      loadPaySdk().then(function (mod) {
        var pay = mod && (mod.pay || (mod.default && mod.default.pay));
        if (!pay) {
          ok.hidden = false;
          ok.textContent = "Base Pay is unavailable in this browser. Use Direct USDC on Base below.";
          return;
        }
        return pay({ amount: plan.price, to: addr(), testnet: false }).then(function (payment) {
          ok.hidden = false;
          ok.textContent = "Payment sent. Transaction: " + ((payment && payment.id) || "received");
        });
      }).catch(function () {
        ok.hidden = false;
        ok.textContent = "Payment was not completed. You can try Direct USDC on Base.";
      });
    };
    document.getElementById("hp-copy").onclick = function () {
      var ok = document.getElementById("hp-ok");
      if (!addrReady()) {
        ok.hidden = false;
        ok.textContent = "The Base address is not added yet.";
        return;
      }
      copyText(addr()).then(function () {
        ok.hidden = false;
        ok.textContent = "Address copied.";
      });
    };
    document.getElementById("hp-submit").onclick = function () {
      var email = (document.getElementById("hp-email").value || "").trim();
      var tx = (document.getElementById("hp-tx").value || "").trim();
      var ok = document.getElementById("hp-ok");
      if (!email || email.indexOf("@") < 1 || !tx) {
        ok.hidden = false;
        ok.textContent = "Enter your email and transaction hash.";
        return;
      }
      HealifyWaitlist.save({ type: "direct-usdc", email: email, tx: tx, plan: selected, app: openApp, at: Date.now() }).then(function () {
        ok.hidden = false;
        ok.textContent = "Thanks. We saved your payment notice.";
      });
    };
    document.getElementById("hp-join").onclick = function () {
      var email = (document.getElementById("hp-wait").value || "").trim();
      var ok = document.getElementById("hp-ok");
      if (!email || email.indexOf("@") < 1) {
        ok.hidden = false;
        ok.textContent = "Enter a valid email to join the waitlist.";
        return;
      }
      HealifyWaitlist.save({ type: "waitlist", email: email, app: openApp, plan: selected, at: Date.now() }).then(function () {
        ok.hidden = false;
        ok.textContent = "You are on the waitlist. We will notify you at " + email + ".";
      });
    };
  }

  window.HealifyPremium = {
    open: function (appName) {
      openApp = appName || "Healify";
      selected = selected || "monthly";
      renderModal();
    },
    close: closeModal
  };
})();
