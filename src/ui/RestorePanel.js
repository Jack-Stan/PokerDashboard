/*
 * RestorePanel.js - restore everything from a backup file (S1), in a panel over the Settings screen.
 *
 * Steps: choose a file -> the file is checked (PN.backup.parse, which uses the core's schema.migrate) -> a preview
 * puts "this backup" next to "this browser now", so it is clear what will be replaced -> the word RESTORE must be
 * typed -> PN.backup.restore replaces everything and the page reloads. Nothing changes until the last step, and
 * "Download what is here now first" is one button away from the preview.
 *
 *   emits   close
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.RestorePanel = {
    name: 'RestorePanel',
    emits: ['close'],
    setup: function (props, ctx) {
      var f = PN.format;
      var step = Vue.ref('pick'); // 'pick' | 'review' | 'working'
      var fileInput = Vue.ref(null);
      var picked = Vue.ref(null); // { name, parsed }
      var error = Vue.ref('');
      var typed = Vue.ref('');
      var note = Vue.ref('');
      var root = Vue.ref(null);

      var matches = Vue.computed(function () {
        return typed.value.trim().toUpperCase() === PN.backup.CONFIRM_WORD;
      });
      var now = Vue.computed(function () {
        return PN.backup.current();
      });

      function chooseFile() {
        error.value = '';
        if (fileInput.value) fileInput.value.click();
      }
      function readFile(ev) {
        var file = ev.target.files && ev.target.files[0];
        ev.target.value = ''; // so the same file can be chosen again after a fix
        if (!file) return;
        error.value = '';
        if (file.size > PN.backup.MAX_FILE_BYTES) {
          error.value = 'That file is far too big to be a Poker Night backup.';
          return;
        }
        file.text().then(
          function (text) {
            var parsed = PN.backup.parse(text);
            if (!parsed.ok) {
              error.value = parsed.message;
              return;
            }
            picked.value = { name: file.name, parsed: parsed };
            typed.value = '';
            note.value = '';
            step.value = 'review';
            Vue.nextTick(function () {
              var w = global.document.getElementById('restore-word');
              if (w) w.focus();
            });
          },
          function () {
            error.value = 'The file could not be read.';
          }
        );
      }
      function another() {
        picked.value = null;
        typed.value = '';
        error.value = '';
        step.value = 'pick';
        Vue.nextTick(function () {
          var b = global.document.querySelector('[data-act="choose-file"]');
          if (b) b.focus();
        });
      }
      function backupFirst() {
        var r = PN.backup.download();
        note.value = r.ok ? 'Saved ' + r.fileName + ' (what is here now). Copy it somewhere safe, then continue.' : r.message;
      }
      function go() {
        if (!matches.value || !picked.value) return;
        step.value = 'working';
        var r = PN.backup.restore(picked.value.parsed);
        if (!r.ok) {
          step.value = 'review';
          error.value = r.message;
        }
      }
      function close() {
        if (step.value === 'working') return;
        ctx.emit('close');
      }

      Vue.onMounted(function () {
        var b = global.document.querySelector('[data-act="choose-file"]');
        if (b) b.focus();
      });

      return {
        step: step,
        fileInput: fileInput,
        picked: picked,
        error: error,
        typed: typed,
        note: note,
        root: root,
        matches: matches,
        now: now,
        word: PN.backup.CONFIRM_WORD,
        chooseFile: chooseFile,
        readFile: readFile,
        another: another,
        backupFirst: backupFirst,
        go: go,
        close: close,
        day: function (ms) {
          return ms ? f.dayAndTime(ms) : 'none';
        },
        plural: function (n, one, many) {
          return n + ' ' + (n === 1 ? one : many);
        },
      };
    },
    template:
      '<section ref="root" class="panel restore-panel" role="dialog" aria-modal="true" aria-labelledby="restore-title" @keydown.esc.stop="close">' +
      '<header class="panel-head"><h2 id="restore-title" class="panel-title">Restore From a Backup</h2><span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" data-act="restore-cancel" :disabled="step === \'working\'" @click="close">Cancel</button></header>' +
      '<div class="restore-body">' +
      '<input ref="fileInput" class="sr-only" type="file" accept=".json,application/json" tabindex="-1" aria-hidden="true" data-role="restore-file" @change="readFile">' +
      '<template v-if="step === \'pick\'">' +
      '<p class="restore-lead">Choose the backup file that was downloaded from Settings. It is named like <code>poker-night-backup-2026-12-18-2130.json</code>.</p>' +
      '<div class="restore-actions"><button class="btn btn-go btn-capture" type="button" data-act="choose-file" @click="chooseFile">Choose Backup File…</button></div>' +
      '<p v-if="error" class="form-error" role="alert">{{ error }}</p>' +
      '<p class="form-note">Nothing is changed until you have seen what will be replaced and typed {{ word }}.</p>' +
      '</template>' +
      '<template v-else>' +
      '<p class="restore-lead">File: <strong>{{ picked.name }}</strong>, saved {{ day(picked.parsed.exportedAtMs) }}.</p>' +
      '<table class="restore-table" aria-label="What will be replaced">' +
      '<thead><tr><th scope="col"></th><th scope="col">This browser now (replaced)</th><th scope="col">The backup (restored)</th></tr></thead>' +
      '<tbody>' +
      '<tr><th scope="row">Players</th><td data-now="players">{{ now.players }}</td><td data-new="players">{{ picked.parsed.summary.players }}</td></tr>' +
      '<tr><th scope="row">Closed nights</th><td data-now="nights">{{ now.closedNights }}</td><td data-new="nights">{{ picked.parsed.summary.closedNights }}</td></tr>' +
      '<tr><th scope="row">Newest closed night</th><td data-now="newest">{{ day(now.newestClosedAt) }}</td><td data-new="newest">{{ day(picked.parsed.summary.newestClosedAt) }}</td></tr>' +
      '<tr><th scope="row">Night in progress</th><td data-now="open">{{ now.openNight ? \'Yes\' : \'No\' }}</td><td data-new="open">{{ picked.parsed.summary.openNight ? \'Yes (the clock will be paused)\' : \'No\' }}</td></tr>' +
      '<tr><th scope="row">Photos</th><td data-now="photos">{{ now.photos }}</td><td data-new="photos">{{ picked.parsed.summary.photos }}</td></tr>' +
      '</tbody></table>' +
      '<p v-if="picked.parsed.dropped" class="form-note">{{ plural(picked.parsed.dropped, \'photo in the file cannot\', \'photos in the file cannot\') }} be used (not a small JPEG, or for a player who is not in the file), so {{ picked.parsed.dropped === 1 ? \'it is\' : \'they are\' }} left out.</p>' +
      '<div class="warn-box" role="alert"><p>Restoring replaces everything in this browser with the backup: every player, night, season total and photo shown on the left is gone. This cannot be undone.</p></div>' +
      '<div class="restore-confirm">' +
      '<div class="field"><label class="label" for="restore-word">Type {{ word }} to confirm</label>' +
      '<input id="restore-word" name="restore-confirm" class="input" type="text" v-model="typed" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="Type the word…" :disabled="step === \'working\'" @keydown.enter.prevent="go"></div>' +
      '<button class="btn btn-danger" type="button" data-act="restore-go" :disabled="!matches || step === \'working\'" @click="go">{{ step === \'working\' ? \'Restoring…\' : \'Restore Backup\' }}</button>' +
      '</div>' +
      '<p v-if="error" class="form-error" role="alert">{{ error }}</p>' +
      '<p v-if="note" class="photo-note" role="status">{{ note }}</p>' +
      '<div class="restore-actions">' +
      '<button class="btn btn-small" type="button" data-act="backup-first" :disabled="step === \'working\'" @click="backupFirst">Download What Is Here Now First</button>' +
      '<button class="btn btn-small" type="button" data-act="choose-another" :disabled="step === \'working\'" @click="another">Choose Another File</button>' +
      '</div>' +
      '</template>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
