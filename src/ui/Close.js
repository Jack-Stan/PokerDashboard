/*
 * Close.js - R6: close the night. The operator picks how to pay out (finishing order or cash-out by chips),
 * checks and edits every payout, deals with any chip gap, and closes. The screen after closing is settle-up.
 *
 *   mode choice   two buttons. Finishing order uses PN.payouts.proposeFinishing, cash-out PN.payouts.proposeCashOut;
 *                 the proposal fills one editable amount per player. A night with nobody in it can only close on
 *                 finishing order (the way out of a night started by mistake).
 *   Reconcile     the chip gap in chips and euros (reconcileChips), recount or the explicit "Accept the Gap".
 *   PayoutEditor  the amounts, the total against the pot, the rounding rule.
 *   close bar     Close Night is enabled only when PN.payouts.checkClose says canClose. Each blocker (the core's
 *                 own message, never reworded) is shown next to the control that fixes it. Closing asks once more,
 *                 then dispatches CLOSE_NIGHT and moves to the settle-up screen.
 *
 * The screen computes nothing. Amounts are proposed by the core or typed (read with PN.money.parseEuro); the
 * total, the difference, the gap and the verdict are the core's.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  // which control a blocker belongs beside (a routing table for messages, not a rule)
  var WHERE = {
    UNKNOWN_MODE: 'mode',
    BAD_PAYOUTS: 'payouts',
    UNKNOWN_PAYOUT_PLAYER: 'payouts',
    BAD_PAYOUT_VALUE: 'payouts',
    PAYOUTS_SHORT: 'payouts',
    PAYOUTS_OVER: 'payouts',
    CHIP_GAP: 'chips',
    NO_CHIPS: 'chips',
  };

  PN.ui.Close = {
    name: 'Close',
    components: { PayoutEditor: PN.ui.PayoutEditor, Reconcile: PN.ui.Reconcile, StatusBar: PN.ui.StatusBar, ReopenBanner: PN.ui.ReopenBanner, BackupBeforeClose: PN.ui.BackupBeforeClose },
    setup: function () {
      var store = PN.store;
      var pay = PN.payouts;
      var money = PN.money;
      var f = PN.format;

      var d = Vue.computed(function () {
        return store.derive();
      });

      var mode = Vue.ref(null); // null until the operator picks (or the night has nobody in it)
      var texts = Vue.ref({}); // the draft: playerId -> typed euros
      var drafts = { finishing: null, cashout: null }; // each mode keeps its own edits while flipping between them
      var info = Vue.ref(null); // what the core proposed when the mode was picked
      var accepted = Vue.ref(null); // null, or the gap (chips) the operator accepted
      var confirming = Vue.ref(false);

      function textsFrom(map) {
        var out = {};
        d.value.rows.forEach(function (r) {
          out[r.playerId] = f.euroInput(Object.prototype.hasOwnProperty.call(map, r.playerId) ? map[r.playerId] : 0);
        });
        return out;
      }

      function propose(m) {
        return m === 'finishing' ? pay.proposeFinishing(d.value) : pay.proposeCashOut(d.value);
      }

      function choose(m) {
        if (mode.value === m || !d.value) return;
        if (mode.value) drafts[mode.value] = texts.value;
        mode.value = m;
        confirming.value = false;
        info.value = propose(m);
        texts.value = drafts[m] || textsFrom(info.value.payouts || {});
      }

      function reset() {
        if (!mode.value) return;
        info.value = propose(mode.value);
        texts.value = textsFrom(info.value.payouts || {});
        drafts[mode.value] = null;
        confirming.value = false;
      }

      function edit(change) {
        var next = Object.assign({}, texts.value);
        next[change.playerId] = change.text;
        texts.value = next;
        confirming.value = false;
      }

      // a night nobody joined can only close on finishing order
      if (d.value && d.value.playerCount === 0) choose('finishing');

      /* ---------------------------------------------- what the core says about the draft */

      var payoutMap = Vue.computed(function () {
        var out = {};
        if (!mode.value) return out;
        d.value.rows.forEach(function (r) {
          var cents = money.parseEuro(String(texts.value[r.playerId] === undefined ? '' : texts.value[r.playerId]));
          out[r.playerId] = cents === null ? NaN : cents; // NaN: the core answers "must be whole cents"
        });
        return out;
      });
      var bad = Vue.computed(function () {
        var out = {};
        Object.keys(payoutMap.value).forEach(function (id) {
          if (Number.isNaN(payoutMap.value[id])) out[id] = true;
        });
        return out;
      });
      var override = Vue.computed(function () {
        return mode.value === 'cashout' && accepted.value !== null ? { gapChips: accepted.value } : null;
      });
      var verdict = Vue.computed(function () {
        return pay.checkClose(d.value, mode.value, payoutMap.value, override.value);
      });
      var rec = Vue.computed(function () {
        return pay.reconcileChips(d.value);
      });
      var where = Vue.computed(function () {
        var out = { mode: [], payouts: [], chips: [], other: [] };
        verdict.value.blockers.forEach(function (b) {
          // with no mode picked yet, only "pick a mode" is worth saying
          if (!mode.value && b.code !== 'UNKNOWN_MODE') return;
          out[WHERE[b.code] || 'other'].push(b);
        });
        return out;
      });

      /* ---------------------------------------------- actions */

      function accept() {
        accepted.value = rec.value.gapChips;
        confirming.value = false;
      }
      function unaccept() {
        accepted.value = null;
        confirming.value = false;
      }
      function toTable() {
        PN.nav.go('table');
      }
      function askClose() {
        if (!verdict.value.canClose) return;
        confirming.value = true;
        Vue.nextTick(function () {
          var keep = global.document.querySelector('[data-act="keep"]');
          if (keep) keep.focus();
        });
      }
      function keepEditing() {
        confirming.value = false;
        Vue.nextTick(function () {
          var close = global.document.querySelector('[data-act="close"]');
          if (close) close.focus();
        });
      }
      function closeNight() {
        if (!verdict.value.canClose) return;
        var nightId = d.value.nightId;
        var res = store.dispatch('CLOSE_NIGHT', { mode: mode.value, payouts: payoutMap.value, override: override.value });
        if (!res.ok) {
          confirming.value = false;
          store.addNotice('error', res.error.message, 12000);
          return;
        }
        PN.nav.go('settle', nightId);
      }

      return {
        d: d,
        mode: mode,
        texts: texts,
        info: info,
        accepted: accepted,
        confirming: confirming,
        bad: bad,
        verdict: verdict,
        rec: rec,
        where: where,
        choose: choose,
        reset: reset,
        edit: edit,
        accept: accept,
        unaccept: unaccept,
        toTable: toTable,
        askClose: askClose,
        keepEditing: keepEditing,
        closeNight: closeNight,
        potText: Vue.computed(function () {
          return money.formatEuro(d.value.potCents);
        }),
        entriesText: Vue.computed(function () {
          var n = d.value.entryCount;
          return n + (n === 1 ? ' entry' : ' entries');
        }),
        finishingDesc: Vue.computed(function () {
          var p = pay.proposeFinishing(d.value);
          return p.ok && p.structure.length ? 'Places pay ' + p.structure.join(' / ') + ' percent of the pot' : 'The winner takes the pot';
        }),
        cashoutDesc: Vue.computed(function () {
          return 'Every player takes their chips at ' + d.value.chipValueText;
        }),
        hint: Vue.computed(function () {
          if (verdict.value.canClose) return 'Everything adds up. Ready to close.';
          return 'Fix the red messages to close.';
        }),
      };
    },
    template:
      '<section v-if="d" class="screen close-screen" aria-label="Close the night">' +
      '<header class="topbar">' +
      '<div class="tb-title" :class="{ \'has-banner\': d.reopenCount > 0 }"><h1 class="title screen-title" tabindex="-1">Close the Night</h1><ReopenBanner /></div>' +
      '<span class="spacer"></span>' +
      '<p class="tb-stat" role="status"><b>{{ d.playerCount }}</b> {{ d.playerCount === 1 ? \'player\' : \'players\' }}</p>' +
      '<p class="chipvalue">{{ d.chipValueText }}</p>' +
      '<p class="pot" role="status"><span class="pot-label">Pot</span> <span class="pot-num">{{ potText }}</span> <span class="pot-sub">{{ entriesText }}</span></p>' +
      '</header>' +
      '<div class="close-modes" data-card="mode">' +
      '<div class="mode-row" role="group" aria-label="How to pay out">' +
      '<button class="mode" :class="{ on: mode === \'finishing\' }" type="button" data-mode="finishing" :aria-pressed="mode === \'finishing\' ? \'true\' : \'false\'" @click="choose(\'finishing\')">' +
      '<span class="mode-name">Finishing Order</span><span class="mode-desc">{{ finishingDesc }}</span></button>' +
      '<button class="mode" :class="{ on: mode === \'cashout\' }" type="button" data-mode="cashout" :aria-pressed="mode === \'cashout\' ? \'true\' : \'false\'" :disabled="d.playerCount === 0" @click="choose(\'cashout\')">' +
      '<span class="mode-name">Cash-Out by Chips</span><span class="mode-desc">{{ d.playerCount === 0 ? \'Needs players with chips\' : cashoutDesc }}</span></button>' +
      '</div>' +
      '<ul v-if="where.mode.length" class="blockers" data-for="mode" aria-live="polite"><li v-for="b in where.mode" :key="b.code">{{ b.message }}</li></ul>' +
      '</div>' +
      '<div class="close-main">' +
      '<Reconcile :rec="rec" :mode="mode" :blockers="where.chips" :accepted="accepted" :chip-value="d.chipValueText" @accept="accept" @unaccept="unaccept" @recount="toTable" />' +
      '<PayoutEditor :rows="d.rows" :texts="texts" :bad="bad" :mode="mode" :info="info" :verdict="verdict" :blockers="where.payouts" @edit="edit" @reset="reset" />' +
      '</div>' +
      '<div class="controls-bar close-bar">' +
      '<button class="btn btn-bar" type="button" data-act="back" @click="toTable">Back to Table</button>' +
      '<BackupBeforeClose v-if="!confirming" />' +
      '<span class="spacer"></span>' +
      '<ul v-if="where.other.length" class="blockers close-other" data-for="other"><li v-for="b in where.other" :key="b.code">{{ b.message }}</li></ul>' +
      '<template v-if="!confirming">' +
      '<p class="close-hint" :class="{ ready: verdict.canClose }" role="status">{{ hint }}</p>' +
      '<button class="btn btn-bar btn-go" type="button" data-act="close" :disabled="!verdict.canClose" @click="askClose">Close Night</button>' +
      '</template>' +
      '<template v-else>' +
      '<p class="close-hint confirm" role="alert">Close the night? It can be reopened from Settle Up.</p>' +
      '<button class="btn btn-bar" type="button" data-act="keep" @click="keepEditing">Keep Editing</button>' +
      '<button class="btn btn-bar btn-go" type="button" data-act="confirm" @click="closeNight">Yes, Close Night</button>' +
      '</template>' +
      '</div>' +
      '<StatusBar :night="true" />' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
