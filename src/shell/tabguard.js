/*
 * tabguard.js - one tab runs the night at a time (shell code, browser only).
 *
 * Two tabs writing the same saved state would overwrite each other. Each tab writes a heartbeat to pn.lock every
 * 2 seconds ({ tabId, at }); PN.lock.decide (core) says whether a record is free, mine or foreign. A tab that sees
 * a fresh foreign record does not write anything and the app shows the warning.
 *
 * Opening the page again after a crash or a killed browser would look "foreign" for up to 90 seconds (the old
 * heartbeat is still fresh), which is exactly the case that must work smoothly. So when the page opens onto a
 * fresh foreign record it probes: it asks the other tab to answer (pn.ping / pn.pong through storage events) and
 * watches whether the heartbeat moves for 2.6 seconds. An answer or a moving heartbeat means a real second tab, so
 * the warning shows. Silence means the old tab is gone, and this tab takes over by itself.
 *
 * A tab that closes, reloads or navigates away removes its own lock (pagehide), so a plain reload never waits.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  var LOCK_KEY = 'pn.lock';
  var PING_KEY = 'pn.ping';
  var PONG_KEY = 'pn.pong';
  var HEARTBEAT_MS = 2000;
  var PROBE_MS = 2600;

  function randomPart() {
    try {
      var a = new Uint32Array(2);
      global.crypto.getRandomValues(a);
      return a[0].toString(36) + a[1].toString(36);
    } catch (e) {
      return Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
  }

  var tabId = 'tab-' + randomPart();
  var status = 'checking'; // 'checking' | 'mine' | 'foreign'
  var listener = null;
  var timer = null;
  var probing = null; // { alive:boolean } while the start-up probe runs

  function readLock() {
    var text = PN.storage.getItem(LOCK_KEY);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  function writeLock(now) {
    PN.storage.setItem(LOCK_KEY, JSON.stringify({ tabId: tabId, at: now }));
  }

  function setStatus(next) {
    if (next === status) return;
    var was = status;
    status = next;
    if (listener) listener(next, was);
  }

  /** One heartbeat. `write` false only looks (used on a storage event). */
  function beat(write) {
    var now = Date.now();
    var verdict = PN.lock.decide(readLock(), tabId, now);
    if (verdict === 'foreign') {
      setStatus('foreign');
      return;
    }
    if (!write) return;
    writeLock(now);
    setStatus('mine');
  }

  function startTimer() {
    if (timer === null) timer = global.setInterval(function () { beat(true); }, HEARTBEAT_MS);
  }

  function onStorage(e) {
    if (e.key === PING_KEY && status === 'mine' && e.newValue) {
      try {
        var ping = JSON.parse(e.newValue);
        PN.storage.setItem(PONG_KEY, JSON.stringify({ to: ping.from, by: tabId, n: randomPart() }));
      } catch (err) {
        /* an unreadable ping is ignored */
      }
    } else if (e.key === PONG_KEY && probing && e.newValue) {
      try {
        if (JSON.parse(e.newValue).to === tabId) probing.alive = true;
      } catch (err) {
        /* ignored */
      }
    } else if (e.key === LOCK_KEY && status === 'mine') {
      beat(false); // another tab just took the lock: notice at once, not at the next heartbeat
    }
  }

  function release() {
    var rec = readLock();
    if (rec && rec.tabId === tabId) PN.storage.removeItem(LOCK_KEY);
  }

  /**
   * Starts the guard. `onChange(newStatus, oldStatus)` fires on every later change. Returns a promise for the first
   * answer: 'mine' (this tab runs the night) or 'foreign' (a real second tab is running it).
   */
  function start(onChange) {
    listener = onChange || null;
    global.addEventListener('storage', onStorage);
    global.addEventListener('pagehide', release);
    var now = Date.now();
    var rec = readLock();
    if (PN.lock.decide(rec, tabId, now) !== 'foreign') {
      writeLock(now);
      status = 'mine';
      startTimer();
      return Promise.resolve('mine');
    }
    var seenAt = rec.at;
    probing = { alive: false };
    PN.storage.setItem(PING_KEY, JSON.stringify({ from: tabId, n: randomPart() }));
    return new Promise(function (resolve) {
      global.setTimeout(function () {
        var latest = readLock();
        var moved = latest && latest.tabId !== tabId && latest.at > seenAt;
        var real = probing.alive || moved;
        probing = null;
        if (real) {
          status = 'foreign';
        } else {
          writeLock(Date.now());
          status = 'mine';
        }
        startTimer();
        resolve(status);
      }, PROBE_MS);
    });
  }

  /** "Use this tab instead": writes the lock; the other tab sees it and steps back. */
  function takeOver() {
    writeLock(Date.now());
    setStatus('mine');
  }

  PN.tabguard = {
    tabId: tabId,
    start: start,
    takeOver: takeOver,
    release: release,
    status: function () {
      return status;
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
