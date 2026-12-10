/*
 * NavBar.js - the way between screens, the same five places on every screen so the operator learns them once:
 *   Table (or New Night when no night is open) | Season | Settings | Last Night (the settle-up of the latest closed night)
 * The current one is marked (aria-current). Every button is a real button, reachable with Tab, so one person with a
 * keyboard or a mouse can drive the TV. Which screen shows is PN.nav's job; this only asks for one.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.NavBar = {
    name: 'NavBar',
    setup: function () {
      var nav = PN.nav;
      var items = Vue.computed(function () {
        var screen = nav.screen();
        var list = [];
        if (nav.nightIsOpen()) list.push({ view: 'table', label: 'Table', current: screen === 'table' || screen === 'close' });
        else list.push({ view: 'setup', label: 'New Night', current: screen === 'setup' });
        list.push({ view: 'season', label: 'Season', current: screen === 'season' });
        list.push({ view: 'settings', label: 'Settings', current: screen === 'settings' });
        if (nav.lastClosedId()) list.push({ view: 'settle', label: 'Last Night', current: screen === 'settle' });
        return list;
      });
      function go(item) {
        nav.go(item.view, item.view === 'settle' ? nav.lastClosedId() : null);
      }
      return { items: items, go: go };
    },
    template:
      '<nav class="navbar" aria-label="Screens">' +
      '<button v-for="i in items" :key="i.view" class="btn btn-small btn-nav" :class="{ current: i.current }" type="button" ' +
      ':data-nav="i.view" :aria-current="i.current ? \'page\' : null" @click="go(i)">{{ i.label }}</button>' +
      '</nav>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
