/*
 * Settle.js - R7: the screen after a night closes. For every player what they paid in, what they won and the net,
 * then the fewest "X pays Y N EUR" lines that settle everyone, in large type for the TV.
 *
 * Nothing is computed here. The rows come from the core's derive() of the closed night, the payouts are the ones
 * saved on the night, the nets are PN.settle.nets and the payment lines PN.settle.lines; text is formatted by
 * PN.money and PN.format. No money moves: the lines are a record of who owes whom.
 *
 * Reopening (S3). "Reopen This Night" asks first (ReopenPanel says in plain words what happens), then the core's
 * REOPEN_NIGHT takes the night back to the table. Whether the button works, and why not, is the core's answer in
 * derive(): canReopen, reopenBlocked ({ code, message }, shown as it is), reopenDiscardsNightId, reopenCount.
 * This screen can also be open while another night is in progress (the Last Night button): it is then read-only,
 * "Start a New Night" becomes "Back to the Table", and the reopen button says why it is off.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.Settle = {
    name: 'Settle',
    components: { StatusBar: PN.ui.StatusBar, Avatar: PN.ui.Avatar, BackupPrompt: PN.ui.BackupPrompt, ReopenPanel: PN.ui.ReopenPanel },
    setup: function () {
      var store = PN.store;
      var money = PN.money;
      var f = PN.format;

      var id = Vue.computed(function () {
        return PN.nav.settleId();
      });
      var d = Vue.computed(function () {
        return store.deriveNight(id.value);
      });
      var close = Vue.computed(function () {
        var n = store.state.root.nights[id.value];
        return n ? n.close : null;
      });
      var nets = Vue.computed(function () {
        return close.value && d.value ? PN.settle.nets(d.value, close.value.payouts) : {};
      });
      var lines = Vue.computed(function () {
        return PN.settle.lines(nets.value);
      });
      var people = Vue.computed(function () {
        var out = {};
        if (d.value) {
          d.value.rows.forEach(function (r) {
            out[r.playerId] = r;
          });
        }
        return out;
      });
      var rows = Vue.computed(function () {
        if (!d.value || !close.value) return [];
        return d.value.rows.map(function (r) {
          var paid = close.value.payouts[r.playerId];
          return { row: r, payout: typeof paid === 'number' ? paid : 0, net: nets.value[r.playerId] };
        });
      });
      var size = Vue.computed(function () {
        var n = rows.value.length;
        return n <= 6 ? 'l' : n <= 9 ? 'm' : n <= 12 ? 's' : 'xs';
      });
      var lineSize = Vue.computed(function () {
        var n = lines.value.length;
        return n <= 5 ? 'l' : n <= 8 ? 'm' : n <= 11 ? 's' : 'xs';
      });
      var modeText = Vue.computed(function () {
        if (!close.value) return '';
        return close.value.mode === 'cashout' ? 'Closed by cash-out on chips.' : 'Closed by finishing order.';
      });
      var overrideText = Vue.computed(function () {
        var o = close.value ? close.value.chipOverride : null;
        if (!o) return '';
        var cents = PN.payouts.chipsToCents(o.gapChips, d.value.rules);
        return 'Chip gap ' + f.signedChips(o.gapChips) + ' chips (' + f.signedEuro(cents) + ') accepted: paid pro rata on the counted chips.';
      });

      /* C8: names wrap here, in full. A long name steps down in size (it still wraps); if the table is then too tall for
         its card, it gets tighter (fit 1), and as a last resort every name takes one line and is cut with an ellipsis,
         the full name staying in the tooltip (fit 2): a player is never pushed off the bottom of the card. Layout only. */
      var resultsCard = Vue.ref(null);
      var fit = Vue.ref(0);
      var wide = Vue.computed(function () {
        return rows.value.some(function (x) {
          return String(x.row.name || '').length > 24;
        });
      });
      function nameClass(name) {
        var n = String(name || '').length;
        return n > 32 ? 'nm-xs' : n > 22 ? 'nm-s' : '';
      }
      // One check chain at a time (a newer refit cancels an older one), and a measurement is only taken once the card
      // really carries the class of the level being tried: two chains started together would otherwise step twice.
      var fitGen = 0;
      function fitStep(gen, waits) {
        if (gen !== fitGen) return;
        var c = resultsCard.value;
        if (!c || !rows.value.length) return;
        if (!c.classList.contains('fit-' + fit.value)) {
          if (waits < 5) {
            Vue.nextTick(function () {
              fitStep(gen, waits + 1);
            });
          }
          return;
        }
        if (c.scrollHeight > c.clientHeight + 1 && fit.value < 2) {
          fit.value += 1;
          Vue.nextTick(function () {
            fitStep(gen, 0);
          });
        }
      }
      function refit() {
        fitGen += 1;
        var gen = fitGen;
        fit.value = 0;
        Vue.nextTick(function () {
          fitStep(gen, 0);
        });
      }
      /* B11: Who Pays Whom shows every line, never behind a scrollbar. The type size comes from a ladder, largest first:
         [layout, name px, amount px]; s = two rows per line (stacked), r = one row, g = two columns of stacked lines.
         The first step that shows every line with every name whole wins. If no step shows whole names, the largest step
         that shows every line is used, and the names that still do not fit are cut with an ellipsis (the full name stays
         in the tooltip): a line is never hidden. Layout only; the lines themselves come from PN.settle.lines. */
      var PAY_LADDER = [
        ['s', 40, 46],
        ['r', 36, 40],
        ['s', 36, 42],
        ['r', 32, 36],
        ['s', 32, 38],
        ['r', 30, 34],
        ['r', 28, 32],
        ['s', 28, 32],
        ['r', 26, 30],
        ['s', 26, 30],
        ['r', 24, 28],
        ['s', 24, 28],
        ['r', 22, 26],
        ['g', 22, 26],
        ['r', 20, 24],
        ['g', 20, 24],
        ['g', 18, 22],
      ];
      var linesCard = Vue.ref(null);
      var pl = Vue.ref(0);
      var payClass = Vue.computed(function () {
        var m = PAY_LADDER[pl.value][0];
        return ['pl-' + pl.value, m === 'r' ? 'pm-row' : m === 'g' ? 'pm-stack pm-grid' : 'pm-stack'];
      });
      var payStyle = Vue.computed(function () {
        return { '--pf': String(PAY_LADDER[pl.value][1]), '--pa': String(PAY_LADDER[pl.value][2]) };
      });
      var plGen = 0;
      function plStep(gen, waits, best) {
        if (gen !== plGen) return;
        var c = linesCard.value;
        var list = c ? c.querySelector('.pay-lines') : null;
        if (!list) return;
        if (!c.classList.contains('pl-' + pl.value)) {
          if (waits < 5) {
            Vue.nextTick(function () {
              plStep(gen, waits + 1, best);
            });
          }
          return;
        }
        var tall = list.scrollHeight > list.clientHeight + 1;
        var cut = Array.prototype.some.call(list.querySelectorAll('.pl-who'), function (e) {
          return e.scrollWidth > e.clientWidth + 1;
        });
        if (!tall && !cut) return; // every line, every name whole: this size it is
        if (!tall && best === null) best = pl.value; // the largest size that shows every line (names cut)
        if (pl.value < PAY_LADDER.length - 1) {
          pl.value += 1;
          Vue.nextTick(function () {
            plStep(gen, 0, best);
          });
          return;
        }
        if (best !== null && best !== pl.value) pl.value = best;
      }
      function plRefit() {
        plGen += 1;
        var gen = plGen;
        pl.value = 0;
        Vue.nextTick(function () {
          plStep(gen, 0, null);
        });
      }
      function refitAll() {
        refit();
        plRefit();
      }
      Vue.onMounted(function () {
        refitAll();
        if (global.document.fonts && global.document.fonts.ready) global.document.fonts.ready.then(refitAll);
      });
      Vue.watch(rows, refitAll);
      Vue.watch(lines, plRefit);

      var nightOpen = Vue.computed(function () {
        return PN.nav.nightIsOpen();
      });
      var reopening = Vue.ref(false);
      var reopenedText = Vue.computed(function () {
        var n = d.value ? d.value.reopenCount : 0;
        return n > 0 ? 'Reopened ' + n + (n === 1 ? ' time' : ' times') + ' and closed again.' : '';
      });

      function newNight() {
        PN.nav.go('setup');
      }
      function backToTable() {
        PN.nav.go(null);
      }
      function openReopen() {
        if (d.value && d.value.canReopen) reopening.value = true;
      }
      function closeReopen() {
        reopening.value = false;
        Vue.nextTick(function () {
          var b = global.document.querySelector('[data-act="reopen"]');
          if (b && !b.disabled) b.focus();
        });
      }
      function season() {
        PN.nav.go('season');
      }

      return {
        d: d,
        close: close,
        rows: rows,
        lines: lines,
        people: people,
        size: size,
        lineSize: lineSize,
        resultsCard: resultsCard,
        linesCard: linesCard,
        payClass: payClass,
        payStyle: payStyle,
        fit: fit,
        wide: wide,
        nameClass: nameClass,
        modeText: modeText,
        overrideText: overrideText,
        newNight: newNight,
        backToTable: backToTable,
        nightOpen: nightOpen,
        reopening: reopening,
        reopenedText: reopenedText,
        openReopen: openReopen,
        closeReopen: closeReopen,
        season: season,
        avatarClass: PN.ui.avatarClass,
        ordinal: f.ordinal,
        euro: money.formatEuro,
        signedEuro: f.signedEuro,
        closedText: Vue.computed(function () {
          return d.value ? f.dayAndTime(d.value.closedAt) : '';
        }),
        potText: Vue.computed(function () {
          return d.value ? money.formatEuro(d.value.potCents) : '';
        }),
        entriesText: Vue.computed(function () {
          var n = d.value ? d.value.entryCount : 0;
          return n + (n === 1 ? ' entry' : ' entries');
        }),
      };
    },
    template:
      '<section v-if="d && close" class="screen settle-screen" aria-label="Settle up">' +
      '<header class="topbar">' +
      '<h1 class="title screen-title" tabindex="-1">Settle Up</h1>' +
      '<span class="spacer"></span>' +
      '<p class="tb-stat">Closed {{ closedText }}</p>' +
      '<p class="pot" role="status"><span class="pot-label">Pot</span> <span class="pot-num">{{ potText }}</span> <span class="pot-sub">{{ entriesText }}</span></p>' +
      '</header>' +
      '<div class="settle-main" :class="[\'sm-\' + lineSize, wide ? \'nw\' : \'\']" :inert="reopening ? \'\' : null">' +
      '<section ref="resultsCard" class="card settle-card" :class="[\'st-\' + size, \'fit-\' + fit]" aria-labelledby="st-title" data-card="results">' +
      '<h2 id="st-title" class="h2">The Night</h2>' +
      '<p v-if="!rows.length" class="pe-empty">Nobody played this night.</p>' +
      '<table v-else class="settle-table">' +
      '<caption class="sr-only">What each player paid in, won and ended up with</caption>' +
      '<thead><tr><th scope="col" class="c-place">Place</th><th scope="col" class="c-name">Player</th><th scope="col" class="c-num">Paid in</th><th scope="col" class="c-num">Payout</th><th scope="col" class="c-num">Net</th></tr></thead>' +
      '<tbody>' +
      '<tr v-for="x in rows" :key="x.row.playerId" :data-player="x.row.playerId">' +
      '<td class="c-place">{{ ordinal(x.row.place) }}</td>' +
      '<th scope="row" class="c-name"><div class="nm"><Avatar class="avatar-sm" :class="avatarClass(x.row.joinIndex)" :player-id="x.row.playerId" :initials="x.row.initials" /><span class="st-name" :class="nameClass(x.row.name)" :title="x.row.name">{{ x.row.name }}</span></div></th>' +
      '<td class="c-num">{{ euro(x.row.paidInCents) }}</td>' +
      '<td class="c-num">{{ euro(x.payout) }}</td>' +
      '<td class="c-num c-net" :class="x.net > 0 ? \'up\' : x.net < 0 ? \'down\' : \'\'">{{ signedEuro(x.net) }}</td>' +
      '</tr>' +
      '</tbody>' +
      '</table>' +
      '</section>' +
      '<section ref="linesCard" class="card settle-card lines-card" :class="payClass" :style="payStyle" aria-labelledby="sl-title" data-card="lines">' +
      '<h2 id="sl-title" class="h2">Who Pays Whom</h2>' +
      '<p v-if="!lines.length" class="pe-empty">Nobody owes anybody anything.</p>' +
      '<ol v-else class="pay-lines">' +
      '<li v-for="(l, i) in lines" :key="i" class="pay-line">' +
      '<Avatar class="avatar-sm" :class="avatarClass(people[l.from].joinIndex)" :player-id="l.from" :initials="people[l.from].initials" /> ' +
      '<span class="pl-text"><span class="pl-top"><span class="pl-who" :title="people[l.from].name">{{ people[l.from].name }}</span> <span class="pl-pays">pays</span></span> <span class="pl-who" :title="people[l.to].name">{{ people[l.to].name }}</span></span> ' +
      '<b class="pl-amt">{{ euro(l.cents) }}</b>' +
      '</li>' +
      '</ol>' +
      '<p class="rule-note">Fewest payments that square everyone. No money moves here.</p>' +
      '</section>' +
      '</div>' +
      '<p class="settle-note" data-note="closing" :inert="reopening ? \'\' : null">{{ modeText }} <span v-if="overrideText" class="settle-override">{{ overrideText }}</span> <span v-if="reopenedText" class="settle-reopened" data-note="reopened">{{ reopenedText }}</span></p>' +
      '<p v-if="d.reopenBlocked" id="reopen-why" class="reopen-why" data-role="reopen-why" :inert="reopening ? \'\' : null">{{ d.reopenBlocked.message }}</p>' +
      '<div class="controls-bar" :inert="reopening ? \'\' : null">' +
      '<button v-if="nightOpen" class="btn btn-bar btn-go" type="button" data-act="back-to-table" @click="backToTable">Back to the Table</button>' +
      '<button v-else class="btn btn-bar btn-go" type="button" data-act="new-night" @click="newNight">Start a New Night</button>' +
      '<button class="btn btn-bar" type="button" data-act="season" @click="season">Season</button>' +
      '<button class="btn btn-bar" type="button" data-act="reopen" :disabled="!d.canReopen" :aria-describedby="d.canReopen ? null : \'reopen-why\'" @click="openReopen">Reopen This Night</button>' +
      '<BackupPrompt />' +
      '</div>' +
      '<Transition name="panel"><ReopenPanel v-if="reopening" :d="d" @close="closeReopen" @done="reopening = false" /></Transition>' +
      '<StatusBar :night="nightOpen" />' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
