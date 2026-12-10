/*
 * BlindTable.js - the blind levels, shown two ways. Shared by Setup and ClockPanel.
 *
 *   PN.ui.BlindLadder  read-only list of the levels with the current one marked (shown beside the clock).
 *                      Shows at most 12 rows, scrolled so the current level stays in view.
 *   PN.ui.BlindEditor  the editable table: one row per level, small and big blind typed as text.
 *   PN.ui.parseBlindRows(rows)  typed rows -> { levels:[{sb,bb}], problems:[text], badRows:{ "i.sb": true } }
 *
 * The screens compute nothing about the game. The ladder only formats numbers it is given (PN.money) and
 * picks which twelve rows fit. The editor only reads what was typed, and PN.night.applyAction decides whether it is valid.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var VISIBLE_ROWS = 12;

  function blindText(level) {
    return PN.money.formatChips(level.sb) + ' / ' + PN.money.formatChips(level.bb);
  }

  PN.ui.blindText = blindText;

  function parseBlindRows(rows) {
    var levels = [];
    var problems = [];
    var badRows = {};
    rows.forEach(function (row, i) {
      var sb = PN.format.parseWholeNumber(row.sb);
      var bb = PN.format.parseWholeNumber(row.bb);
      if (sb === null || sb < 1) {
        badRows[i + '.sb'] = true;
        problems.push('Level ' + (i + 1) + ': the small blind must be a whole number above 0.');
      }
      if (bb === null || bb < 1) {
        badRows[i + '.bb'] = true;
        problems.push('Level ' + (i + 1) + ': the big blind must be a whole number above 0.');
      }
      levels.push({ sb: sb, bb: bb });
    });
    if (rows.length === 0) problems.push('The blind table needs at least one level.');
    return { levels: levels, problems: problems, badRows: badRows };
  }

  PN.ui.parseBlindRows = parseBlindRows;

  PN.ui.BlindLadder = {
    name: 'BlindLadder',
    props: { levels: { type: Array, required: true }, currentIndex: { type: Number, required: true } },
    setup: function (props) {
      var rows = Vue.computed(function () {
        var total = props.levels.length;
        var start = Math.max(0, Math.min(props.currentIndex - 3, total - VISIBLE_ROWS));
        return props.levels.slice(start, start + VISIBLE_ROWS).map(function (level, i) {
          var index = start + i;
          return {
            index: index,
            no: index + 1,
            text: blindText(level),
            current: index === props.currentIndex,
            next: index === props.currentIndex + 1,
            past: index < props.currentIndex,
          };
        });
      });
      return { rows: rows };
    },
    template:
      '<div class="ladder">' +
      '<div class="ladder-head"><p class="label">Blind levels</p></div>' +
      '<div v-for="row in rows" :key="row.index" class="ladder-row" :class="{ current: row.current, next: row.next, past: row.past }" :aria-current="row.current ? \'true\' : null">' +
      '<span class="no">{{ row.no }}</span><span>{{ row.text }}</span>' +
      '</div>' +
      '</div>',
  };

  PN.ui.BlindEditor = {
    name: 'BlindEditor',
    props: {
      modelValue: { type: Array, required: true },
      badRows: { type: Object, default: function () { return {}; } },
      problems: { type: Array, default: function () { return []; } },
    },
    emits: ['update:modelValue'],
    setup: function (props, ctx) {
      function edit(i, field, value) {
        var next = props.modelValue.map(function (row, j) {
          if (j !== i) return row;
          var copy = { sb: row.sb, bb: row.bb };
          copy[field] = value;
          return copy;
        });
        ctx.emit('update:modelValue', next);
      }
      function add() {
        ctx.emit('update:modelValue', props.modelValue.concat([{ sb: '', bb: '' }]));
      }
      function remove(i) {
        if (props.modelValue.length <= 1) return;
        ctx.emit('update:modelValue', props.modelValue.filter(function (row, j) { return j !== i; }));
      }
      function bad(i, field) {
        return props.badRows[i + '.' + field] === true;
      }
      return { edit: edit, add: add, remove: remove, bad: bad };
    },
    template:
      '<div class="editor">' +
      '<div class="editor-rows">' +
      '<div v-for="(row, i) in modelValue" :key="i" class="editor-row">' +
      '<span class="no">{{ i + 1 }}</span>' +
      '<input class="input compact num" :name="\'small-blind-\' + (i + 1)" :class="{ bad: bad(i, \'sb\') }" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" :aria-label="\'Level \' + (i + 1) + \' small blind\'" :aria-invalid="bad(i, \'sb\') ? \'true\' : null" :value="row.sb" @input="edit(i, \'sb\', $event.target.value)">' +
      '<input class="input compact num" :name="\'big-blind-\' + (i + 1)" :class="{ bad: bad(i, \'bb\') }" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" :aria-label="\'Level \' + (i + 1) + \' big blind\'" :aria-invalid="bad(i, \'bb\') ? \'true\' : null" :value="row.bb" @input="edit(i, \'bb\', $event.target.value)">' +
      '<button class="btn btn-icon" type="button" :aria-label="\'Remove level \' + (i + 1)" :disabled="modelValue.length <= 1" @click="remove(i)">' +
      '<svg width="60%" height="60%" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
      '</button>' +
      '</div>' +
      '</div>' +
      '<p v-for="p in problems.slice(0, 2)" :key="p" class="editor-error" role="alert">{{ p }}</p>' +
      '<div class="editor-actions">' +
      '<button class="btn btn-small" type="button" @click="add">Add Level</button>' +
      '<slot></slot>' +
      '</div>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
