/*
 * StatusBar.js - the thin strip along the bottom: is sound unlocked, will the screen stay awake, when was the last
 * save, the sound on/off switch, and the way between screens (NavBar). The sound test and the TV margin live in
 * Settings. Reads state from PN.store and writes nothing but the display preferences.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  /** The sound line shared by the status bar and Settings: { text, warn }. */
  PN.ui.soundStatus = function (s) {
    if (s.audio === 'unsupported') return { text: 'This browser cannot play sound', warn: true };
    if (!s.prefs.soundOn) return { text: 'Sound is off', warn: true };
    if (s.audio !== 'ready') return { text: 'Sound locked: click once to unlock', warn: true };
    return { text: 'Sound ready', warn: false };
  };

  PN.ui.StatusBar = {
    name: 'StatusBar',
    components: { NavBar: PN.ui.NavBar },
    props: { night: { type: Boolean, default: false } },
    setup: function (props) {
      var s = PN.store.state;
      var sound = Vue.computed(function () {
        return PN.ui.soundStatus(s);
      });
      var wake = Vue.computed(function () {
        if (!props.night) return null;
        if (s.wake === 'active') return { text: 'Screen kept awake', warn: false };
        if (s.wake === 'unsupported') return { text: 'Screen may sleep: check the power settings', warn: true };
        if (s.wake === 'denied') return { text: 'Screen may sleep: check the power settings', warn: true };
        return { text: 'Screen may sleep', warn: true };
      });
      var saved = Vue.computed(function () {
        var t = PN.format.timeOfDay(s.lastSavedAt);
        return t === '' ? 'Autosave on' : 'Saved ' + t;
      });
      function toggleSound() {
        PN.store.setPrefs({ soundOn: !s.prefs.soundOn });
      }
      return { s: s, sound: sound, wake: wake, saved: saved, toggleSound: toggleSound };
    },
    template:
      '<div class="statusbar">' +
      '<span class="status-item" :class="{ warn: sound.warn }">{{ sound.text }}</span>' +
      '<span v-if="wake" class="status-item" :class="{ warn: wake.warn }">{{ wake.text }}</span>' +
      '<span class="status-item">{{ saved }}</span>' +
      '<span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" :aria-pressed="s.prefs.soundOn ? \'true\' : \'false\'" @click="toggleSound">Sound {{ s.prefs.soundOn ? \'On\' : \'Off\' }}</button>' +
      '<NavBar />' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
