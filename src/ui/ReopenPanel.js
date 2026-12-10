/*
 * ReopenPanel.js - the second step of "Reopen This Night" (S3): a dialog over the Settle Up screen that says, in
 * plain words, what will happen, and asks once more. Nothing is changed until "Yes, Reopen Night".
 *
 *   props   d       the core's derive() of the closed night on screen (canReopen, reopenDiscardsNightId)
 *   emits   close   Keep It Closed, Escape, or after a refusal was read
 *           done    the night was reopened (the screen has already moved to the Table)
 *
 * The action always carries the id of the night on screen, so a stale screen can never reopen a different night.
 * If the core refuses (NO_CLOSED_NIGHT, NOT_LATEST_CLOSED, NIGHT_OPEN) its own message is shown as it is.
 *
 * It is modal for the keyboard too: while it is open, Tab and Shift+Tab cycle between its two buttons (never out to the
 * navigation bar behind it), focus that lands outside is pulled back, and Escape means Keep It Closed from anywhere.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.ReopenPanel = {
    name: 'ReopenPanel',
    props: { d: { type: Object, required: true } },
    emits: ['close', 'done'],
    setup: function (props, ctx) {
      var root = Vue.ref(null);
      var error = Vue.ref('');
      var active = true; // false from the moment the dialog starts to leave, so the trap never fights the refocus

      function buttons() {
        return root.value ? Array.prototype.slice.call(root.value.querySelectorAll('button:not([disabled])')) : [];
      }
      function onKey(e) {
        if (!active) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
          return;
        }
        if (e.key !== 'Tab') return;
        var list = buttons();
        if (!list.length) return;
        var first = list[0];
        var last = list[list.length - 1];
        var at = global.document.activeElement;
        if (!root.value || !root.value.contains(at)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && at === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }
      function onFocusIn(e) {
        if (!active || !root.value || root.value.contains(e.target)) return;
        var keep = root.value.querySelector('[data-act="reopen-keep"]');
        if (keep) keep.focus();
      }

      Vue.onMounted(function () {
        // the safe answer has the cursor: Enter on opening does nothing
        var keep = root.value && root.value.querySelector('[data-act="reopen-keep"]');
        if (keep) keep.focus();
        global.document.addEventListener('keydown', onKey, true);
        global.document.addEventListener('focusin', onFocusIn, true);
      });
      Vue.onBeforeUnmount(function () {
        active = false;
        global.document.removeEventListener('keydown', onKey, true);
        global.document.removeEventListener('focusin', onFocusIn, true);
      });

      function close() {
        if (!active) return; // already leaving: a second click on Keep It Closed must not do it all again
        active = false;
        ctx.emit('close');
      }
      function confirm() {
        // the dialog is still on screen for about 100 ms while it fades out: a click on "Yes" in that time must do nothing
        if (!active) return;
        var res = PN.store.dispatch('REOPEN_NIGHT', { nightId: props.d.nightId });
        if (!res.ok) {
          error.value = res.error.message;
          return;
        }
        active = false;
        PN.nav.go(null); // the night is open again: the natural screen is the Table
        ctx.emit('done');
      }

      return { root: root, error: error, close: close, confirm: confirm };
    },
    template:
      '<div class="reopen-layer" data-role="reopen-dialog">' +
      '<div class="reopen-scrim" aria-hidden="true" @click="close"></div>' +
      '<section ref="root" class="panel reopen-panel" role="alertdialog" aria-modal="true" aria-labelledby="reopen-title" aria-describedby="reopen-desc">' +
      '<header class="panel-head"><h2 id="reopen-title" class="panel-title">Reopen This Night?</h2></header>' +
      '<div id="reopen-desc" class="reopen-body">' +
      '<ul class="reopen-points">' +
      '<li data-point="table">The night goes back to the table, with the clock paused where it stopped.</li>' +
      '<li data-point="kept">Every buy-in, bust and chip count stays exactly as it was, so you can fix a chip count or the payout mode.</li>' +
      '<li data-point="season">It is not counted in the season until you close it again.</li>' +
      '<li v-if="d.reopenDiscardsNightId" data-point="drop" class="reopen-drop">The empty new night you started will be dropped.</li>' +
      '</ul>' +
      '<p v-if="error" class="form-error" role="alert" data-role="reopen-error">{{ error }}</p>' +
      '</div>' +
      '<div class="reopen-actions">' +
      '<button class="btn btn-bar" type="button" data-act="reopen-keep" @click="close">Keep It Closed</button>' +
      '<button class="btn btn-bar btn-hold" type="button" data-act="reopen-confirm" @click="confirm">Yes, Reopen Night</button>' +
      '</div>' +
      '</section>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
