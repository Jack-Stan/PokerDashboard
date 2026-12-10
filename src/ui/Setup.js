/*
 * Setup.js - R1: start a night. Buy-in (default 20 EUR), starting chips (default 5,000), level length (default
 * 15 minutes) and the blind table, all editable, with the chip value shown as the numbers change.
 *
 * The screen computes nothing. It reads what was typed (PN.money.parseEuro, PN.format), asks the core whether
 * that makes a valid night by running START_NIGHT on a throwaway copy of the saved state, and shows the chip
 * value the core derives from it. The real START_NIGHT goes through PN.store.dispatch.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.Setup = {
    name: 'Setup',
    components: { BlindEditor: PN.ui.BlindEditor, StatusBar: PN.ui.StatusBar },
    setup: function () {
      var store = PN.store;
      var f = PN.format;
      var defaults = store.state.root.settings.defaults;

      var buyIn = Vue.ref(f.euroInput(defaults.buyInCents));
      var chips = Vue.ref(f.chipsInput(defaults.startingChips));
      var minutes = Vue.ref(String(defaults.levelMinutes));
      var rows = Vue.ref(
        defaults.blinds.map(function (b) {
          return { sb: f.chipsInput(b.sb), bb: f.chipsInput(b.bb) };
        })
      );
      var startError = Vue.ref('');
      // The message from a failed Start belongs to what was typed then. Editing any field makes it stale, so it
      // goes, and the live message for the current numbers (preview) shows instead.
      Vue.watch([buyIn, chips, minutes, rows], function () {
        startError.value = '';
      }, { deep: true });

      var typed = Vue.computed(function () {
        var problems = [];
        var buyInCents = PN.money.parseEuro(buyIn.value);
        if (buyInCents === null) problems.push('Buy-in: type an amount like 20 or 20.50.');
        var startingChips = f.parseWholeNumber(chips.value);
        if (startingChips === null) problems.push('Starting chips: type a whole number like 5000.');
        var levelMs = f.minutesToMs(minutes.value);
        if (levelMs === null) problems.push('Level length: type whole minutes like 15.');
        var table = PN.ui.parseBlindRows(rows.value);
        problems = problems.concat(table.problems);
        return {
          problems: problems,
          badRows: table.badRows,
          tableProblems: table.problems,
          badBuyIn: buyInCents === null,
          badChips: startingChips === null,
          badMinutes: levelMs === null,
          rules: problems.length ? null : { buyInCents: buyInCents, startingChips: startingChips, levelMs: levelMs, blinds: table.levels },
        };
      });

      // Ask the core, on a throwaway copy, whether this is a valid night, and what chip value it gives.
      var preview = Vue.computed(function () {
        var t = typed.value;
        if (!t.rules) return { ok: false, chipValue: '', message: t.problems[0] };
        var trial = PN.night.applyAction(store.state.root, { type: 'START_NIGHT', id: 'preview', at: 0, rules: t.rules });
        if (!trial.ok) return { ok: false, chipValue: '', message: trial.error.message };
        return { ok: true, chipValue: PN.night.derive(trial.root, 'preview', 0).chipValueText, message: '' };
      });

      function resetBlinds() {
        rows.value = PN.blinds.defaultBlinds().map(function (b) {
          return { sb: f.chipsInput(b.sb), bb: f.chipsInput(b.bb) };
        });
      }

      function start() {
        startError.value = '';
        PN.clockdriver.unlockAudio(); // this click is what lets the level beep play later
        if (!preview.value.ok) {
          startError.value = preview.value.message;
          Vue.nextTick(function () {
            // Put the cursor on the first field that needs fixing.
            var bad = global.document.querySelector('.setup-form .input.bad') || global.document.querySelector('.setup-table .input.bad');
            if (bad) bad.focus();
          });
          return;
        }
        var res = store.dispatch('START_NIGHT', { rules: typed.value.rules });
        if (!res.ok) startError.value = res.error.message;
        else PN.nav.go('table');
      }

      return { buyIn: buyIn, chips: chips, minutes: minutes, rows: rows, typed: typed, preview: preview, startError: startError, resetBlinds: resetBlinds, start: start };
    },
    template:
      '<form class="screen" @submit.prevent="start" novalidate>' +
      '<header class="topbar"><h1 class="title screen-title" tabindex="-1">New Night</h1><span class="spacer"></span><p class="sub">Nobody pays now: the app only records who owes whom.</p></header>' +
      '<div class="setup">' +
      '<div class="card setup-form">' +
      '<div class="row">' +
      '<div class="field"><label class="label" for="buyin">Buy-in (EUR)</label>' +
      '<input id="buyin" name="buyin" class="input num" :class="{ bad: typed.badBuyIn }" v-model="buyIn" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" :aria-invalid="typed.badBuyIn ? \'true\' : null"></div>' +
      '<div class="field"><label class="label" for="chips">Starting chips per entry</label>' +
      '<input id="chips" name="chips" class="input num" :class="{ bad: typed.badChips }" v-model="chips" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" :aria-invalid="typed.badChips ? \'true\' : null"></div>' +
      '</div>' +
      '<div class="row">' +
      '<div class="field"><label class="label" for="minutes">Level length (minutes)</label>' +
      '<input id="minutes" name="minutes" class="input num" :class="{ bad: typed.badMinutes }" v-model="minutes" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" :aria-invalid="typed.badMinutes ? \'true\' : null"></div>' +
      '<div></div>' +
      '</div>' +
      '<div><p class="label">Chip value</p><p class="chipvalue-big" aria-live="polite">{{ preview.ok ? preview.chipValue : "Check the numbers" }}</p></div>' +
      '<p class="form-note">Chips are the money: a player cashes out their chips at this value. Rebuys add the same chips.</p>' +
      '<div class="spacer"></div>' +
      '<p v-if="!preview.ok || startError" class="form-error" role="alert">{{ startError || preview.message }}</p>' +
      '<button class="btn btn-go" type="submit">Start Night</button>' +
      '</div>' +
      '<div class="card setup-table">' +
      '<p class="label">Blind levels (small / big, in chips)</p>' +
      '<BlindEditor v-model="rows" :bad-rows="typed.badRows" :problems="typed.tableProblems">' +
      '<button class="btn btn-small" type="button" @click="resetBlinds">Reset to Default Levels</button>' +
      '</BlindEditor>' +
      '</div>' +
      '</div>' +
      '<StatusBar :night="false" />' +
      '</form>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
