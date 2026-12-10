'use strict';

/*
 * schema.test.js: src/core/schema.js (emptyRoot, validateRoot, migrate).
 *
 * Assumptions used here (full list at the top of tests/fixtures/worked-examples.js):
 *  G1  validateRoot(x) returns an object with a boolean `ok` and never throws, whatever it is given.
 *      migrate(x) returns { ok:true, root } or { ok:false, error }, never throws, refuses an unknown
 *      schema version (including a newer one), and never mutates its input.
 *  G2  emptyRoot() starts at rev 0, with the Q3 defaults in settings.defaults (20 EUR, 5,000 chips,
 *      15 minute levels, the twelve blind levels). tvMarginPct is a number >= 0 and soundOn a boolean;
 *      their values are not asserted.
 *  G3  A valid closed night has payouts that add up to the pot; a root where they do not is corrupt.
 *  G4  Photos live under their own storage keys (pn.photo.<playerId>), never inside the root.
 *  The "previous copy is used" part of Edge "reload with a corrupt saved night" is shell code
 *  (storage.js); the core part, which this file tests, is that a corrupt root is detected as corrupt.
 *  The backup-file format (S1, built last) is not defined in the note, so migrate() of a backup file
 *  is not tested here.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const schema = require('../src/core/schema.js');
const night = require('../src/core/night.js');
const fx = require('./fixtures/worked-examples.js');

const snap = (x) => JSON.stringify(x);

/** A root with Example 1 played and still open. */
function openRoot() {
  const s = new fx.Script();
  fx.playExample1(s);
  return s.run(night.applyAction, schema.emptyRoot());
}

/** A root with Example 1 played and closed. */
function closedRoot() {
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  return s.run(night.applyAction, schema.emptyRoot());
}

test('Contract: schema.js exports emptyRoot, validateRoot and migrate', () => {
  ['emptyRoot', 'validateRoot', 'migrate'].forEach((name) => {
    assert.equal(typeof schema[name], 'function', `schema.${name} must be a function`);
  });
});

test('R1 emptyRoot: schema 1, rev 0, no players, no nights, no open night', () => {
  const root = schema.emptyRoot();
  assert.equal(root.schema, 1);
  assert.equal(root.rev, 0);
  assert.deepEqual(root.players, {});
  assert.deepEqual(root.nights, {});
  assert.equal(root.openNightId, null);
  assert.equal(typeof root.settings, 'object');
  assert.equal(typeof root.settings.soundOn, 'boolean');
  assert.equal(typeof root.settings.tvMarginPct, 'number');
  assert.ok(root.settings.tvMarginPct >= 0);
});

test('R1 emptyRoot carries the Q3 defaults: 20 EUR, 5,000 chips, 15 minute levels, twelve blind levels', () => {
  const d = schema.emptyRoot().settings.defaults;
  assert.equal(d.buyInCents, 2000);
  assert.equal(d.startingChips, 5000);
  assert.equal(d.levelMinutes, 15);
  assert.deepEqual(d.blinds, fx.DEFAULT_BLINDS);
  fx.assertAllIntegers(d, 'settings.defaults');
});

test('R1 emptyRoot returns a fresh object each call (no shared mutable state)', () => {
  const a = schema.emptyRoot();
  const b = schema.emptyRoot();
  assert.notEqual(a, b);
  a.players.x = { id: 'x' };
  a.settings.defaults.blinds.push({ sb: 1, bb: 2 });
  a.settings.defaults.buyInCents = 1;
  assert.deepEqual(b.players, {});
  assert.equal(b.settings.defaults.blinds.length, 12);
  assert.equal(b.settings.defaults.buyInCents, 2000);
});

test('R8 emptyRoot is valid, JSON-safe, and survives a JSON round trip unchanged', () => {
  const root = schema.emptyRoot();
  assert.equal(schema.validateRoot(root).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(root)), root);
});

test('R8 validateRoot accepts roots built by real actions: night in progress and night closed', () => {
  const open = openRoot();
  const closed = closedRoot();
  const a = schema.validateRoot(open);
  const b = schema.validateRoot(closed);
  assert.equal(a.ok, true, `open night root rejected: ${JSON.stringify(a)}`);
  assert.equal(b.ok, true, `closed night root rejected: ${JSON.stringify(b)}`);
  assert.equal(schema.validateRoot(fx.clone(open)).ok, true, 'a JSON copy of an open root is still valid');
  assert.equal(schema.validateRoot(fx.clone(closed)).ok, true, 'a JSON copy of a closed root is still valid');
});

