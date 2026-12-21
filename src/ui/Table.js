/*
 * Table.js - the Table screen (R2, R3, R4, R5, R10), the one a night is played on.
 *
 *   left     the clock card: level, blinds now, time left, next blinds.
 *   right    the player board (one card per player, steady in join order, each with its place), the pot and the
 *            chip gap along the top. A panel (Add Player, Entries Ledger, Chip editor, Edit Blinds) opens over the
 *            board and leaves the clock on view, still counting.
 *   bottom   the controls: the clock buttons on the left, Add Player and Ledger on the right, then the status bar.
 *
 * The screen computes nothing (milestone M2). Every number is read from PN.store.derive() and only formatted
 * (PN.money, PN.format); every change is a core action sent through PN.store.dispatch. Its own state is which
 * panel is open. When the core refuses an action, its message is shown at the top for a few seconds.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.Table = {
    name: 'Table',
    components: {
      ClockPanel: PN.ui.ClockPanel,
      ClockControls: PN.ui.ClockControls,
      BlindsPanel: PN.ui.BlindsPanel,
      PlayerCard: PN.ui.PlayerCard,
      ChipEditor: PN.ui.ChipEditor,
      AddPlayer: PN.ui.AddPlayer,
      PhotoPanel: PN.ui.PhotoPanel,
      LedgerDrawer: PN.ui.LedgerDrawer,
      CashOut: PN.ui.CashOut,
      StatusBar: PN.ui.StatusBar,
      ReopenBanner: PN.ui.ReopenBanner,
    },
    setup: function () {
      var store = PN.store;
      var f = PN.format;

      var d = Vue.computed(function () {
        return store.derive();
      });

      /* ---------------------------------------------- what is on the board */

      // Steady order (the order they joined), so a card never moves under the pointer when chips change.
      // The place on each card is the core's own ranking.
      var rows = Vue.computed(function () {
        return d.value.rows.slice().sort(function (p, q) {
          return p.joinIndex - q.joinIndex;
        });
      });
      // 1 column up to 5 players, 2 up to 10 (the table size), 3 beyond: only how the cards are laid out
      var cols = Vue.computed(function () {
        var n = rows.value.length;
        return n <= 5 ? 1 : n <= 10 ? 2 : 3;
      });
      // each busted player's latest valid bust line, so the card can undo it
      var bustIds = Vue.computed(function () {
        var ids = {};
        d.value.ledger.forEach(function (l) {
          if (l.type === 'bust' && !l.voided) ids[l.playerId] = l.id;
        });
        return ids;
      });

      var gapWarning = Vue.computed(function () {
        return (
          d.value.warnings.find(function (w) {
            return w.code === 'CHIP_GAP';
          }) || null
        );
      });
      var gapPill = Vue.computed(function () {
        var x = d.value;
        return x.gapChips === 0 ? 'Chips match' : 'Gap ' + f.signedChips(x.gapChips) + ' chips (' + f.signedEuro(x.gapCents) + ')';
      });

      /* ---------------------------------------------- which panel is open */

      var panel = Vue.ref(null); // null | { kind: 'add' | 'ledger' | 'chips' | 'blinds' | 'photo', playerId? }
      var opener = null; // the button that opened it, so closing puts the focus back there

      function openPanel(kind, playerId) {
        opener = global.document.activeElement;
        panel.value = { kind: kind, playerId: playerId || null };
      }
      // Where the cursor goes when a panel closes: back on the button that opened it. If that button has gone
      // (the empty-board "Add Player" button disappears once someone joins), the bar button for the same panel.
      function focusTargetFor(opened, was) {
        if (opened && opened.isConnected) return opened;
        var doc = global.document;
        if (was && was.kind === 'chips' && was.playerId) {
          var card = doc.querySelector('.pcard[data-player="' + was.playerId + '"] .pc-chips');
          if (card) return card;
        }
        if (was && was.kind === 'photo' && was.playerId) {
          var pic = doc.querySelector('.pcard[data-player="' + was.playerId + '"] .avatar-btn');
          if (pic) return pic;
        }
        return was ? doc.querySelector('[data-panel="' + was.kind + '"]') : null;
      }
      function closePanel() {
        var was = panel.value;
        var back = opener;
        panel.value = null;
        opener = null;
        Vue.nextTick(function () {
          var target = focusTargetFor(back, was);
          if (target && typeof target.focus === 'function') target.focus();
        });
      }
      function toggle(kind) {
        if (panel.value && panel.value.kind === kind) closePanel();
        else openPanel(kind);
      }
      // Escape closes whatever panel is open, even when the cursor is not inside it (it is not, after an Undo
      // press removed the focused button, say).
      function onEscape(ev) {
        if (ev.key === 'Escape' && panel.value && !ev.defaultPrevented) closePanel();
      }
      Vue.onMounted(function () {
        global.document.addEventListener('keydown', onEscape);
      });
      Vue.onBeforeUnmount(function () {
        global.document.removeEventListener('keydown', onEscape);
      });

      /* ---------------------------------------------- actions (all through the core) */

      function act(type, fields) {
        var res = store.dispatch(type, fields);
        if (!res.ok) store.addNotice('warn', res.error.message, 8000);
        return res;
      }
      function rebuy(playerId) {
        act('REBUY', { playerId: playerId });
      }
      // A card swaps its Bust button for an Undo button (and back), which removes the focused element and drops
      // the cursor on the page. Put it on the button that took its place, so the keyboard carries on from there.
      function focusCard(playerId, which) {
        Vue.nextTick(function () {
          var el = global.document.querySelector('.pcard[data-player="' + playerId + '"] [data-act="' + which + '"]');
          if (el && !el.disabled) el.focus();
        });
      }
      function bust(playerId) {
        if (act('BUST', { playerId: playerId }).ok) focusCard(playerId, 'undo-bust');
      }
      function undoBust(bustId, playerId) {
        if (act('VOID_BUST', { bustId: bustId }).ok) focusCard(playerId, 'bust');
      }
      // the Close screen is a screen of its own; any open panel is closed first so it is not left behind
      function closeNight() {
        panel.value = null;
        PN.nav.go('close');
      }

      return {
        d: d,
        rows: rows,
        cols: cols,
        bustIds: bustIds,
        gapWarning: gapWarning,
        gapPill: gapPill,
        panel: panel,
        openPanel: openPanel,
        closePanel: closePanel,
        toggle: toggle,
        rebuy: rebuy,
        bust: bust,
        undoBust: undoBust,
        closeNight: closeNight,
        potText: Vue.computed(function () {
          return PN.money.formatEuro(d.value.potCents);
        }),
        countedText: Vue.computed(function () {
          return PN.money.formatChips(d.value.countedChips);
        }),
        expectedText: Vue.computed(function () {
          return PN.money.formatChips(d.value.expectedChips);
        }),
        entriesText: Vue.computed(function () {
          var n = d.value.entryCount;
          return n + (n === 1 ? ' entry' : ' entries');
        }),
      };
    },
    template:
      '<section class="screen table-screen" aria-label="Poker table">' +
      '<header class="topbar">' +
      '<div class="tb-title" :class="{ \'has-banner\': d.reopenCount > 0 }"><h1 class="title screen-title" tabindex="-1">Poker Night</h1><ReopenBanner /></div>' +
      '<span class="spacer"></span>' +
      '<p class="tb-stat" role="status"><b>{{ d.inCount }}</b> in &middot; <b>{{ d.outCount }}</b> out</p>' +
      '<p class="chipvalue">{{ d.chipValueText }}</p>' +
      '<p class="pot" role="status"><span class="pot-label">Pot</span> <span class="pot-num">{{ potText }}</span> <span class="pot-sub">{{ entriesText }}</span></p>' +
      '</header>' +
      '<div class="table-main">' +
      '<ClockPanel />' +
      '<div class="board-col">' +
      // while a panel covers the board, the board is inert: Tab never lands on a button hidden underneath
      '<div class="board-head" :inert="panel ? \'\' : null">' +
      '<div class="bh-left"><p class="bh-count">Counted <b>{{ countedText }}</b> &middot; expected <b>{{ expectedText }}</b></p>' +
      '<p class="bh-warn" :class="{ on: !!gapWarning }">{{ gapWarning ? gapWarning.message : \'All chips accounted for\' }}</p></div>' +
      '<p class="gap-pill" :class="d.gapChips === 0 ? \'gap-ok\' : \'gap-bad\'" role="status">{{ gapPill }}</p>' +
      '</div>' +
      '<ul v-if="rows.length" class="board" :class="\'cols-\' + cols" :inert="panel ? \'\' : null" aria-label="Players">' +
      '<PlayerCard v-for="r in rows" :key="r.playerId" :row="r" :bust-id="bustIds[r.playerId] || \'\'" ' +
      '@rebuy="rebuy" @bust="bust" @undo-bust="undoBust" @chips="openPanel(\'chips\', $event)" @photo="openPanel(\'photo\', $event)" />' +
      '</ul>' +
      '<div v-else class="board-empty" :inert="panel ? \'\' : null">' +
      '<p class="big">No players yet</p>' +
      '<p class="label">Everyone is added here, before or during the night. Joining records one buy-in, owed.</p>' +
      '<button class="btn btn-go" type="button" @click="openPanel(\'add\')">Add Player</button>' +
      '</div>' +
      '<Transition name="panel">' +
      '<AddPlayer v-if="panel && panel.kind === \'add\'" @close="closePanel" />' +
      '<LedgerDrawer v-else-if="panel && panel.kind === \'ledger\'" @close="closePanel" />' +
      '<CashOut v-else-if="panel && panel.kind === \'cashout\'" @close="closePanel" />' +
      '<ChipEditor v-else-if="panel && panel.kind === \'chips\'" :key="panel.playerId" :player-id="panel.playerId" @close="closePanel" />' +
      '<PhotoPanel v-else-if="panel && panel.kind === \'photo\'" :key="panel.playerId" :player-id="panel.playerId" @close="closePanel" />' +
      '<BlindsPanel v-else-if="panel && panel.kind === \'blinds\'" @close="closePanel" />' +
      '</Transition>' +
      '</div>' +
      '</div>' +
      '<div class="controls-bar">' +
      '<ClockControls :editing="!!panel && panel.kind === \'blinds\'" @toggle-editor="toggle(\'blinds\')" />' +
      '<span class="spacer"></span>' +
      '<div class="table-controls" role="group" aria-label="Table controls">' +
      '<button class="btn btn-bar btn-add" type="button" :aria-pressed="!!panel && panel.kind === \'add\' ? \'true\' : \'false\'" data-panel="add" @click="toggle(\'add\')">Add Player</button>' +
      '<button class="btn btn-bar" type="button" :aria-pressed="!!panel && panel.kind === \'ledger\' ? \'true\' : \'false\'" data-panel="ledger" @click="toggle(\'ledger\')">Ledger</button>' +
      '<button class="btn btn-bar" type="button" :aria-pressed="!!panel && panel.kind === \'cashout\' ? \'true\' : \'false\'" data-panel="cashout" @click="toggle(\'cashout\')">Cash Out</button>' +
      '<button class="btn btn-bar btn-close" type="button" data-act="close-night" @click="closeNight">Close Night</button>' +
      '</div>' +
      '</div>' +
      '<StatusBar :night="true" />' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
