/* Public-app chrome: English default is set by each page; this adds Upgrade + metrics. */
(function () {
  "use strict";
  var app = document.documentElement.getAttribute("data-healify-app") || "Healify";
  var label = app.charAt(0).toUpperCase() + app.slice(1);
  if (label === "Listify" || label === "Balancify" || label === "Flyify" || label === "Soundify") {
    /* keep */
  } else {
    label = document.documentElement.getAttribute("data-healify-label") || "Healify";
  }

  function addUpgrade() {
    if (document.getElementById("pub-upgrade")) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "pub-upgrade";
    btn.textContent = "Upgrade";
    btn.setAttribute("aria-label", "Upgrade to Premium");
    btn.style.cssText = "position:fixed;z-index:80;top:max(10px,env(safe-area-inset-top));inset-inline-end:10px;min-height:36px;padding:0 12px;border-radius:999px;border:1.5px solid #f5c542;background:#0b2a6b;color:#f5c542;font:700 13px/1 Heebo,system-ui,sans-serif;box-shadow:0 2px 10px rgba(10,26,63,.35)";
    btn.onclick = function () {
      if (window.HealifyPremium) HealifyPremium.open(label);
    };
    var menu = document.getElementById("appmenu");
    if (menu) {
      var item = document.createElement("button");
      item.type = "button";
      item.id = "pub-upgrade-menu";
      item.setAttribute("role", "menuitem");
      item.textContent = "Upgrade";
      item.style.cssText = "display:flex;align-items:center;width:100%;min-height:40px;padding:0 10px;border:0;border-radius:10px;background:transparent;color:#f5c542;font:700 15px/1 Heebo,system-ui,sans-serif;text-align:start;cursor:pointer";
      item.onclick = function () {
        if (window.HealifyPremium) HealifyPremium.open(label);
      };
      menu.appendChild(item);
    }
    var flyMenu = document.querySelector("#menu .mrows") || document.querySelector("#menu .panel");
    if (flyMenu && !document.getElementById("pub-upgrade-fly")) {
      var flyBtn = document.createElement("button");
      flyBtn.type = "button";
      flyBtn.id = "pub-upgrade-fly";
      flyBtn.className = "tbtn inst";
      flyBtn.textContent = "Upgrade";
      flyBtn.onclick = function () {
        if (window.HealifyPremium) HealifyPremium.open(label);
      };
      flyMenu.appendChild(flyBtn);
    }
    document.body.appendChild(btn);
  }

  function lockEnglish() {
    var d = document.documentElement;
    d.lang = "en";
    d.dir = "ltr";
    try { localStorage.setItem("rg-lang", "en"); } catch (e) {}
    var heBtn = document.getElementById("lang-he");
    if (heBtn) heBtn.hidden = true;
    var langSel = document.getElementById("lang-sel");
    if (langSel) {
      langSel.value = "en";
      var wrap = langSel.closest(".langsel");
      if (wrap) wrap.hidden = true;
    }
    var langBtn = document.getElementById("langBtn");
    if (langBtn) langBtn.hidden = true;
    document.querySelectorAll(".rgtb-lang").forEach(function (el) { el.hidden = true; });
    document.querySelectorAll("[data-rg-account]").forEach(function (el) { el.hidden = true; });
    document.querySelectorAll(".rgtb-menu button[lang='he']").forEach(function (el) { el.hidden = true; el.textContent = ""; });
  }

  function boot() {
    lockEnglish();
    addUpgrade();
    setTimeout(lockEnglish, 0);
    setTimeout(lockEnglish, 250);
    addEventListener("load", lockEnglish);
    try {
      if (window.HealifyMetrics) {
        addEventListener("appinstalled", function () {
          try { HealifyMetrics.trackInstall(app); } catch (e) {}
        });
      }
    } catch (e2) {}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
