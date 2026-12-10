/*
 * Season.js - R9: the leaderboard over every closed night: nights, entries, paid in, won, net and wins per player,
 * best net first (the order is the core's: PN.season.table). A night still open is not counted, and says so.
 * Nothing is computed here; the rows are the core's, formatted by PN.money and PN.format.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.Season = {
    name: 'Season',
    components: { StatusBar: PN.ui.StatusBar, Avatar: PN.ui.Avatar },
    setup: function () {
      var store = PN.store;
      var rows = Vue.computed(function () {
        return store.seasonTable();
      });
      var size = Vue.computed(function () {
        var n = rows.value.length;
        return n <= 8 ? 'l' : n <= 12 ? 'm' : n <= 16 ? 's' : 'xs';
      });
      var openNight = Vue.computed(function () {
        return PN.nav.nightIsOpen();
      });
      function back() {
        PN.nav.back();
      }
      return {
        rows: rows,
        size: size,
        openNight: openNight,
        back: back,
        avatarClass: PN.ui.avatarClass,
        initials: PN.format.initials,
        euro: PN.money.formatEuro,
        signedEuro: PN.format.signedEuro,
        nightCount: Vue.computed(function () {
          return PN.nav.closedNightIds().length;
        }),
      };
    },
    template:
      '<section class="screen season-screen" aria-label="Season leaderboard">' +
      '<header class="topbar">' +
      '<h1 class="title screen-title" tabindex="-1">Season</h1>' +
      '<span class="spacer"></span>' +
      '<p class="tb-stat" role="status"><b>{{ nightCount }}</b> {{ nightCount === 1 ? \'night\' : \'nights\' }} closed</p>' +
      '</header>' +
      '<section class="card season-card" :class="\'ss-\' + size" aria-labelledby="ss-title">' +
      '<h2 id="ss-title" class="sr-only">Leaderboard</h2>' +
      '<p v-if="openNight" class="season-open" role="status">A night is still open. It counts once you close it.</p>' +
      '<div v-if="!rows.length" class="season-empty">' +
      '<p class="big">No Closed Nights Yet</p>' +
      '<p class="label">Close a night and every player appears here with their season totals.</p>' +
      '</div>' +
      '<table v-else class="season-table">' +
      '<caption class="sr-only">Season totals per player, best net first</caption>' +
      '<thead><tr><th scope="col" class="c-rank">#</th><th scope="col" class="c-name">Player</th><th scope="col" class="c-num">Nights</th><th scope="col" class="c-num">Entries</th>' +
      '<th scope="col" class="c-num">Paid in</th><th scope="col" class="c-num">Won</th><th scope="col" class="c-num">Net</th><th scope="col" class="c-num">Wins</th></tr></thead>' +
      '<tbody>' +
      '<tr v-for="(r, i) in rows" :key="r.playerId" :data-player="r.playerId">' +
      '<td class="c-rank">{{ i + 1 }}</td>' +
      '<th scope="row" class="c-name"><Avatar class="avatar-sm" :class="avatarClass(i)" :player-id="r.playerId" :initials="initials(r.name)" /> <span class="st-name" :title="r.name">{{ r.name }}</span></th>' +
      '<td class="c-num">{{ r.nights }}</td>' +
      '<td class="c-num">{{ r.entries }}</td>' +
      '<td class="c-num">{{ euro(r.paidInCents) }}</td>' +
      '<td class="c-num">{{ euro(r.wonCents) }}</td>' +
      '<td class="c-num c-net" :class="r.netCents > 0 ? \'up\' : r.netCents < 0 ? \'down\' : \'\'">{{ signedEuro(r.netCents) }}</td>' +
      '<td class="c-num">{{ r.wins }}</td>' +
      '</tr>' +
      '</tbody>' +
      '</table>' +
      '</section>' +
      '<div class="controls-bar">' +
      '<button class="btn btn-bar" type="button" data-act="back" @click="back">{{ openNight ? \'Back to Table\' : \'Back\' }}</button>' +
      '</div>' +
      '<StatusBar :night="false" />' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
