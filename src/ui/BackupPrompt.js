/*
 * BackupPrompt.js - on the settle-up screen: when a night has just been closed, a button to download the backup file
 * and a line saying why (S1). One tap saves everything to a file; the line then says where to copy it.
 * The prompt never blocks anything: "Start a New Night" and "Season" are right beside it.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.BackupPrompt = {
    name: 'BackupPrompt',
    setup: function () {
      var s = PN.store.state;
      var done = Vue.ref(null); // { fileName } after a download in this visit
      var error = Vue.ref('');

      var needed = Vue.computed(function () {
        return PN.backup.needsBackup();
      });
      var text = Vue.computed(function () {
        if (error.value) return error.value;
        if (done.value) return 'Saved ' + done.value.fileName + '. Copy it off this laptop (USB stick, or email it to yourself).';
        if (needed.value) return 'Back this night up now, so it is safe if the laptop is.';
        return s.prefs.lastBackupAt ? 'Backed up ' + PN.format.dayAndTime(s.prefs.lastBackupAt) + '.' : '';
      });

      function download() {
        var r = PN.backup.download();
        error.value = r.ok ? '' : r.message;
        done.value = r.ok ? { fileName: r.fileName } : null;
      }

      return { needed: needed, text: text, error: error, done: done, download: download };
    },
    template:
      '<div class="backup-prompt" data-role="backup-prompt">' +
      '<button class="btn btn-bar" :class="{ \'btn-hold\': needed && !done }" type="button" data-act="download-backup" @click="download">{{ done ? \'Download Again\' : \'Download Backup\' }}</button>' +
      '<p v-if="text" class="bp-text" :class="{ bad: !!error }" :role="error ? \'alert\' : \'status\'">{{ text }}</p>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