test('Edge: reload with a corrupt saved night: validateRoot says not ok for each kind of corruption', () => {
  const closedCases = [
    ['schema is 2', (r) => { r.schema = 2; }],
    ['schema is missing', (r) => { delete r.schema; }],
    ['rev is negative', (r) => { r.rev = -1; }],
    ['rev is a fraction', (r) => { r.rev = 1.5; }],
    ['players is a list', (r) => { r.players = []; }],
    ['nights is null', (r) => { r.nights = null; }],
    ['openNightId points at a night that does not exist', (r) => { r.openNightId = 'ghost'; }],
    ['a closed night is still the open night', (r) => { r.openNightId = 'n1'; }],
    ['buy-in is a float', (r) => { r.nights.n1.rules.buyInCents = 20.5; }],
    ['buy-in is text', (r) => { r.nights.n1.rules.buyInCents = '2000'; }],
    ['starting chips is zero', (r) => { r.nights.n1.rules.startingChips = 0; }],
    ['blind table is empty', (r) => { r.nights.n1.rules.blinds = []; }],
    ['night status is unknown', (r) => { r.nights.n1.status = 'paused'; }],
    ['closed night has no close record', (r) => { r.nights.n1.close = null; }],
    ['close payouts do not add up to the pot', (r) => { r.nights.n1.close.payouts.A += 100; }],
    ['a close payout is a fraction', (r) => { r.nights.n1.close.payouts.A = 7800.5; r.nights.n1.close.payouts.C = 4199.5; }],
    ['entry kind is unknown', (r) => { r.nights.n1.entries[0].kind = 'gift'; }],
    ['entry belongs to a player that does not exist', (r) => { r.nights.n1.entries[0].playerId = 'ghost'; }],
    ['entries is not a list', (r) => { r.nights.n1.entries = {}; }],
    ['bust line belongs to a player that does not exist', (r) => { r.nights.n1.busts[0].playerId = 'ghost'; }],
    ['chip line delta is a fraction', (r) => { r.nights.n1.chipAdjusts[0].delta = 12.5; }],
    ['clock level is beyond the blind table', (r) => { r.nights.n1.clock.levelIndex = 99; }],
    ['clock time left is negative', (r) => { r.nights.n1.clock.remainingMs = -1; }],
  ];
  const openCases = [
    ['an open night carries a close record', (r) => { r.nights.n1.close = { mode: 'finishing', payouts: {}, placements: [], chipOverride: null, at: 1 }; }],
    ['an open night has a closedAt', (r) => { r.nights.n1.closedAt = 5; }],
    ['night key and night id differ', (r) => { r.nights.n1.id = 'other'; }],
  ];
  const failures = [];
  const check = (base, [name, mutate]) => {
    const bad = fx.clone(base);
    mutate(bad);
    let verdict;
    try {
      verdict = schema.validateRoot(bad);
    } catch (e) {
      failures.push(`${name}: validateRoot threw ${e.message}`);
      return;
    }
    if (!verdict || verdict.ok !== false) failures.push(`${name}: not rejected`);
  };
  const closed = closedRoot();
  const open = openRoot();
  closedCases.forEach((c) => check(closed, c));
  openCases.forEach((c) => check(open, c));
  assert.deepEqual(failures, [], 'every corruption must be detected');
});

test('Edge: reload with a corrupt saved night: things that are not roots at all are rejected without throwing', () => {
  const junk = [null, undefined, 42, 'x', '{not json', true, [], {}, { schema: 1 }, { schema: '1', players: {}, nights: {} }];
  junk.forEach((value) => {
    let verdict;
    assert.doesNotThrow(() => { verdict = schema.validateRoot(value); }, `validateRoot(${JSON.stringify(value)})`);
    assert.equal(verdict.ok, false, `validateRoot(${JSON.stringify(value)}) must not be ok`);
  });
});

test('R8 migrate returns a current-schema root as it is, valid, and leaves its input untouched', () => {
  [openRoot(), closedRoot(), schema.emptyRoot()].forEach((root) => {
    const before = snap(root);
    const result = schema.migrate(root);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.deepEqual(result.root, root);
    assert.equal(schema.validateRoot(result.root).ok, true);
    assert.equal(snap(root), before, 'migrate must not mutate its input');
  });
});

test('R8 migrate refuses unknown schema versions and things that are not roots, without throwing', () => {
  const future = Object.assign(fx.clone(schema.emptyRoot()), { schema: 2 });
  const zero = Object.assign(fx.clone(schema.emptyRoot()), { schema: 0 });
  [future, zero, null, undefined, 7, 'garbage', [], {}].forEach((value) => {
    let result;
    assert.doesNotThrow(() => { result = schema.migrate(value); }, `migrate(${JSON.stringify(value)})`);
    assert.equal(result.ok, false, `migrate(${JSON.stringify(value)}) must be refused`);
    assert.ok(result.error, 'a refusal carries an error value');
  });
});

test('Edge: a player with no photo is a valid player, and the root never carries photo data', () => {
  const root = openRoot();
  const text = JSON.stringify(root);
  assert.ok(!/data:image|base64|\.jpe?g/i.test(text), 'photos live under pn.photo.<playerId>, not in the root');
  fx.EX1.players.forEach((p) => {
    assert.ok(root.players[p], `player ${p} exists`);
    assert.equal(typeof root.players[p].name, 'string');
  });
  assert.equal(schema.validateRoot(root).ok, true, 'a root whose players have no photo is valid');
});

test('R8 every number inside the nights of a real root is an integer (money, chips, ms)', () => {
  fx.assertAllIntegers(openRoot().nights, 'open nights');
  fx.assertAllIntegers(closedRoot().nights, 'closed nights');
});
