'use strict';

/*
 * blinds.test.js: src/core/blinds.js (defaultBlinds, remainingMs, startClock, pauseClock, resumeClock,
 * nextLevel, prevLevel, catchUp, restoreClock).
 *
 * The note names the functions and the clock shape { levelIndex, running, remainingMs, anchorAt, savedAt }
 * but not the argument lists. Assumptions used here (full list at the top of the fixtures file, C1):
 *  C1a remainingMs(clock, now): time left at `now`. While running it is clock.remainingMs minus the time
 *      since clock.anchorAt; a paused or ready clock does not count down; never below 0.
 *  C1b startClock(clock, at) starts a ready clock and resumeClock(clock, at) restarts a paused one; both give
 *      running:true with the time left unchanged at `at`. pauseClock(clock, at) freezes the time left at `at`.
 *  C1c nextLevel(clock, rules, at) and prevLevel(clock, rules, at) move one level (never past the last or
 *      before the first), restart the countdown at the full level length (rules.levelMs) as of `at`, and keep
 *      the running flag. `rules` is { levelMs, blinds }.
 *  C1d catchUp(clock, rules, now) advances a RUNNING clock across as many whole levels as `now` has covered;
 *      at exactly 0 remaining the level is over and the next one starts full; the last level repeats; a paused
 *      clock is returned unchanged. Tests read the result through remainingMs(result, t), so they do not
 *      care how anchorAt and remainingMs are split inside the clock.
 *  C1e restoreClock(clock) takes only the clock: it returns a PAUSED clock whose time left is the time left
 *      as of clock.savedAt (the last save), with the same level. It never looks at the real time and never
 *      advances a level. Tests build clocks from the contract fields, where remainingMs is true at anchorAt.
 *  C1f defaultBlinds is either a function returning the table or the table itself.
 *  C1g The clock functions are total: pausing a paused clock, or starting/resuming a running one, does not
 *      throw and does not move the time left (a double tap on a button must not cost or add a second).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const blinds = require('../src/core/blinds.js');
const fx = require('./fixtures/worked-examples.js');

const { T0, SEC, MIN, HOUR, LEVEL_MS } = fx;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rules = () => ({ levelMs: LEVEL_MS, blinds: fx.clone(fx.DEFAULT_BLINDS) });
const ready = () => ({ levelIndex: 0, running: false, remainingMs: LEVEL_MS, anchorAt: T0, savedAt: T0 });
const rem = (clock, now) => blinds.remainingMs(clock, now);
const snap = (x) => JSON.stringify(x);
const LAST = fx.DEFAULT_BLINDS.length - 1; // 11

test('Contract: blinds.js exports the nine names of the contract', () => {
  ['remainingMs', 'startClock', 'pauseClock', 'resumeClock', 'nextLevel', 'prevLevel', 'catchUp', 'restoreClock'].forEach((name) => {
    assert.equal(typeof blinds[name], 'function', `blinds.${name} must be a function`);
  });
  assert.ok(blinds.defaultBlinds !== undefined, 'blinds.defaultBlinds must exist');
});

test('R1 defaultBlinds is the twelve Q3 levels in order, and a function result is a fresh copy', () => {
  const get = () => (typeof blinds.defaultBlinds === 'function' ? blinds.defaultBlinds() : blinds.defaultBlinds);
  assert.deepEqual(get(), fx.DEFAULT_BLINDS);
  if (typeof blinds.defaultBlinds === 'function') {
    const first = get();
    first.push({ sb: 1, bb: 2 });
    first[0].sb = 999;
    assert.deepEqual(get(), fx.DEFAULT_BLINDS, 'mutating one result must not change the next');
  }
});

test('R4 a ready clock does not count down, however long it waits', () => {
  assert.equal(rem(ready(), T0), LEVEL_MS);
  assert.equal(rem(ready(), T0 + 3 * HOUR), LEVEL_MS);
});

test('R4 a 15 minute level counts down once started: 14:00 left after a minute, 0 at the end, never negative', () => {
  const c = blinds.startClock(ready(), T0);
  assert.equal(c.running, true);
  assert.equal(c.levelIndex, 0);
  assert.equal(rem(c, T0), 900000);
  assert.equal(rem(c, T0 + MIN), 840000);
  assert.equal(rem(c, T0 + 899999), 1);
  assert.equal(rem(c, T0 + 900000), 0);
  assert.equal(rem(c, T0 + 905 * SEC), 0, 'past the end of the level the time left stays at 0');
});

test('R4 pause for 30 s and resume: no time lost and none gained', () => {
  const running = blinds.startClock(ready(), T0);
  const paused = blinds.pauseClock(running, T0 + 60 * SEC);
  assert.equal(paused.running, false);
  assert.equal(rem(paused, T0 + 60 * SEC), 840000);
  assert.equal(rem(paused, T0 + 10 * MIN), 840000, 'a paused clock is frozen');
  const resumed = blinds.resumeClock(paused, T0 + 90 * SEC);
  assert.equal(resumed.running, true);
  assert.equal(rem(resumed, T0 + 90 * SEC), 840000, 'the 30 s pause cost nothing');
  assert.equal(rem(resumed, T0 + 100 * SEC), 830000, 'and the countdown carries on from there');
});

test('R4 a double tap changes nothing: pause on a paused clock, start or resume on a running one', () => {
  const running = blinds.startClock(ready(), T0);
  const paused = blinds.pauseClock(running, T0 + 60 * SEC);
  let again;
  assert.doesNotThrow(() => { again = blinds.pauseClock(paused, T0 + 5 * MIN); });
  assert.equal(again.running, false);
  assert.equal(rem(again, T0 + 5 * MIN), 840000, 'pausing twice does not lose the time paused in between');
  assert.equal(rem(again, T0 + 20 * MIN), 840000);
  let twice;
  assert.doesNotThrow(() => { twice = blinds.resumeClock(blinds.resumeClock(paused, T0 + 90 * SEC), T0 + 100 * SEC); });
  assert.equal(twice.running, true);
  assert.equal(rem(twice, T0 + 100 * SEC), 830000, 'resuming twice does not reset the countdown');
  let started;
  assert.doesNotThrow(() => { started = blinds.startClock(running, T0 + 30 * SEC); });
  assert.equal(rem(started, T0 + 30 * SEC), 870000, 'starting a running clock keeps the countdown');
});

test('R4 next level jumps and restarts the countdown, and a running clock keeps running', () => {
  const c0 = blinds.startClock(ready(), T0);
  const c1 = blinds.nextLevel(c0, rules(), T0 + 100 * SEC);
  assert.equal(c1.levelIndex, 1);
  assert.equal(c1.running, true);
  assert.equal(rem(c1, T0 + 100 * SEC), LEVEL_MS);
  assert.equal(rem(c1, T0 + 110 * SEC), LEVEL_MS - 10 * SEC);
});

test('R4 next level on a paused clock stays paused with a full level', () => {
  const paused = blinds.pauseClock(blinds.startClock(ready(), T0), T0 + 5 * MIN);
  const c1 = blinds.nextLevel(paused, rules(), T0 + 6 * MIN);
  assert.equal(c1.levelIndex, 1);
  assert.equal(c1.running, false);
  assert.equal(rem(c1, T0 + 2 * HOUR), LEVEL_MS);
});

test('R4 previous level steps back and restarts the countdown; the first level is the floor', () => {
  let c = blinds.startClock(ready(), T0);
  c = blinds.nextLevel(c, rules(), T0 + 1 * MIN);
  c = blinds.nextLevel(c, rules(), T0 + 2 * MIN);
  assert.equal(c.levelIndex, 2);
  const back = blinds.prevLevel(c, rules(), T0 + 3 * MIN);
  assert.equal(back.levelIndex, 1);
  assert.equal(rem(back, T0 + 3 * MIN), LEVEL_MS);
  assert.equal(back.running, true);
  const floor = blinds.prevLevel(blinds.prevLevel(back, rules(), T0 + 4 * MIN), rules(), T0 + 5 * MIN);
  assert.equal(floor.levelIndex, 0, 'previous level never goes below level 1');
});

test('R4 after the last level the last level repeats (next level at the end stays on it)', () => {
  let c = Object.assign(ready(), { levelIndex: LAST, running: true, anchorAt: T0 });
  c = blinds.nextLevel(c, rules(), T0 + 5 * MIN);
  assert.equal(c.levelIndex, LAST);
  assert.equal(rem(c, T0 + 5 * MIN), LEVEL_MS, 'the last level restarts with a full countdown');
});

test('R4 catchUp leaves a paused clock alone however long the gap', () => {
  const paused = blinds.pauseClock(blinds.startClock(ready(), T0), T0 + 10 * MIN);
  const after = blinds.catchUp(paused, rules(), T0 + 10 * HOUR);
  assert.equal(after.levelIndex, 0);
  assert.equal(after.running, false);
  assert.equal(rem(after, T0 + 10 * HOUR), 5 * MIN);
});

test('Edge: tab asleep for 40 minutes, then the clock catches up several levels (level 3 of 12, 5:00 left)', () => {
  const c = blinds.startClock(ready(), T0);
  const after = blinds.catchUp(c, rules(), T0 + 40 * MIN);
  assert.equal(after.running, true);
  assert.equal(after.levelIndex, 2, '40 minutes = two full 15 minute levels plus 10 minutes');
  assert.equal(rem(after, T0 + 40 * MIN), 5 * MIN);
  assert.equal(rem(after, T0 + 41 * MIN), 4 * MIN, 'and it keeps counting down from there');
  fx.assertAllIntegers(after, 'caught-up clock');
});

test('R4 catchUp at an exact level boundary lands on the next level with a full countdown', () => {
  const c = blinds.startClock(ready(), T0);
  const a = blinds.catchUp(c, rules(), T0 + 15 * MIN);
  assert.equal(a.levelIndex, 1);
  assert.equal(rem(a, T0 + 15 * MIN), LEVEL_MS);
  const b = blinds.catchUp(c, rules(), T0 + 30 * MIN);
  assert.equal(b.levelIndex, 2);
  assert.equal(rem(b, T0 + 30 * MIN), LEVEL_MS);
  const justBefore = blinds.catchUp(c, rules(), T0 + 15 * MIN - 1);
  assert.equal(justBefore.levelIndex, 0);
  assert.equal(rem(justBefore, T0 + 15 * MIN - 1), 1);
});

test('R4 catchUp on the last level repeats it (level 11 at 15:00, gone for 2h07m, lands on the last level with 8:00 left)', () => {
  const c = Object.assign(ready(), { levelIndex: 10, running: true, anchorAt: T0 });
  const after = blinds.catchUp(c, rules(), T0 + 127 * MIN);
  assert.equal(after.levelIndex, LAST, 'one level to reach the last, then it repeats');
  assert.equal(rem(after, T0 + 127 * MIN), 8 * MIN);
});

test('R4 catchUp is idempotent at the same time and does not mutate its input', () => {
  const c = blinds.startClock(ready(), T0);
  const before = snap(c);
  const once = blinds.catchUp(c, rules(), T0 + 100 * MIN);
  assert.equal(snap(c), before);
  const twice = blinds.catchUp(once, rules(), T0 + 100 * MIN);
  assert.equal(twice.levelIndex, once.levelIndex);
  assert.equal(rem(twice, T0 + 100 * MIN), rem(once, T0 + 100 * MIN));
  assert.equal(twice.running, true);
});

test('R4 catchUp equals the closed form for 600 seeded random gaps, and two catch-ups equal one', () => {
  const rng = mulberry32(1218);
  const tables = [
    { levelMs: LEVEL_MS, blinds: fx.clone(fx.DEFAULT_BLINDS) },
    { levelMs: 10 * MIN, blinds: [{ sb: 10, bb: 20 }, { sb: 20, bb: 40 }, { sb: 40, bb: 80 }] },
  ];
  for (let i = 0; i < 600; i += 1) {
    const r = tables[i % 2];
    const last = r.blinds.length - 1;
    const elapsed = rng() < 0.15 ? Math.floor(rng() * 40) * r.levelMs : Math.floor(rng() * 30 * HOUR);
    const now = T0 + elapsed;
    const c = blinds.startClock({ levelIndex: 0, running: false, remainingMs: r.levelMs, anchorAt: T0, savedAt: T0 }, T0);
    const k = Math.floor(elapsed / r.levelMs);
    const expectLevel = Math.min(k, last);
    const expectRem = r.levelMs - (elapsed % r.levelMs);
    const got = blinds.catchUp(c, r, now);
    assert.equal(got.levelIndex, expectLevel, `elapsed ${elapsed}: level`);
    assert.equal(rem(got, now), expectRem, `elapsed ${elapsed}: time left`);
    assert.equal(got.running, true);
    // splitting the gap in two must give the same answer as one catch-up
    const mid = T0 + Math.floor(rng() * elapsed);
    const step1 = blinds.catchUp(c, r, mid);
    const step2 = blinds.catchUp(step1, r, now);
    assert.equal(step2.levelIndex, expectLevel, `elapsed ${elapsed} split at ${mid - T0}: level`);
    assert.equal(rem(step2, now), expectRem, `elapsed ${elapsed} split at ${mid - T0}: time left`);
  }
});

test('Edge: pause during the last second of a level, then resume: that second is still there', () => {
  const c = blinds.startClock(ready(), T0);
  const paused = blinds.pauseClock(c, T0 + 899 * SEC);
  assert.equal(paused.levelIndex, 0);
  assert.equal(rem(paused, T0 + 899 * SEC), 1000);
  const parked = blinds.catchUp(paused, rules(), T0 + 10 * MIN);
  assert.equal(parked.levelIndex, 0, 'a paused clock does not advance the level');
  assert.equal(rem(parked, T0 + 10 * MIN), 1000);
  const resumed = blinds.resumeClock(paused, T0 + 10 * MIN);
  assert.equal(rem(resumed, T0 + 10 * MIN), 1000);
  assert.equal(rem(resumed, T0 + 10 * MIN + 999), 1);
  const next = blinds.catchUp(resumed, rules(), T0 + 10 * MIN + 1000);
  assert.equal(next.levelIndex, 1, 'one second after the resume the level is over');
  assert.equal(rem(next, T0 + 10 * MIN + 1000), LEVEL_MS);
});

test('R8 Edge: reload while running comes back paused at the last saved time, within 5 s of the real time', () => {
  // Level 4 (index 3). remainingMs is 12:00 at anchorAt (T0). The last 5 s save was at T0 + 5:00 (savedAt).
  const saved = { levelIndex: 3, running: true, remainingMs: 12 * MIN, anchorAt: T0, savedAt: T0 + 5 * MIN };
  const before = snap(saved);
  const restored = blinds.restoreClock(saved);
  assert.equal(snap(saved), before, 'restoreClock must not mutate its input');
  assert.equal(restored.running, false, 'it comes back paused');
  assert.equal(restored.levelIndex, 3, 'same level');
  assert.equal(rem(restored, T0 + 5 * MIN), 7 * MIN, 'time left as of the last save');
  assert.equal(rem(restored, T0 + 3 * HOUR), 7 * MIN, 'and frozen however long the browser stayed closed');
  fx.assertAllIntegers(restored, 'restored clock');
});

test('R8 Edge: reload while paused comes back paused with the same time left', () => {
  const saved = { levelIndex: 5, running: false, remainingMs: 7 * MIN + 30 * SEC, anchorAt: T0, savedAt: T0 + 20 * MIN };
  const restored = blinds.restoreClock(saved);
  assert.equal(restored.running, false);
  assert.equal(restored.levelIndex, 5);
  assert.equal(rem(restored, T0 + 20 * MIN), 7 * MIN + 30 * SEC);
  assert.equal(rem(restored, T0 + 2 * HOUR), 7 * MIN + 30 * SEC);
});

test('R8 a restored clock resumes cleanly: Resume gives the saved time back and counts down', () => {
  const saved = { levelIndex: 2, running: true, remainingMs: 10 * MIN, anchorAt: T0, savedAt: T0 + 4 * MIN };
  const restored = blinds.restoreClock(saved);
  const later = T0 + 90 * MIN; // the browser was reopened much later
  const resumed = blinds.resumeClock(restored, later);
  assert.equal(resumed.running, true);
  assert.equal(rem(resumed, later), 6 * MIN);
  assert.equal(rem(resumed, later + MIN), 5 * MIN);
});

test('R4 R8 every clock function keeps the numbers whole and leaves its input alone', () => {
  const r = rules();
  const start = Object.assign(ready(), {});
  const inputs = [start, blinds.startClock(start, T0), blinds.pauseClock(blinds.startClock(start, T0), T0 + 12345)];
  inputs.forEach((clock) => {
    const before = snap(clock);
    const outs = [
      blinds.startClock(clock, T0 + 777),
      blinds.pauseClock(clock, T0 + 777),
      blinds.resumeClock(clock, T0 + 777),
      blinds.nextLevel(clock, r, T0 + 777),
      blinds.prevLevel(clock, r, T0 + 777),
      blinds.catchUp(clock, r, T0 + 77777777),
      blinds.restoreClock(clock),
    ];
    outs.forEach((out) => fx.assertAllIntegers(out, 'clock result'));
    assert.equal(snap(clock), before, 'no clock function may mutate its input');
    assert.equal(Number.isInteger(rem(clock, T0 + 12345)), true);
  });
});
