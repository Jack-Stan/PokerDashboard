/*
 * App.js - the root component: which screen is showing, the notices, and the two states where this tab must not
 * touch the night (checking for another tab, or another tab running it).
 *
 * The screen comes from PN.nav.screen():
 *   no open night      Setup (R1), or Settle-up, Season or Settings when asked for
 *   an open night      Table (R2 to R5, R10), or Close (R6), Season or Settings when asked for
 * When the screen changes, the cursor moves to the new screen's title so a keyboard or screen-reader user starts
 * at the top of what just appeared.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.App = {
    name: 'App',
    components: {
      Setup: PN.ui.Setup,
      TableScreen: PN.ui.Table,
      CloseScreen: PN.ui.Close,
      SettleScreen: PN.ui.Settle,
      SeasonScreen: PN.ui.Season,
      SettingsScreen: PN.ui.Settings,
    },
    setup: function () {
      var s = PN.store.state;
      var screen = Vue.computed(function () {
        return s.root === null ? 'setup' : PN.nav.screen();
      });
      var settleKey = Vue.computed(function () {
        return PN.nav.settleId() || '';
      });
      var stageStyle = Vue.computed(function () {
        return { '--tvm': String(s.prefs.tvMarginPct) };
      });
      Vue.watch(screen, function () {
        Vue.nextTick(function () {
          var title = global.document.querySelector('main .screen-title');
          if (title) title.focus({ preventScroll: true });
        });
      });
      return { s: s, screen: screen, settleKey: settleKey, stageStyle: stageStyle, dismiss: PN.store.dismissNotice, takeOver: PN.store.takeOver };
    },
    template:
      '<div class="stage" translate="no" :style="stageStyle">' +
      '<div class="canvas">' +
      '<div v-if="s.tab === \'checking\'" class="fullstate" role="status">' +
      '<div class="card"><p class="big">Starting Up…</p><p>Checking whether Poker Night is already open in another tab.</p></div>' +
      '</div>' +
      '<div v-else-if="s.tab === \'foreign\'" class="fullstate" role="alert">' +
      '<div class="card">' +
      '<p class="big">Poker Night Is Open in Another Tab</p>' +
      '<p>Only one tab may run the night, or the two would overwrite each other and the night could be lost. Close this tab, or press the button to run the night here instead. The other tab will stop.</p>' +
      '<button class="btn btn-go" type="button" @click="takeOver">Use This Tab Instead</button>' +
      '</div>' +
      '</div>' +
      '<main v-else :data-screen="screen">' +
      '<TableScreen v-if="screen === \'table\'" />' +
      '<CloseScreen v-else-if="screen === \'close\'" />' +
      '<SettleScreen v-else-if="screen === \'settle\'" :key="settleKey" />' +
      '<SeasonScreen v-else-if="screen === \'season\'" />' +
      '<SettingsScreen v-else-if="screen === \'settings\'" />' +
      '<Setup v-else />' +
      '</main>' +
      '<div v-if="s.notices.length" class="notices">' +
      '<div v-for="n in s.notices" :key="n.id" class="notice" :class="n.level" role="status">' +
      '<span class="grow">{{ n.text }}</span>' +
      '<button class="btn btn-small" type="button" @click="dismiss(n.id)">Dismiss</button>' +
      '</div>' +
      '</div>' +
      '<div v-if="s.saveProblem" class="save-problem" role="alert">NOT SAVED: {{ s.saveProblem }}</div>' +
      '</div>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
