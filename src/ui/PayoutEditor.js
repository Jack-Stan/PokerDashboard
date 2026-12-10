/*
 * PayoutEditor.js - R6: one row per player with an editable payout, the total against the pot, and the reasons the
 * close is blocked that the payouts themselves can fix ("1.00 EUR short").
 *
 *   props   rows      derive().rows, in place order
 *           texts     { playerId: typed text }, the draft the Close screen keeps (euros, as typed)
 *           bad       { playerId: true } for a box that is not an amount
 *           mode      null | 'finishing' | 'cashout'
 *           info      what proposeFinishing / proposeCashOut said when the mode was picked (structure, remainder, rule text)
 *           verdict   checkClose's answer: payoutTotalCents, potCents, differenceCents
 *           blockers  the checkClose blockers that belong here: the core's own messages
 *   emits   edit { playerId, text }, reset
 *
 * It computes nothing: amounts are typed by the operator or proposed by the core; the total, the pot and the
 * difference come from checkClose; the text is formatted by PN.money.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.PayoutEditor = {
    name: 'PayoutEditor',
    components: { Avatar: PN.ui.Avatar },
    props: {
      rows: { type: Array, required: true },
      texts: { type: Object, required: true },
      bad: { type: Object, required: true },
      mode: { type: String, default: null },
      info: { type: Object, default: null },
      verdict: { type: Object, required: true },
      blockers: { type: Array, default: function () { return []; } },
    },
    emits: ['edit', 'reset'],
    setup: function (props) {
      var money = PN.money;
      // only how many columns the rows are drawn in, so up to eighteen players fit without scrolling
      var size = Vue.computed(function () {
        var n = props.rows.length;
        return n <= 6 ? 'n1' : n <= 12 ? 'n2' : 'n3';
      });
      var totalText = Vue.computed(function () {
        return props.verdict.payoutTotalCents === null ? '?' : money.formatEuro(props.verdict.payoutTotalCents);
      });
      var potText = Vue.computed(function () {
        return money.formatEuro(props.verdict.potCents);
      });
      var subtitle = Vue.computed(function () {
        if (props.mode === 'finishing') {
          var st = props.info && props.info.structure ? props.info.structure.join(' / ') : '';
          return st ? 'Finishing order, places paid ' + st + ' percent' : 'Finishing order';
        }
        if (props.mode === 'cashout') return 'Cash-out by chips, at the chip value';
        return '';
      });
      var remainderText = Vue.computed(function () {
        var i = props.info;
        if (props.mode !== 'finishing' || !i || !i.remainderCents) return '';
        var who = props.rows.find(function (r) {
          return r.playerId === i.remainderTo;
        });
        return 'Shares are rounded down to whole euros. ' + money.formatEuro(i.remainderCents) + ' left over goes to ' + (who ? who.name : 'first place') + ' (1st).';
      });
      function onInput(row, ev) {
        // keep the typed text exactly as typed; the Close screen reads it with PN.money.parseEuro
        return { playerId: row.playerId, text: ev.target.value };
      }
      return {
        size: size,
        totalText: totalText,
        potText: potText,
        subtitle: subtitle,
        remainderText: remainderText,
        onInput: onInput,
        avatarClass: PN.ui.avatarClass,
        ordinal: PN.format.ordinal,
        euro: money.formatEuro,
        chipsText: money.formatChips,
        signedEuro: PN.format.signedEuro,
      };
    },
    template:
      '<section class="card payout-card" :class="\'pe-\' + size" aria-labelledby="pe-title" data-card="payouts">' +
      '<div class="pe-head">' +
      '<h2 id="pe-title" class="h2">Payouts</h2>' +
      '<p class="pe-sub">{{ subtitle || \'Pick how to pay out, then check every amount.\' }}</p>' +
      '<span class="spacer"></span>' +
      '<button v-if="mode" class="btn btn-small" type="button" data-act="reset" @click="$emit(\'reset\')">Reset to Proposal</button>' +
      '</div>' +
      '<p v-if="!mode" class="pe-empty">The payouts appear here once you pick finishing order or cash-out by chips.</p>' +
      '<p v-else-if="!rows.length" class="pe-empty">Nobody played, so there is nothing to pay out. Close the night to get out of it.</p>' +
      '<ul v-else class="pe-rows" aria-label="Payout for each player">' +
      '<li v-for="r in rows" :key="r.playerId" class="pe-row" :data-player="r.playerId">' +
      '<span class="pe-place">{{ ordinal(r.place) }}</span>' +
      '<Avatar class="avatar-sm" :class="avatarClass(r.joinIndex)" :player-id="r.playerId" :initials="r.initials" />' +
      '<span class="pe-who"><span class="pe-name" :title="r.name">{{ r.name }}</span>' +
      '<span class="pe-chips" :class="{ quiet: mode !== \'cashout\' }">{{ chipsText(r.chips) }} chips</span></span>' +
      '<span class="pe-paid">in {{ euro(r.paidInCents) }}</span>' +
      '<label class="sr-only" :for="\'pay-\' + r.playerId">Payout for {{ r.name }}, in euros</label>' +
      '<input :id="\'pay-\' + r.playerId" class="input num compact pe-input" :class="{ bad: bad[r.playerId] }" type="text" inputmode="decimal" ' +
      'autocomplete="off" spellcheck="false" :name="\'payout-\' + r.playerId" :value="texts[r.playerId]" :aria-invalid="bad[r.playerId] ? \'true\' : null" ' +
      '@input="$emit(\'edit\', onInput(r, $event))">' +
      '<span class="pe-eur">EUR</span>' +
      '</li>' +
      '</ul>' +
      '<div v-if="mode" class="pe-foot">' +
      '<p class="pe-total" role="status">Payouts <b>{{ totalText }}</b> &middot; pot <b>{{ potText }}</b>' +
      '<span v-if="verdict.differenceCents" class="pe-diff"> &middot; {{ signedEuro(verdict.differenceCents) }}</span></p>' +
      '<ul v-if="blockers.length" class="blockers" data-for="payouts" aria-live="polite">' +
      '<li v-for="b in blockers" :key="b.code + b.message">{{ b.message }}</li>' +
      '</ul>' +
      '<p v-if="remainderText" class="rule-note">{{ remainderText }}</p>' +
      '<p v-if="mode === \'cashout\' && info && info.ruleText" class="rule-note">{{ info.ruleText }}</p>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
