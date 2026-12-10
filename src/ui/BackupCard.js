/*
 * BackupCard.js - the "Backup and Restore" card on the Settings screen (S1).
 *
 *   Download Backup       one JSON file with every player, night, season total and photo (PN.backup.download)
 *   Restore From File...  asks Settings to open the restore panel (RestorePanel.js), which does the checking, the
 *                         preview and the typed confirmation
 *
 * The card is compact on purpose (the Settings screen is full): one line of status, which after a download says
 * where the file went, and two small buttons.
 *
 *   emits   restore
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.BackupCard = {
    name: 'BackupCard',
    emits: ['restore'],
    setup: function () {
      var s = PN.store.state;
      var message = Vue.ref('');
      var bad = Vue.ref(false);

      var lastText = Vue.computed(function () {
        return s.prefs.lastBackupAt ? 'Last backup: ' + PN.format.dayAndTime(s.prefs.lastBackupAt) + '.' : 'No backup downloaded yet.';
      });
      var attention = Vue.computed(function () {
        return PN.backup.needsBackup();
      });

      function download() {
        var r = PN.backup.download();
        bad.value = !r.ok;
        message.value = r.ok ? 'Saved ' + r.fileName + ' in the Downloads folder. Copy it off this laptop (USB stick, or email it to yourself).' : r.message;
      }

      return { lastText: lastText, attention: attention, message: message, bad: bad, download: download };
    },
    template:
      '<div class="backup-card">' +
      '<p v-if="message" class="set-status" :class="{ bad: bad }" :role="bad ? \'alert\' : \'status\'" data-note="backup">{{ message }}</p>' +
      '<p v-else class="set-status" :class="{ warn: attention }" role="status">{{ attention ? \'A night was closed since the last backup. \' : \'\' }}{{ lastText }}</p>' +
      '<div class="set-actions">' +
      '<button class="btn btn-small" :class="attention ? \'btn-hold\' : \'btn-go\'" type="button" data-act="download-backup" @click="download">Download Backup</button>' +
      '<button class="btn btn-small" type="button" data-act="restore-open" @click="$emit(\'restore\')">Restore From File…</button>' +
      '</div>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
