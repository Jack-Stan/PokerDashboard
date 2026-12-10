/*
 * clockdriver.js - what makes the clock live in the browser (shell code, browser only).
 *
 *  - Every 250 ms it stamps state.now from the system clock. The time left is never counted in ticks: derive()
 *    works it out from timestamps, so a tab that slept for 40 minutes catches up several levels in one go.
 *  - While the clock runs it dispatches CLOCK_TICK every 2 seconds. A tick is a save: after a crash or a kill the
 *    clock comes back (paused, via CLOCK_RESTORE in store.js) at most about 2 seconds behind (B7 measured up to
 *    5.0 s in Edge with a 5 second tick, and the note asks for "within 5 s", so 5 left no margin). It also ticks
 *    at once when the level on the clock has moved past the saved one, so the new level is saved the moment it
 *    starts, and when the tab is hidden or the page is closed (visibilitychange, pagehide).
 *  - A level change (the countdown ran out, or Next or Previous was pressed) raises state.alert for 10 seconds,
 *    which the screen shows, and plays a beep made with Web Audio. Browsers keep sound locked until the page has
 *    had a click or a key press, so a document-wide listener unlocks it on the first one (the Start night click).
 *    state.audio says 'locked' until then, and the screen says so.
 *  - While a night is open it asks for a screen wake lock, and asks again when the tab becomes visible, because the
 *    browser drops the lock whenever the tab is hidden.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  var TICK_MS = 250;
  var SAVE_MS = 2000;
  var ALERT_MS = 10000;

  var timer = null;
  var prev = null; // what the last tick saw: { nightId, levelIndex, running, remainingMs }
  var ctx = null; // AudioContext, created on the first click or key press
  var sentinel = null; // the wake lock
  var wakeAsking = false;

  function S() {
    return PN.store.state;
  }

  /* ------------------------------------------------------------------ sound */

  function syncAudio() {
    S().audio = ctx && ctx.state === 'running' ? 'ready' : 'locked';
  }

  /** Call from a click or key press. Safe to call as often as you like. */
  function unlockAudio() {
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) {
      S().audio = 'unsupported';
      return;
    }
    try {
      if (!ctx) {
        ctx = new AC();
        ctx.onstatechange = syncAudio;
      }
      if (ctx.state !== 'running') {
        var p = ctx.resume();
        if (p && p.then) p.then(syncAudio, syncAudio);
      }
    } catch (e) {
      S().audio = 'unsupported';
      return;
    }
    syncAudio();
  }

  /** Three rising beeps. Returns false when sound is off, locked or unsupported (the screen still flashes). */
  function beep() {
    if (!S().prefs.soundOn || !ctx || ctx.state !== 'running') return false;
    var t0 = ctx.currentTime + 0.02;
    [[880, 0, 0.18], [880, 0.26, 0.18], [1320, 0.52, 0.6]].forEach(function (n) {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = n[0];
      gain.gain.setValueAtTime(0.0001, t0 + n[1]);
      gain.gain.exponentialRampToValueAtTime(0.5, t0 + n[1] + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n[1] + n[2]);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + n[1]);
      osc.stop(t0 + n[1] + n[2] + 0.05);
    });
    return true;
  }

  function testBeep() {
    unlockAudio();
    return beep();
  }

  /* ------------------------------------------------------------------ wake lock */

  function ensureWake() {
    var st = S();
    if (!('wakeLock' in global.navigator)) {
      st.wake = 'unsupported';
      return;
    }
    if (global.document.visibilityState !== 'visible' || wakeAsking) return;
    if (sentinel && !sentinel.released) {
      st.wake = 'active';
      return;
    }
    wakeAsking = true;
    global.navigator.wakeLock.request('screen').then(
      function (lock) {
        wakeAsking = false;
        sentinel = lock;
        S().wake = 'active';
        lock.addEventListener('release', function () {
          S().wake = 'inactive';
        });
      },
      function () {
        wakeAsking = false;
        S().wake = 'denied';
      }
    );
  }

  function releaseWake() {
    if (sentinel && !sentinel.released) sentinel.release();
    sentinel = null;
    S().wake = 'inactive';
  }

  /* ------------------------------------------------------------------ the tick */

  function tick() {
    var st = S();
    var now = Date.now();
    st.now = now;
    if (st.tab !== 'mine') {
      prev = null;
      return;
    }
    var d = PN.store.derive();
    if (!d || d.status !== 'open') {
      prev = null;
      if (sentinel) releaseWake();
      return;
    }
    ensureWake();
    var c = d.clock;
    var same = prev !== null && prev.nightId === d.nightId;
    var changed = same && c.levelIndex !== prev.levelIndex;
    var wrapped = same && c.running && prev.running && c.remainingMs > prev.remainingMs; // the last level repeating
    prev = { nightId: d.nightId, levelIndex: c.levelIndex, running: c.running, remainingMs: c.remainingMs };
    if (changed || wrapped) {
      st.alert = { levelNumber: c.levelNumber, until: now + ALERT_MS };
      beep();
    }
    var stored = PN.store.openNight().clock;
    if (c.running && (changed || wrapped || c.levelIndex !== stored.levelIndex || now - st.lastSavedAt >= SAVE_MS)) {
      PN.store.dispatch('CLOCK_TICK', {});
    }
  }

  /** One CLOCK_TICK right now (a save) when this tab runs a night whose clock is running. */
  function saveNow() {
    var d = S().tab === 'mine' ? PN.store.derive() : null;
    if (d && d.status === 'open' && d.clock.running) PN.store.dispatch('CLOCK_TICK', {});
  }

  function start() {
    if (timer !== null) return;
    timer = global.setInterval(tick, TICK_MS);
    global.document.addEventListener('visibilitychange', function () {
      if (global.document.visibilityState === 'visible') {
        tick();
        if (S().tab === 'mine' && PN.store.derive()) ensureWake();
      } else {
        saveNow(); // the tab is going to the background: a browser may freeze or discard it from here
      }
    });
    ['pointerdown', 'keydown'].forEach(function (name) {
      global.document.addEventListener(name, unlockAudio, true);
    });
    global.addEventListener('pagehide', saveNow); // a last save on a normal close
    tick();
  }

  PN.clockdriver = {
    start: start,
    tick: tick,
    unlockAudio: unlockAudio,
    testBeep: testBeep,
    TICK_MS: TICK_MS,
    SAVE_MS: SAVE_MS,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
