/*
 * blinds.js - the blind table and the clock. Pure functions on a plain clock object.
 *
 * Clock shape (Core contract v1): { levelIndex, running, remainingMs, anchorAt, savedAt }.
 *   remainingMs is the time left AT anchorAt. While running, the time left now is remainingMs minus the
 *   time since anchorAt; while paused (or ready) it is just remainingMs. Time comes in as arguments
 *   (`at`, `now`, in whole milliseconds); this file never reads a clock.
 *   savedAt is the moment of the last save (every clock action and every CLOCK_TICK stamps it).
 *
 * Arguments (the note names the functions, not the arguments; these are the ones EOGHAN's tests use):
 *   remainingMs(clock, now)        time left at `now`, never below 0
 *   startClock(clock, at)          running from `at`, time left unchanged (also fine on a running clock)
 *   pauseClock(clock, at)          frozen at the time left at `at` (also fine on a paused clock)
 *   resumeClock(clock, at)         same as startClock
 *   nextLevel(clock, rules, at)    one level up (the last level repeats), full countdown from `at`
 *   prevLevel(clock, rules, at)    one level down (level 1 is the floor), full countdown from `at`
 *   catchUp(clock, rules, now)     a RUNNING clock jumps over every level that `now` has covered
 *   restoreClock(clock)            a PAUSED clock at the time left as of clock.savedAt, same level
 *   `rules` is { levelMs, blinds }. Every function returns a new clock and leaves its input alone.
 */
(function (global, factory) {
  'use strict';

  /* DEPENDENCIES (the one place this file names its siblings). */
  var isNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof require === 'function';
  var PN = global.PN || {};
  var deps = isNode ? [require('./money.js')] : [PN.money];
  var names = ['money.js'];
  for (var i = 0; i < deps.length; i += 1) {
    if (!deps[i]) throw new Error('blinds.js needs ' + names[i] + ' loaded before it');
  }
  var api = factory.apply(null, deps);

  if (isNode) {
    module.exports = api;
  } else {
    global.PN = global.PN || {};
    global.PN.blinds = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  // Q3 in the note: 25/50 up to 1,500/3,000, twelve levels.
  var DEFAULT_TABLE = [
    [25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400],
    [300, 600], [400, 800], [500, 1000], [750, 1500], [1000, 2000], [1500, 3000],
  ];

  /** A fresh copy of the twelve default levels every call, so nobody can change the defaults by accident. */
  function defaultBlinds() {
    return DEFAULT_TABLE.map(function (l) {
      return { sb: l[0], bb: l[1] };
    });
  }

  function lastIndex(rules) {
    var n = rules && rules.blinds && rules.blinds.length ? rules.blinds.length : 1;
    return n - 1;
  }

  function clockOf(levelIndex, running, remaining, anchorAt, savedAt) {
    return { levelIndex: levelIndex, running: running, remainingMs: remaining, anchorAt: anchorAt, savedAt: savedAt };
  }

  /** Time left at `now`. Counts down only while running; never negative. */
  function remainingMs(clock, now) {
    var left = clock.remainingMs;
    if (clock.running) {
      var spent = now - clock.anchorAt;
      if (spent > 0) left -= spent;
    }
    return left > 0 ? left : 0;
  }

  /** Start (or resume) from `at`. The time left is whatever it is at `at`; a running clock keeps its countdown. */
  function startClock(clock, at) {
    return clockOf(clock.levelIndex, true, remainingMs(clock, at), at, at);
  }

  function resumeClock(clock, at) {
    return startClock(clock, at);
  }

  /** Freeze at the time left at `at`. Pausing a paused clock changes nothing. */
  function pauseClock(clock, at) {
    return clockOf(clock.levelIndex, false, remainingMs(clock, at), at, at);
  }

  /** Level up, full countdown from `at`. The running flag stays as it was. The last level repeats. */
  function nextLevel(clock, rules, at) {
    var index = Math.min(Math.max(clock.levelIndex, 0) + 1, lastIndex(rules));
    return clockOf(index, clock.running, rules.levelMs, at, at);
  }

  /** Level down (never below the first), full countdown from `at`. */
  function prevLevel(clock, rules, at) {
    var index = Math.max(Math.min(clock.levelIndex, lastIndex(rules)) - 1, 0);
    return clockOf(index, clock.running, rules.levelMs, at, at);
  }

  /**
   * A running clock that has been left alone (tab asleep, laptop busy) jumps over every whole level that
   * `now` has covered. At exactly 0 left the level is over and the next one starts full. The last level
   * repeats. Integer arithmetic only. A paused or ready clock comes back unchanged; so does a running
   * one that has not reached the end of its level.
   */
  function catchUp(clock, rules, now) {
    var out = clockOf(clock.levelIndex, clock.running, clock.remainingMs, clock.anchorAt, clock.savedAt);
    if (!clock.running) return out;
    var elapsed = now - clock.anchorAt;
    if (elapsed < 0 || elapsed < clock.remainingMs) return out;
    var levelMs = rules.levelMs;
    if (!(levelMs > 0)) return out;
    var over = elapsed - clock.remainingMs; // time past the end of the current level
    var extra = money.floorDiv(over, levelMs); // whole extra levels beyond the one that just ended
    var into = over - extra * levelMs; // time spent in the level we land on
    out.levelIndex = Math.min(Math.max(clock.levelIndex, 0) + 1 + extra, lastIndex(rules));
    out.remainingMs = levelMs - into;
    out.anchorAt = now;
    out.savedAt = now;
    return out;
  }

  /**
   * After a reload: PAUSED, same level, time left as of the last save (savedAt). It never looks at the real
   * time and never moves the level, so the clock comes back at the last saved time and waits for Resume.
   */
  function restoreClock(clock) {
    var left = clock.remainingMs;
    if (clock.running) {
      var spent = clock.savedAt - clock.anchorAt;
      if (spent > 0) left -= spent;
    }
    if (left < 0) left = 0;
    return clockOf(clock.levelIndex, false, left, clock.savedAt, clock.savedAt);
  }

  return {
    defaultBlinds: defaultBlinds,
    remainingMs: remainingMs,
    startClock: startClock,
    pauseClock: pauseClock,
    resumeClock: resumeClock,
    nextLevel: nextLevel,
    prevLevel: prevLevel,
    catchUp: catchUp,
    restoreClock: restoreClock,
  };
});
