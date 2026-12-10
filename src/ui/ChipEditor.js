/*
 * ChipEditor.js - R10: edit one player's chips fast.
 *
 *   Tap a step (-1,000 -500 -100 +100 +500 +1,000): ADJUST_CHIPS, the panel stays open so steps can be repeated.
 *   Type a number and press Enter or "Set Chips": SET_CHIPS (the core turns it into a chip line of typed minus
 *   current), then the panel closes.
 *   "Undo Last Change" voids this player's latest valid chip line (VOID_CHIP_ADJUST).
 *
 * The panel computes nothing. The chip count, the chip value text and the gap come from derive(); the typed text
 * is read by PN.format.parseWholeNumber (which refuses "-5", "abc", "4.5"); the core decides whether an edit is
 * allowed (a step that would go below 0, the same count again, a busted player) and its message is shown here.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var STEPS = [-1000, -500, -100, 100, 500, 1000]; // the presets from the brief; the core checks the result

  PN.ui.ChipEditor = {
    name: 'ChipEditor',
    props: { playerId: { type: String, required: true } },
    emits: ['close'],
    setup: function (props, ctx) {
      var store = PN.store;
      var f = PN.format;

      var d = Vue.computed(function () {
        return store.derive();
      });
      var row = Vue.computed(function () {
        return d.value.rows.find(function (r) {
          return r.playerId === props.playerId;
        });
      });
      var typed = Vue.ref('');
      var message = Vue.ref('');
      var root = Vue.ref(null);

      var lastChipLine = Vue.computed(function () {
        var mine = d.value.ledger.filter(function (l) {
          return l.type === 'chips' && l.playerId === props.playerId && !l.voided;
        });
        return mine.length ? mine[mine.length - 1] : null;
      });
      var lastChangeText = Vue.computed(function () {
        var l = lastChipLine.value;
        return l ? 'Last change: ' + f.signedChips(l.chips) + ' chips at ' + f.timeOfDay(l.at) : 'No chip changes to undo.';
      });

      var steps = STEPS.map(function (n) {
        return { delta: n, label: f.signedChips(n) };
      });

      function step(delta) {
        message.value = '';
        var res = store.dispatch('ADJUST_CHIPS', { playerId: props.playerId, delta: delta });
        if (!res.ok) message.value = res.error.message;
      }

      function setTyped() {
        message.value = '';
        var n = f.parseWholeNumber(typed.value);
        if (n === null) {
          message.value = 'Type the chips as a whole number like 4200 (no minus sign, no decimals).';
          return;
        }
        var res = store.dispatch('SET_CHIPS', { playerId: props.playerId, chips: n });
        if (!res.ok) message.value = res.error.message;
        else ctx.emit('close');
      }

      function undoLast() {
        message.value = '';
        var l = lastChipLine.value;
        if (!l) return;
        var res = store.dispatch('VOID_CHIP_ADJUST', { adjustId: l.id });
        if (!res.ok) message.value = res.error.message;
      }

      Vue.onMounted(function () {
        var el = root.value && root.value.querySelector('.chip-typed');
        if (el) el.focus();
      });

      // The player went out (their bust was made elsewhere) or vanished: nothing left to edit here.
      Vue.watch(
        function () {
          return !row.value || row.value.status !== 'in';
        },
        function (gone) {
          if (gone) ctx.emit('close');
        }
      );

      return {
        d: d,
        row: row,
        typed: typed,
        message: message,
        root: root,
        steps: steps,
        step: step,
        setTyped: setTyped,
        undoLast: undoLast,
        lastChipLine: lastChipLine,
        lastChangeText: lastChangeText,
        chipsText: Vue.computed(function () {
          return row.value ? PN.money.formatChips(row.value.chips) : '';
        }),
        colour: Vue.computed(function () {
          return row.value ? PN.ui.avatarClass(row.value.joinIndex) : 'av-0';
        }),
        gapText: Vue.computed(function () {
          var x = d.value;
          return x.gapChips === 0 ? 'Chips match' : 'Gap ' + f.signedChips(x.gapChips) + ' chips (' + f.signedEuro(x.gapCents) + ')';
        }),
      };
    },
    template:
      '<section v-if="row" ref="root" class="panel" role="dialog" :aria-label="\'Chips for \' + row.name" @keydown.esc.stop="$emit(\'close\')">' +
      '<header class="panel-head">' +
      '<span class="avatar avatar-sm" :class="colour" aria-hidden="true"><span class="avatar-initials">{{ row.initials }}</span></span>' +
      '<h2 class="panel-title">{{ row.name }}</h2>' +
      '<span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" @click="$emit(\'close\')">Done</button>' +
      '</header>' +
      '<div class="chip-editor">' +
      '<div class="chip-now"><p class="label">Chips now</p><p class="chip-now-num" role="status">{{ chipsText }}</p>' +
      '<p class="label">{{ d.chipValueText }}</p></div>' +
      '<div class="steps" role="group" aria-label="Chip steps">' +
      '<button v-for="st in steps" :key="st.delta" class="btn step" :class="st.delta < 0 ? \'step-minus\' : \'step-plus\'" type="button" @click="step(st.delta)">{{ st.label }}</button>' +
      '</div>' +
      '<form class="chip-type" @submit.prevent="setTyped" novalidate>' +
      '<label class="label" for="chip-typed">Type the count</label>' +
      '<div class="chip-type-row">' +
      '<input id="chip-typed" name="chips" class="input num chip-typed" :class="{ bad: !!message }" v-model="typed" type="text" inputmode="numeric" placeholder="e.g. 4200…" autocomplete="off" spellcheck="false" :aria-invalid="message ? \'true\' : null" aria-describedby="chip-msg">' +
      '<button class="btn btn-go" type="submit">Set Chips</button>' +
      '</div>' +
      '</form>' +
      '<p id="chip-msg" class="chip-msg" :class="{ err: !!message }" :role="message ? \'alert\' : null">{{ message || gapText }}</p>' +
      '<div class="chip-undo"><button class="btn btn-small" type="button" :disabled="!lastChipLine" @click="undoLast">Undo Last Change</button><p class="label">{{ lastChangeText }}</p></div>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
