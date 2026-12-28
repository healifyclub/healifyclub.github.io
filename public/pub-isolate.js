/* Public-app storage isolation. Remaps rg-* keys to pub-* so a visitor never
   reads or writes the owner's personal local data on this origin. */
(function () {
  "use strict";
  function mapKey(k) {
    k = String(k == null ? "" : k);
    return k.indexOf("rg-") === 0 ? "pub-" + k.slice(3) : k;
  }
  function wrap(store) {
    if (!store) return;
    var getItem = store.getItem.bind(store);
    var setItem = store.setItem.bind(store);
    var removeItem = store.removeItem.bind(store);
    store.getItem = function (k) { return getItem(mapKey(k)); };
    store.setItem = function (k, v) { return setItem(mapKey(k), v); };
    store.removeItem = function (k) { return removeItem(mapKey(k)); };
  }
  try { wrap(window.localStorage); } catch (e) {}
  try { wrap(window.sessionStorage); } catch (e2) {}
})();
