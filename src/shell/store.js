/*
 * store.js - the one door between the screens and the core (shell code, browser only).
 *
 *   dispatch(type, fields)  stamps `at` (the clock) and a fresh `id` (the core never reads a clock or makes an id),
 *                           runs PN.night.applyAction, saves the new root, and returns the core's own answer
 *                           { ok:true, root } or { ok:false, error:{ code, message } }.
 *   derive()                PN.night.derive for the open night as of state.now (null when no night is open).
 *   deriveNight(id)         the same for any night, open or closed (settle-up); seasonTable() is PN.season.table.
 *   state                   reactive: root, now, tab ('checking' | 'mine' | 'foreign'), notices, saveProblem, prefs,
 *                           alert, audio, wake (the last three are written by clockdriver.js).
 *
 * A tab that is not running the night ('checking' or 'foreign') refuses every action, so a second tab can never
 * overwrite the first. A save that fails because another tab got there first (STALE) switches this tab to
 * 'foreign'. A save that fails because the storage is full keeps the change on screen and shows a red banner.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;

  var state = Vue.shallowReactive({
    tab: 'checking',
    ready: false,
    root: null,
    now: Date.now(),
    prefs: PN.storage.loadPrefs(),
    notices: [],
    saveProblem: null,
    storageFraction: 0,
    lastSavedAt: 0,
    restored: false, // true after a reload that found the clock running: it came back paused
    alert: null, // { levelNumber, until } after a level change
    audio: 'locked', // 'locked' | 'ready' | 'unsupported'
    wake: 'inactive', // 'active' | 'inactive' | 'unsupported' | 'denied'
  });

  var counter = 0;
  var noticeCounter = 0;

  function randomPart() {
    try {
      var a = new Uint32Array(1);
      global.crypto.getRandomValues(a);
      return a[0].toString(36);
    } catch (e) {
      return Math.random().toString(36).slice(2, 8);
    }
  }

  /** A fresh id, short and unique: "bust-lq3x9f-1-k2j4h9". Never starts with an underscore, never longer than 64. */
  function newId(prefix) {
    counter += 1;
    var p = String(prefix || 'id').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
    return p + '-' + Date.now().toString(36) + '-' + counter + '-' + randomPart();
  }

  function refused(code, message) {
    return { ok: false, error: { code: code, message: message } };
  }

  /** Shows a notice at the top. `ttlMs` (optional) makes it go away by itself; without it it stays until dismissed. */
  function addNotice(level, text, ttlMs) {
    noticeCounter += 1;
    var id = noticeCounter;
    state.notices = state.notices.concat([{ id: id, level: level, text: text }]);
    if (typeof ttlMs === 'number' && ttlMs > 0) {
      global.setTimeout(function () {
        dismissNotice(id);
      }, ttlMs);
    }
    return id;
  }

  function dismissNotice(id) {
    state.notices = state.notices.filter(function (n) {
      return n.id !== id;
    });
  }

  function openNight() {
    var r = state.root;
    if (!r || typeof r.openNightId !== 'string' || !r.nights[r.openNightId]) return null;
    return r.nights[r.openNightId];
  }

  function derive() {
    var r = state.root;
    if (!r || r.openNightId === null) return null;
    return PN.night.derive(r, r.openNightId, state.now);
  }

  /**
   * derive() for any night, open or closed (the settle-up screen reads a closed one). A closed night's clock stands
   * still, so it is asked at its closing time: nothing here changes with state.now and nothing re-renders every tick.
   */
  function deriveNight(nightId) {
    var r = state.root;
    if (!r || typeof nightId !== 'string' || !r.nights[nightId]) return null;
    var n = r.nights[nightId];
    return PN.night.derive(r, nightId, n.status === 'closed' && Number.isSafeInteger(n.closedAt) ? n.closedAt : state.now);
  }

  /** The season leaderboard (closed nights only) as the core works it out. */
  function seasonTable() {
    return state.root ? PN.season.table(state.root) : [];
  }

  /** The blind table of the open night, as saved. derive() gives the blinds now and next, not the whole table. */
  function blindTable() {
    var n = openNight();
    return n ? n.rules.blinds : [];
  }

  function dispatch(type, fields) {
    if (state.tab !== 'mine' || !state.root) {
      return refused('BLOCKED', 'This tab is not the one running the night, so nothing was changed.');
    }
    var at = Date.now();
    var action = Object.assign({ type: type, at: at, id: newId(type) }, fields || {});
    var res = PN.night.applyAction(state.root, action);
    if (!res.ok) return res;
    var saved = PN.storage.save(res.root);
    if (!saved.ok && saved.code === 'STALE') {
      state.tab = 'foreign';
      state.saveProblem = null;
      return refused('STALE', saved.message);
    }
    state.root = res.root;
    state.lastSavedAt = at; // the time of the last attempt, so a failing save is not retried every 250 ms
    if (saved.ok) {
      state.saveProblem = null;
      state.storageFraction = saved.usage.fraction;
    } else {
      state.saveProblem = saved.message;
    }
    if (type.indexOf('CLOCK_') === 0 && type !== 'CLOCK_RESTORE' && type !== 'CLOCK_TICK') state.restored = false;
    return res;
  }

  /**
   * The saved data belongs to the address the page was first opened from (all file pages share one storage, so a
   * moved or copied folder still sees the night). The first start-up records the address; a later start-up from
   * another address warns, and Settings offers to accept the new address.
   */
  function checkAddress() {
    var here = PN.nav.currentAddress();
    if (here === '') return;
    if (state.prefs.address === '') {
      setPrefs({ address: here });
    } else if (state.prefs.address !== here) {
      addNotice('warn', 'This page was opened from a different address than the one your data was saved under. Open Settings to check it.');
    }
  }

  var adoptRun = 0; // a tab that turns 'foreign' while adopt() waits must not be flipped back to 'mine'

  /**
   * Reads the saved state, brings the clock back paused if it was running, and starts the clock driver.
   * First asks storage.recover() whether the crash mirror holds a newer copy than localStorage kept: after a
   * killed browser it usually does (see storage.js). The tab stays 'checking' or 'foreign', and so refuses
   * actions, until this is done.
   */
  function adopt() {
    adoptRun += 1;
    var mine = adoptRun;
    return PN.storage.recover().then(function (recovered) {
      if (mine !== adoptRun) return;
      var loaded = PN.storage.load();
      state.root = loaded.root;
      if (PN.photos) PN.photos.reload(); // recover() may have put photos back after photos.js read the keys at load time
      if (recovered && recovered.notice) {
        // the clock and the blinds only matter when a night is open
        var nightOpen = openNight() !== null;
        addNotice(recovered.notice.level, recovered.notice.text + (recovered.notice.checkClock && nightOpen ? ' Check the clock and the blinds.' : ''));
      }
      if (loaded.notice) addNotice(loaded.notice.level, loaded.notice.text);
      var restoredText = PN.backup ? PN.backup.takeRestoredNotice() : ''; // set by backup.js just before its reload
      if (restoredText) addNotice('info', restoredText, 12000);
      state.tab = 'mine';
      state.ready = true;
      checkAddress();
      var night = openNight();
      if (night && night.clock.running) {
        var restored = dispatch('CLOCK_RESTORE', {});
        if (restored.ok) state.restored = true;
      }
      PN.clockdriver.start();
    });
  }

  function onTabChange(next, was) {
    if (next === 'mine' && was === 'foreign') adopt(); // got the lock back: read what the other tab saved
    else if (next === 'foreign') {
      adoptRun += 1;
      state.tab = 'foreign';
    }
  }

  function boot() {
    PN.clockdriver.start(); // keeps state.now moving even while the tab check runs
    PN.tabguard.start(onTabChange).then(function (answer) {
      if (answer === 'mine') {
        adopt();
      } else {
        state.tab = 'foreign';
        state.ready = true;
      }
    });
  }

  function takeOver() {
    PN.tabguard.takeOver();
  }

  function setPrefs(patch) {
    var next = Object.assign({}, state.prefs, patch);
    if (!Number.isSafeInteger(next.tvMarginPct) || next.tvMarginPct < 0) next.tvMarginPct = 0;
    if (next.tvMarginPct > 12) next.tvMarginPct = 12;
    next.soundOn = !!next.soundOn;
    if (typeof next.address !== 'string' || next.address.length > 500) next.address = '';
    if (!Number.isSafeInteger(next.lastBackupAt) || next.lastBackupAt < 0) next.lastBackupAt = 0; // when a backup file was last downloaded or restored (backup.js)
    if (!PN.theme.valid(next.theme)) next.theme = PN.theme.DEFAULT; // the colour theme (theme.js); an unknown name is the default
    state.prefs = next;
    PN.theme.apply(next.theme); // on screen first, then saved: the change shows at once even if the save is refused
    PN.storage.savePrefs(next);
  }

  /** The TV margin buttons: one step more or less, kept between 0 and 12 percent (setPrefs clamps). */
  function nudgeTvMargin(step) {
    setPrefs({ tvMarginPct: state.prefs.tvMarginPct + step });
  }

  PN.store = {
    nudgeTvMargin: nudgeTvMargin,
    state: state,
    boot: boot,
    dispatch: dispatch,
    derive: derive,
    blindTable: blindTable,
    deriveNight: deriveNight,
    seasonTable: seasonTable,
    openNight: openNight,
    newId: newId,
    addNotice: addNotice,
    dismissNotice: dismissNotice,
    takeOver: takeOver,
    setPrefs: setPrefs,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
