/*
 * LedgerDrawer.js - R3: the entries ledger. Every entry, bust and chip change in time order (newest on top),
 * each with its time. A valid line has an Undo button; an undone line stays listed, struck through and marked
 * "Undone", and is not counted. The pot at the top is the valid entries only (derive().potCents).
 *
 * Undo maps to the core's own actions: a buy-in or rebuy is VOID_ENTRY, a bust is VOID_BUST (the chips come
 * back), a chip change is VOID_CHIP_ADJUST. The core refuses an undo that would leave a player with negative
 * chips (undoing a rebuy after the bust took its chips, say) and says what to undo first; that text is shown.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var KIND = { buyin: 'Buy-in', rebuy: 'Rebuy', bust: 'Bust', chips: 'Chips' };

  PN.ui.LedgerDrawer = {
    name: 'LedgerDrawer',
    emits: ['close'],
    setup: function (props, ctx) {
      var store = PN.store;
      var f = PN.format;
      var root = Vue.ref(null);
      var message = Vue.ref('');

      var d = Vue.computed(function () {
        return store.derive();
      });
      // newest first, so the last thing done is the first thing to undo
      var lines = Vue.computed(function () {
        return d.value.ledger
          .slice()
          .reverse()
          .map(function (l) {
            var detail;
            if (l.type === 'buyin' || l.type === 'rebuy') detail = PN.money.formatEuro(l.cents) + ', ' + PN.money.formatChips(l.chips) + ' chips';
            else if (l.type === 'bust') detail = 'out, ' + f.signedChips(l.chips) + ' chips';
            else detail = f.signedChips(l.chips) + ' chips';
            return {
              id: l.id,
              type: l.type,
              kind: KIND[l.type] || l.type,
              name: l.name,
              time: f.timeOfDay(l.at),
              detail: detail,
              voided: l.voided,
              undoneAt: l.voided ? f.timeOfDay(l.voidedAt) : '',
            };
          });
      });

      function undo(line) {
        message.value = '';
        var type = line.type === 'bust' ? 'VOID_BUST' : line.type === 'chips' ? 'VOID_CHIP_ADJUST' : 'VOID_ENTRY';
        var field = line.type === 'bust' ? { bustId: line.id } : line.type === 'chips' ? { adjustId: line.id } : { entryId: line.id };
        var res = store.dispatch(type, field);
        if (!res.ok) message.value = res.error.message;
        // the Undo button that was pressed turns into "Undone ...": keep the cursor inside the panel
        Vue.nextTick(function () {
          if (root.value && !root.value.contains(global.document.activeElement)) root.value.focus();
        });
      }

      Vue.onMounted(function () {
        var el = root.value && root.value.querySelector('button');
        if (el) el.focus();
      });

      return {
        root: root,
        d: d,
        lines: lines,
        message: message,
        undo: undo,
        potText: Vue.computed(function () {
          return PN.money.formatEuro(d.value.potCents);
        }),
        expectedText: Vue.computed(function () {
          return PN.money.formatChips(d.value.expectedChips);
        }),
      };
    },
    template:
      '<section ref="root" class="panel" tabindex="-1" role="dialog" aria-label="Entries ledger" @keydown.esc.stop="$emit(\'close\')">' +
      '<header class="panel-head"><h2 class="panel-title">Entries Ledger</h2><span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" @click="$emit(\'close\')">Close</button></header>' +
      '<div class="ledger-sum">' +
      '<p class="ledger-pot">Pot {{ potText }}</p>' +
      '<p class="label">{{ d.entryCount }} valid {{ d.entryCount === 1 ? \'entry\' : \'entries\' }}, {{ expectedText }} chips expected. Undone lines stay listed but are not counted.</p>' +
      '</div>' +
      '<p v-if="message" class="form-error ledger-msg" role="alert">{{ message }}</p>' +
      '<ol class="ledger" aria-label="Ledger lines, newest first">' +
      '<li v-for="l in lines" :key="l.id" class="lline" :class="{ voided: l.voided }" :data-line="l.id">' +
      '<span class="l-time">{{ l.time }}</span>' +
      '<span class="l-kind">{{ l.kind }}</span>' +
      '<span class="l-name">{{ l.name }}</span>' +
      '<span class="l-detail">{{ l.detail }}</span>' +
      '<span v-if="l.voided" class="l-undone">Undone {{ l.undoneAt }}</span>' +
      '<button v-else class="btn btn-small" type="button" :aria-label="\'Undo \' + l.kind.toLowerCase() + \' for \' + l.name + \' at \' + l.time" @click="undo(l)">Undo</button>' +
      '</li>' +
      '</ol>' +
      '<p v-if="!lines.length" class="form-note">Nothing has been recorded yet.</p>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
