/*
 * lock.js - the two-tabs rule. Two tabs of the app writing the same saved state would overwrite each other,
 * so each tab keeps a heartbeat in `pn.lock` and the others check it. The shell reads and writes the record;
 * this file only decides.
 *
 * Contract (Core contract v1): decide.
 *   decide(record, tabId, now)  'free' | 'mine' | 'foreign'
 *     record  { tabId, at }: the tab that holds the lock and the time of its last heartbeat (whole ms), or
 *             null / undefined when nobody does.
 *     'mine'     the record is this tab's own, however old (a tab that slept is still the owner).
 *     'foreign'  another tab wrote a heartbeat less than LOCK_STALE_MS ago: show the two-tabs warning.
 *     'free'     nobody holds it: no record, a record from another tab that went quiet (it died), or a record that
 *                is not readable. A garbage record never locks anybody out.
 *
 * The timeout. The shell should write a heartbeat every few seconds (5 s or less). LOCK_STALE_MS is 90 seconds
 * so that a tab the browser has throttled to one wake-up a minute (a hidden tab does that) is not mistaken for
 * a dead one. The cost is that after a crash a new tab may see the old lock for up to 90 seconds; the shell
 * can offer to take over.
 *
 * Works as a browser classic script (adds itself to the global PN) and as a Node require. Never throws.
 */
(function (global, factory) {
  'use strict';

  /* DEPENDENCIES: none. (Every other core file declares its siblings in this same spot.) */
  var isNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof require === 'function';
  var api = factory();

  if (isNode) {
    module.exports = api;
  } else {
    global.PN = global.PN || {};
    global.PN.lock = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var LOCK_STALE_MS = 90 * 1000;

  function isInt(v) {
    return typeof v === 'number' && Number.isSafeInteger(v);
  }

  function decide(record, tabId, now) {
    try {
      if (typeof tabId !== 'string' || tabId === '') return 'free';
      if (record === null || typeof record !== 'object' || Array.isArray(record)) return 'free';
      if (typeof record.tabId !== 'string' || record.tabId === '' || !isInt(record.at)) return 'free';
      if (record.tabId === tabId) return 'mine';
      if (!isInt(now)) return 'free';
      return now - record.at >= LOCK_STALE_MS ? 'free' : 'foreign';
    } catch (e) {
      return 'free';
    }
  }

  return { decide: decide, LOCK_STALE_MS: LOCK_STALE_MS };
});
