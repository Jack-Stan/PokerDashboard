/*
 * main.js - starts the page. Loaded last.
 * If a script failed to load (a missing file, a wrong order), say so on the screen instead of showing nothing.
 */
(function (global) {
  'use strict';
  var needed = ['Vue', 'PN'];
  var parts = ['money', 'blinds', 'schema', 'payouts', 'night', 'settle', 'season', 'lock', 'theme', 'format', 'storage', 'photos', 'camera', 'backup', 'store', 'nav', 'tabguard', 'clockdriver', 'ui'];
  var missing = needed.filter(function (n) { return !global[n]; });
  if (!missing.length) {
    missing = parts.filter(function (p) { return !global.PN[p]; }).map(function (p) { return 'PN.' + p; });
  }
  var host = global.document.getElementById('app');
  if (missing.length) {
    host.textContent = 'Poker Night could not start. These files did not load: ' + missing.join(', ') + '. Check that the whole folder was copied.';
    host.className = 'load-error';
    return;
  }
  global.Vue.createApp(global.PN.ui.App).mount(host);
  global.PN.store.boot();
})(typeof globalThis !== 'undefined' ? globalThis : this);
