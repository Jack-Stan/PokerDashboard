/*
 * BackupBeforeClose.js - on the Close screen, beside Close Night: one button that downloads the backup file now,
 * and one line that says whether a backup was downloaded since this page opened (S1, S3).
 * It never blocks closing: Close Night works with or without it. It reuses PN.backup.download, so the file is
 * exactly the one Settings and the settle-up screen make.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.BackupBeforeClose = {
    name: 'BackupBeforeClose',
    setup: function () {
      var session = PN.backup.session;
      var error = Vue.ref('');

      var done = Vue.computed(function () {
        return session.at > 0;
      });
      var text = Vue.computed(function () {
        if (error.value) return error.value;
        if (session.at > 0) return 'Backup saved at ' + PN.format.timeOfDay(session.at) + ' (' + session.fileName + ').';
        return 'No backup downloaded since this page opened.';
      });

      function download() {
        var r = PN.backup.download();
        error.value = r.ok ? '' : r.message;
      }

      return { done: done, text: text, error: error, download: download };
    },
    template:
      '<div class="backup-before-close" data-role="backup-before-close">' +
      '<button class="btn btn-bar" :class="{ \'btn-hold\': !done }" type="button" data-act="download-backup" @click="download">{{ done ? \'Download Backup Again\' : \'Download Backup Before Closing\' }}</button>' +
      '<p class="bbc-text" :class="{ bad: !!error, done: done && !error }" :role="error ? \'alert\' : \'status\'">{{ text }}</p>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
