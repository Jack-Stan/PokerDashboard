/*
 * ClockPanel.js - R4: the blind clock, in three parts that the Table screen puts together.
 *
 *   PN.ui.ClockPanel     the big card on the left: level, state, blinds now, time left, next blinds, the level alert.
 *   PN.ui.ClockControls  the clock buttons for the bottom bar: Start / Pause / Resume, Previous, Next, Edit Blinds.
 *   PN.ui.BlindsPanel    the "Edit Blinds" panel: the editable blind table beside the list of levels (the 12-row
 *                        list lives here, not on the table screen, to make room for the players).
 *
 * The screen computes nothing. Every number comes from PN.night.derive (through PN.store.derive) and is only
 * formatted: blinds and chips by PN.money, the time left by PN.format.formatClock. Buttons dispatch the
 * core's own actions.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var BLINDS_FIT_PX = 520; // design pixels the blinds text may fill inside the clock card
  var BLINDS_MAX_PX = 150;
  var BLINDS_MIN_PX = 30;

  /**
   * Font size (in design pixels) that keeps the blinds text inside the card: about half an em per character, so
   * "25 / 50" is large and "1,500 / 3,000" shrinks to fit. Layout only; the blinds themselves come from derive.
   */
  function blindsFontPx(text) {
    var px = Math.floor(BLINDS_FIT_PX / (Math.max(text.length, 1) * 0.5));
    return Math.max(BLINDS_MIN_PX, Math.min(BLINDS_MAX_PX, px));
  }

  function clockState() {
    var store = PN.store;
    var d = Vue.computed(function () {
      return store.derive();
    });
    var clock = Vue.computed(function () {
      return d.value.clock;
    });
    var notStarted = Vue.computed(function () {
      var c = clock.value;
      return !c.running && c.levelNumber === 1 && c.remainingMs === c.levelMs;
    });
    return { d: d, clock: clock, notStarted: notStarted };
  }

  /* ------------------------------------------------------------------ the clock card */

  PN.ui.ClockPanel = {
    name: 'ClockPanel',
    setup: function () {
      var s = PN.store.state;
      var c = clockState();
      var clock = c.clock;

      var blindsText = Vue.computed(function () {
        return PN.ui.blindText(clock.value.blinds);
      });
      var nextText = Vue.computed(function () {
        return clock.value.next ? PN.ui.blindText(clock.value.next) : 'None: this level repeats';
      });
      var timeText = Vue.computed(function () {
        return PN.format.formatClock(clock.value.remainingMs);
      });
      var stateText = Vue.computed(function () {
        if (clock.value.running) return 'Running';
        return c.notStarted.value ? 'Ready' : 'Paused';
      });
      var alertNow = Vue.computed(function () {
        return s.alert && s.now < s.alert.until ? s.alert : null;
      });
      var timeLabel = Vue.computed(function () {
        return s.restored && !clock.value.running ? 'Restored after a reload and paused here. Press Resume.' : 'Time left in this level';
      });

      return {
        s: s,
        clock: clock,
        blindsText: blindsText,
        blindsStyle: Vue.computed(function () {
          return { fontSize: 'calc(var(--u) * ' + blindsFontPx(blindsText.value) + ')' };
        }),
        nextText: nextText,
        timeText: timeText,
        stateText: stateText,
        alertNow: alertNow,
        timeLabel: timeLabel,
      };
    },
    template:
      '<section class="card clock-card" :class="{ alerting: !!alertNow }" aria-label="Blind clock">' +
      '<Transition name="alert"><div v-if="alertNow" class="alert" role="alert"><span>New level {{ alertNow.levelNumber }}</span><span>{{ blindsText }}</span></div></Transition>' +
      '<div class="clock-top"><p class="sub">Level {{ clock.levelNumber }} of {{ clock.levelCount }}</p>' +
      '<span class="pill" :class="{ \'pill-run\': clock.running }" role="status">{{ stateText }}</span></div>' +
      '<div><p class="label">Blinds now (small / big)</p><p class="blinds-now" :style="blindsStyle">{{ blindsText }}</p></div>' +
      '<div><p class="label" :class="{ attn: s.restored && !clock.running }">{{ timeLabel }}</p><p class="time-left" :class="{ stopped: !clock.running }">{{ timeText }}</p></div>' +
      '<div class="next-row"><p class="label">Next level</p><p class="next-blinds">{{ nextText }}</p></div>' +
      '</section>',
  };

  /* ------------------------------------------------------------------ the clock buttons */

  PN.ui.ClockControls = {
    name: 'ClockControls',
    props: { editing: { type: Boolean, default: false } },
    emits: ['toggle-editor'],
    setup: function () {
      var store = PN.store;
      var c = clockState();
      var clock = c.clock;

      var mainButton = Vue.computed(function () {
        if (clock.value.running) return { label: 'Pause', klass: 'btn-hold', type: 'CLOCK_PAUSE' };
        if (c.notStarted.value) return { label: 'Start Clock', klass: 'btn-go', type: 'CLOCK_START' };
        return { label: 'Resume', klass: 'btn-go', type: 'CLOCK_RESUME' };
      });

      function press(type) {
        PN.clockdriver.unlockAudio(); // a click is what lets the level beep play later
        var res = store.dispatch(type, {});
        if (!res.ok) store.addNotice('warn', res.error.message, 8000);
      }

      return { mainButton: mainButton, press: press };
    },
    template:
      '<div class="clock-controls" role="group" aria-label="Clock controls">' +
      '<button class="btn btn-bar" :class="mainButton.klass" type="button" @click="press(mainButton.type)">{{ mainButton.label }}</button>' +
      '<button class="btn btn-bar" type="button" @click="press(\'CLOCK_PREV\')">Previous Level</button>' +
      '<button class="btn btn-bar" type="button" @click="press(\'CLOCK_NEXT\')">Next Level</button>' +
      '<button class="btn btn-bar" type="button" :aria-pressed="editing ? \'true\' : \'false\'" data-panel="blinds" @click="$emit(\'toggle-editor\')">{{ editing ? \'Close Blinds\' : \'Edit Blinds\' }}</button>' +
      '</div>',
  };

  /* ------------------------------------------------------------------ the Edit Blinds panel */

  PN.ui.BlindsPanel = {
    name: 'BlindsPanel',
    components: { BlindLadder: PN.ui.BlindLadder, BlindEditor: PN.ui.BlindEditor },
    emits: ['close'],
    setup: function (props, ctx) {
      var store = PN.store;
      var c = clockState();
      var draft = Vue.ref(
        store.blindTable().map(function (b) {
          return { sb: PN.format.chipsInput(b.sb), bb: PN.format.chipsInput(b.bb) };
        })
      );
      var editError = Vue.ref('');
      var parsed = Vue.computed(function () {
        return PN.ui.parseBlindRows(draft.value);
      });
      var root = Vue.ref(null);

      function apply() {
        editError.value = '';
        if (parsed.value.problems.length) {
          editError.value = parsed.value.problems[0];
          return;
        }
        var res = store.dispatch('EDIT_BLINDS', { blinds: parsed.value.levels });
        if (!res.ok) editError.value = res.error.message;
        else ctx.emit('close');
      }

      Vue.onMounted(function () {
        var el = root.value && root.value.querySelector('.editor .input');
        if (el) el.focus();
      });

      return {
        root: root,
        draft: draft,
        editError: editError,
        parsed: parsed,
        apply: apply,
        levels: Vue.computed(function () {
          return store.blindTable();
        }),
        currentIndex: Vue.computed(function () {
          return c.clock.value.levelIndex;
        }),
      };
    },
    template:
      '<section ref="root" class="panel" role="dialog" aria-label="Edit blinds" @keydown.esc.stop="$emit(\'close\')">' +
      '<header class="panel-head"><h2 class="panel-title">Edit Blinds</h2><span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" @click="$emit(\'close\')">Cancel</button></header>' +
      '<div class="blinds-panel">' +
      '<div class="editor-wrap"><p class="label">Blind levels (small / big, in chips)</p>' +
      '<BlindEditor v-model="draft" :bad-rows="parsed.badRows" :problems="editError ? [editError] : parsed.problems">' +
      '<button class="btn btn-small btn-go" type="button" @click="apply">Apply Blinds</button>' +
      '</BlindEditor></div>' +
      '<div class="ladder-wrap"><BlindLadder :levels="levels" :current-index="currentIndex" /></div>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
