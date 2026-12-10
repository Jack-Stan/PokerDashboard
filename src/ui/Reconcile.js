/*
 * Reconcile.js - R6, the chip side of the close: counted chips against expected chips, the gap in chips and
 * euros, and in cash-out mode the two ways out of a gap: recount on the Table, or accept the gap (an explicit,
 * recorded override that pays out pro rata on the counted chips).
 *
 *   props   rec         reconcileChips(derive()): expectedChips, countedChips, gapChips, gapCents
 *           mode        null | 'finishing' | 'cashout'
 *           blockers    the checkClose blockers that belong here (CHIP_GAP, NO_CHIPS): the core's own messages
 *           accepted    null, or the gap (in chips) the operator accepted
 *           chipValue   "5,000 chips = 20.00 EUR"
 *   emits   accept, unaccept, recount
 *
 * It computes nothing; every number is the core's, formatted by PN.money and PN.format.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.Reconcile = {
    name: 'Reconcile',
    props: {
      rec: { type: Object, required: true },
      mode: { type: String, default: null },
      blockers: { type: Array, default: function () { return []; } },
      accepted: { type: Number, default: null },
      chipValue: { type: String, default: '' },
    },
    emits: ['accept', 'unaccept', 'recount'],
    setup: function (props) {
      var f = PN.format;
      var money = PN.money;
      var gapText = Vue.computed(function () {
        var r = props.rec;
        return r.gapChips === 0 ? 'Chips match' : 'Gap ' + f.signedChips(r.gapChips) + ' chips (' + f.signedEuro(r.gapCents) + ')';
      });
      var acceptedText = Vue.computed(function () {
        var r = props.rec;
        return 'Gap accepted: ' + f.signedChips(r.gapChips) + ' chips (' + f.signedEuro(r.gapCents) + '). Paid pro rata on the counted chips and recorded on the night.';
      });
      var note = Vue.computed(function () {
        if (props.mode === 'finishing') return 'In finishing order the chips are for information. They never block the close.';
        if (props.rec.gapChips === 0 && props.mode === 'cashout') return 'Every chip is accounted for, so each payout is the chips at the chip value.';
        if (props.rec.gapChips === 0) return 'Every chip is accounted for.';
        return '';
      });
      return {
        gapText: gapText,
        acceptedText: acceptedText,
        note: note,
        counted: Vue.computed(function () {
          return money.formatChips(props.rec.countedChips);
        }),
        expected: Vue.computed(function () {
          return money.formatChips(props.rec.expectedChips);
        }),
      };
    },
    template:
      '<section class="card reconcile-card" aria-labelledby="rc-title" data-card="chips">' +
      '<h2 id="rc-title" class="h2">Chips</h2>' +
      '<div class="rc-nums">' +
      '<p><span class="rc-label">Counted</span><b class="rc-num">{{ counted }}</b></p>' +
      '<p><span class="rc-label">Expected</span><b class="rc-num">{{ expected }}</b></p>' +
      '</div>' +
      '<p class="gap-pill rc-pill" :class="rec.gapChips === 0 ? \'gap-ok\' : \'gap-bad\'" role="status">{{ gapText }}</p>' +
      '<p class="rc-chipvalue">{{ chipValue }}</p>' +
      '<p v-if="note" class="rule-note">{{ note }}</p>' +
      '<ul v-if="blockers.length" class="blockers" data-for="chips" aria-live="polite">' +
      '<li v-for="b in blockers" :key="b.code + b.message">{{ b.message }}</li>' +
      '</ul>' +
      '<p v-if="accepted !== null && mode === \'cashout\'" class="rc-accepted" role="status">{{ acceptedText }}</p>' +
      '<div v-if="mode === \'cashout\' && rec.gapChips !== 0 && rec.countedChips > 0" class="rc-actions">' +
      '<button class="btn btn-small" type="button" data-act="recount" @click="$emit(\'recount\')">Recount on the Table</button>' +
      '<button v-if="accepted === null" class="btn btn-small btn-hold" type="button" data-act="accept" @click="$emit(\'accept\')">Accept the Gap</button>' +
      '<button v-else class="btn btn-small" type="button" data-act="unaccept" @click="$emit(\'unaccept\')">Undo Accept</button>' +
      '</div>' +
      '<div v-else-if="mode === \'cashout\' && rec.countedChips === 0" class="rc-actions">' +
      '<button class="btn btn-small" type="button" data-act="recount" @click="$emit(\'recount\')">Count Chips on the Table</button>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
