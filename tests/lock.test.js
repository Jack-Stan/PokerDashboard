'use strict';

/*
 * lock.test.js: src/core/lock.js (decide).
 *
 * The note says: decide() returns free, mine or foreign "from the lock record, the tab id and `now`; the
 * shell does the reading and writing". It does not give the record's shape, the argument order or the
 * timeout. Assumptions (L1 in tests/fixtures/worked-examples.js):
 *  - decide(record, tabId, now) with record = { tabId, at } (the owner and the time of its last
 *    heartbeat) or null/undefined when there is no record. Returns the string 'free', 'mine' or 'foreign'.
 *  - A heartbeat about a second old is fresh; one an hour old or more is stale (the tab died). The exact
 *    timeout in between is not tested, so ages in this file are either at most 1 s or at least 1 hour.
 *  - free = nobody holds it (no record, a stale record from another tab, or garbage); mine = the record is
 *    this tab's own; foreign = another tab wrote a fresh heartbeat (show the two-tabs warning).
 *  - A record of this tab's own is 'mine' however old it is: a tab that slept is still the owner.
 *  - Garbage records are 'free', never an error and never a permanent lock-out.
 * This is a plan constraint ("two tabs open at once would overwrite each other: detect it and warn"),
 * not an R-id.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const lock = require('../src/core/lock.js');
const fx = require('./fixtures/worked-examples.js');

const { T0, SEC, HOUR } = fx;
const snap = (x) => JSON.stringify(x);

test('Contract: lock.js exports decide', () => {
  assert.equal(typeof lock.decide, 'function');
});

test('Two-tab lock: no record means free', () => {
  assert.equal(lock.decide(null, 'tab-1', T0), 'free');
  assert.equal(lock.decide(undefined, 'tab-1', T0), 'free');
});

test('Two-tab lock: a fresh record from this very tab is mine', () => {
  [0, 100, 500, SEC].forEach((age) => {
    assert.equal(lock.decide({ tabId: 'tab-1', at: T0 - age }, 'tab-1', T0), 'mine', `age ${age} ms`);
  });
});

test('Two-tab lock: a fresh record from another tab is foreign (the second tab shows the warning)', () => {
  [0, 100, 500, SEC].forEach((age) => {
    assert.equal(lock.decide({ tabId: 'tab-2', at: T0 - age }, 'tab-1', T0), 'foreign', `age ${age} ms`);
  });
});

test('Two-tab lock: a stale record from another tab is free (that tab died), so a new tab can take over', () => {
  [HOUR, 3 * HOUR, 24 * HOUR].forEach((age) => {
    assert.equal(lock.decide({ tabId: 'tab-2', at: T0 - age }, 'tab-1', T0), 'free', `age ${age} ms`);
  });
});

test('Two-tab lock: this tab\'s own record stays mine however old it is', () => {
  assert.equal(lock.decide({ tabId: 'tab-1', at: T0 - 3 * HOUR }, 'tab-1', T0), 'mine');
});

test('Two-tab lock: the two tabs see each other: A writes a heartbeat, B is foreign, then A dies and B is free', () => {
  const record = { tabId: 'tab-A', at: T0 };
  assert.equal(lock.decide(record, 'tab-A', T0 + 500), 'mine');
  assert.equal(lock.decide(record, 'tab-B', T0 + 500), 'foreign');
  const beat = { tabId: 'tab-A', at: T0 + 5 * SEC };
  assert.equal(lock.decide(beat, 'tab-B', T0 + 5 * SEC + 400), 'foreign', 'a new heartbeat keeps B out');
  assert.equal(lock.decide(beat, 'tab-B', T0 + 5 * SEC + 2 * HOUR), 'free', 'no heartbeat for two hours: A is gone');
  const takenOver = { tabId: 'tab-B', at: T0 + 5 * SEC + 2 * HOUR };
  assert.equal(lock.decide(takenOver, 'tab-A', takenOver.at + 300), 'foreign', 'and now A would be the foreign one');
});

test('Two-tab lock: a garbage record is free, never an error', () => {
  const junk = ['x', 42, true, [], {}, { tabId: 'tab-2' }, { at: T0 }, { tabId: 7, at: 'now' }, { tabId: null, at: null }, { tabId: 'tab-2', at: NaN }];
  junk.forEach((record) => {
    let verdict;
    assert.doesNotThrow(() => { verdict = lock.decide(record, 'tab-1', T0); }, `decide(${JSON.stringify(record)})`);
    assert.equal(verdict, 'free', `decide(${JSON.stringify(record)})`);
  });
});

test('Two-tab lock: decide only ever answers free, mine or foreign, and leaves the record alone', () => {
  const records = [null, { tabId: 'tab-1', at: T0 }, { tabId: 'tab-2', at: T0 }, { tabId: 'tab-2', at: T0 - 5 * HOUR }, 'x'];
  records.forEach((record) => {
    const before = snap(record);
    const verdict = lock.decide(record, 'tab-1', T0 + 200);
    assert.ok(['free', 'mine', 'foreign'].includes(verdict), `got ${verdict}`);
    assert.equal(lock.decide(record, 'tab-1', T0 + 200), verdict, 'same input, same answer');
    assert.equal(snap(record), before);
  });
});
