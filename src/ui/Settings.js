/*
 * Settings.js - the settings screen: the colour theme (a row of swatches in the header), sound on or off and a sound
 * test, the TV margin, the page address (with a warning when it is not the address the data was saved under), backup
 * and restore (BackupCard.js, and the restore panel RestorePanel.js over the screen), and Erase Everything behind a
 * typed confirmation.
 *
 * Every change goes through PN.store (display preferences, or the core's ERASE_ALL). Nothing is computed here.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var ERASE_WORD = 'ERASE';

  PN.ui.Settings = {
    name: 'Settings',
    components: { StatusBar: PN.ui.StatusBar, BackupCard: PN.ui.BackupCard, RestorePanel: PN.ui.RestorePanel },
    setup: function () {
      var store = PN.store;
      var s = store.state;

      // The restore panel (S1) covers the settings while it is open; closing it puts the cursor back on the button.
      var restoring = Vue.ref(false);
      function openRestore() {
        restoring.value = true;
      }
      function closeRestore() {
        restoring.value = false;
        Vue.nextTick(function () {
          var b = global.document.querySelector('[data-act="restore-open"]');
          if (b) b.focus();
        });
      }

      var sound = Vue.computed(function () {
        return PN.ui.soundStatus(s);
      });
      function toggleSound() {
        store.setPrefs({ soundOn: !s.prefs.soundOn });
      }
      function testSound() {
        PN.clockdriver.testBeep();
      }

      // The colour theme: one button per theme, each drawn in its own colours (the swatch), applied at once.
      var themes = PN.theme.THEMES;
      function chooseTheme(id) {
        store.setPrefs({ theme: id });
      }

      var here = PN.nav.currentAddress();
      var saved = Vue.computed(function () {
        return s.prefs.address;
      });
      var differs = Vue.computed(function () {
        return saved.value !== '' && saved.value !== here;
      });
      function useThisAddress() {
        store.setPrefs({ address: here });
        store.addNotice('info', 'This address is now the one the data is tied to.', 6000);
      }

      var typed = Vue.ref('');
      var matches = Vue.computed(function () {
        return typed.value.trim().toUpperCase() === ERASE_WORD;
      });
      var nightOpen = Vue.computed(function () {
        return PN.nav.nightIsOpen();
      });
      function erase() {
        if (!matches.value) return;
        var res = store.dispatch('ERASE_ALL', {});
        if (!res.ok) {
          store.addNotice('error', res.error.message, 10000);
          return;
        }
        PN.storage.wipeHistory(); // the rolling backups would otherwise still hold the old night; the photos go too
        PN.photos.reload(); // so no photo is left showing
        typed.value = '';
        PN.nav.go('setup');
        store.addNotice('warn', 'Everything was erased. This is a clean first night.', 10000);
      }
      function back() {
        PN.nav.back();
      }

      return {
        s: s,
        restoring: restoring,
        openRestore: openRestore,
        closeRestore: closeRestore,
        sound: sound,
        toggleSound: toggleSound,
        testSound: testSound,
        themes: themes,
        chooseTheme: chooseTheme,
        nudge: store.nudgeTvMargin,
        here: here,
        saved: saved,
        differs: differs,
        useThisAddress: useThisAddress,
        typed: typed,
        matches: matches,
        nightOpen: nightOpen,
        erase: erase,
        back: back,
        eraseWord: ERASE_WORD,
      };
    },
    template:
      '<section class="screen settings-screen" aria-label="Settings">' +
      '<header class="topbar"><h1 class="title screen-title" tabindex="-1">Settings</h1><span class="spacer"></span>' +
      '<div class="theme-picker" role="group" aria-labelledby="set-theme">' +
      '<span id="set-theme" class="label">Theme</span>' +
      '<button v-for="t in themes" :key="t.id" class="swatch" type="button" :data-swatch="t.id" :data-act="\'theme-\' + t.id" :aria-pressed="s.prefs.theme === t.id ? \'true\' : \'false\'" @click="chooseTheme(t.id)">' +
      '<span class="swatch-chip" aria-hidden="true"></span><span class="swatch-name">{{ t.name }}</span></button>' +
      '</div></header>' +
      '<div class="settings-main" :inert="restoring ? \'\' : null">' +
      '<div class="settings-col">' +
      '<section class="card set-card" aria-labelledby="set-sound" data-card="sound">' +
      '<div class="set-head"><h2 id="set-sound" class="h2">Sound</h2><p class="set-status" :class="{ warn: sound.warn }" role="status">{{ sound.text }}</p></div>' +
      '<div class="set-actions">' +
      '<button class="btn btn-small" type="button" data-act="sound-toggle" :aria-pressed="s.prefs.soundOn ? \'true\' : \'false\'" @click="toggleSound">Sound {{ s.prefs.soundOn ? \'On\' : \'Off\' }}</button>' +
      '<button class="btn btn-small" type="button" data-act="sound-test" @click="testSound">Test Sound</button>' +
      '</div>' +
      '<p class="form-note">The level-change beep needs one click on the page to unlock. Test it with the TV volume where it will be on the night.</p>' +
      '</section>' +
      '<section class="card set-card" aria-labelledby="set-margin" data-card="margin">' +
      '<h2 id="set-margin" class="h2">TV Margin</h2>' +
      '<div class="margin-control set-margin">' +
      '<button class="btn btn-icon" type="button" aria-label="Smaller TV margin" :disabled="s.prefs.tvMarginPct <= 0" @click="nudge(-1)">&minus;</button>' +
      '<span class="margin-value" role="status" aria-label="TV margin in percent">{{ s.prefs.tvMarginPct }}%</span>' +
      '<button class="btn btn-icon" type="button" aria-label="Larger TV margin" :disabled="s.prefs.tvMarginPct >= 12" @click="nudge(1)">+</button>' +
      '</div>' +
      '<p class="form-note">Some TVs cut off the edges of the picture. Raise this until every edge of the screen shows. The screen shrinks as you press.</p>' +
      '</section>' +
      '<section class="card set-card" id="settings-backup" data-slot="backup" aria-labelledby="set-backup">' +
      '<h2 id="set-backup" class="h2">Backup and Restore</h2>' +
      '<BackupCard @restore="openRestore" />' +
      '</section>' +
      '</div>' +
      '<div class="settings-col">' +
      '<section class="card set-card" aria-labelledby="set-address" data-card="address">' +
      '<h2 id="set-address" class="h2">Page Address</h2>' +
      '<p class="set-line"><span class="set-key">This page</span> <code class="addr" data-addr="here">{{ here }}</code></p>' +
      '<p class="set-line"><span class="set-key">Data saved under</span> <code class="addr" data-addr="saved">{{ saved || \'not recorded yet\' }}</code></p>' +
      '<div v-if="differs" class="warn-box" role="alert">' +
      '<p>This is not the address the data was saved under. Open the game the same way every time. If you moved the folder on purpose, accept the new address.</p>' +
      '<button class="btn btn-small btn-hold" type="button" data-act="use-address" @click="useThisAddress">Use This Address From Now On</button>' +
      '</div>' +
      '<p v-else class="form-note">Same address as the saved data. Always open the game from the same shortcut (launch.bat).</p>' +
      '</section>' +
      '<section class="card set-card danger-card" aria-labelledby="set-erase" data-card="erase">' +
      '<h2 id="set-erase" class="h2">Erase Everything</h2>' +
      '<p class="form-note">Deletes every player, night and season total in this browser. Display settings stay. This cannot be undone.</p>' +
      '<p v-if="nightOpen" class="form-error" role="alert">A night is open right now. It will be erased too.</p>' +
      '<div class="field">' +
      '<label class="label" for="erase-word">Type {{ eraseWord }} to confirm</label>' +
      '<input id="erase-word" name="erase-confirm" class="input" type="text" v-model="typed" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="Type the word…" @keydown.enter.prevent="erase">' +
      '</div>' +
      '<button class="btn btn-danger" type="button" data-act="erase" :disabled="!matches" @click="erase">Erase Everything</button>' +
      '</section>' +
      '</div>' +
      '</div>' +
      '<div class="controls-bar" :inert="restoring ? \'\' : null">' +
      '<button class="btn btn-bar" type="button" data-act="back" @click="back">Back</button>' +
      '</div>' +
      '<Transition name="panel">' +
      '<RestorePanel v-if="restoring" @close="closeRestore" />' +
      '</Transition>' +
      '<StatusBar :night="false" />' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
