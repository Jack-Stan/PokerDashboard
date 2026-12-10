'use strict';

/*
 * roisin-extra.test.js: RÓISÍN's own tests for what she added on top of the note and EOGHAN's spec (B2a and B2b).
 * EOGHAN's files are untouched. Everything here is fake data (players A to G, invented names).
 *
 * What is covered, and where the intent comes from:
 *  1. Four of EOGHAN's night tests were green in B2a only because CLOSE_NIGHT answered NOT_BUILT. Each now has a
 *     partner here that proves the refusal comes from the close check (code CLOSE_BLOCKED, the note's wording) and,
 *     as a control, that the very same night closes once the one bad thing is put right.
 *  2. CLOCK_RESTORE, the re-seating rule, NO_CHANGE, the limits, busts[].adjustId, rev, the derive extras, formatEuro:
 *     the additions listed under "Contract changes (RÓISÍN, B2a and B2b)" in the project note.
 *  3. CLOSE_NIGHT and ERASE_ALL details, payouts, settle, season and lock extras, the browser load order, and one
 *     seeded run that pushes random nights through propose, close, settle and season together.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const night = require('../src/core/night.js');
const schema = require('../src/core/schema.js');
const blinds = require('../src/core/blinds.js');
const money = require('../src/core/money.js');
const payouts = require('../src/core/payouts.js');
const settle = require('../src/core/settle.js');
const season = require('../src/core/season.js');
const lock = require('../src/core/lock.js');
const fx = require('./fixtures/worked-examples.js');

const { T0, SEC, MIN, HOUR, NOW } = fx;
const { LIMITS } = schema;
const NIGHT = 'n1';
const apply = night.applyAction;
const empty = () => schema.emptyRoot();
const snap = (x) => JSON.stringify(x);
const nightOf = (root, id) => root.nights[id || NIGHT];
const derive = (root, now) => night.derive(root, NIGHT, now === undefined ? NOW : now);
const sum = (map) => Object.keys(map).reduce((total, k) => total + map[k], 0);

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

/** Expects a refusal with this code, an unchanged root and a non-empty message. Returns the error. */
function refusedWith(root, a, code, label) {
  const before = snap(root);
  const result = apply(root, a);
  assert.equal(result.ok, false, `${label}: must be refused`);
  assert.equal(result.error.code, code, `${label}: code (message: ${result.error.message})`);
  assert.ok(typeof result.error.message === 'string' && result.error.message.length > 0, `${label}: has a message`);
  assert.equal(snap(root), before, `${label}: a refusal must not change the root`);
  return result.error;
}

function accepted(root, a, label) {
  const result = apply(root, a);
  assert.equal(result.ok, true, `${label}: ${JSON.stringify(result.error)}`);
  return result.root;
}

const close = (mode, payoutMap, override) => fx.action('CLOSE_NIGHT', { mode, payouts: payoutMap, override: override === undefined ? null : override });

function example1Root() {
  const s = new fx.Script();
  fx.playExample1(s);
  return s.run(apply, empty());
}

function example2Root(finalChips) {
  const s = new fx.Script();
  fx.playExample2(s, finalChips ? { finalChips } : undefined);
  return s.run(apply, empty());
}

function seated(players, over) {
  const s = new fx.Script();
  s.addPlayers(...players).start(over).seat(...players);
  return { s, root: s.run(apply, empty()) };
}

/* ================================================================== 1. the four tests that were green for the wrong reason */

test('B2b right reason (EOGHAN "payouts 1 EUR off the pot"): refused by the close check with "1.00 EUR short" / "1.00 EUR over", and the right payouts close', () => {
  const root = example1Root();
  const short = refusedWith(root, close('finishing', Object.assign({}, fx.EX1.payoutCents, { A: 7700 })), 'CLOSE_BLOCKED', 'short');
  assert.ok(short.message.includes('1.00 EUR short'), short.message);
  const over = refusedWith(root, close('finishing', Object.assign({}, fx.EX1.payoutCents, { A: 7900 })), 'CLOSE_BLOCKED', 'over');
  assert.ok(over.message.includes('1.00 EUR over'), over.message);
  const closed = accepted(root, close('finishing', fx.EX1.payoutCents), 'control: right payouts');
  assert.equal(nightOf(closed).status, 'closed');
});

test('B2b right reason (EOGHAN "D7 Example 3 refused"): the chip gap blocks with "100 chips short (0.40 EUR)"; an override or a recount lets the same night close', () => {
  const root = example2Root(fx.EX3.finalChips);
  const withEx3 = refusedWith(root, close('cashout', fx.EX3.payoutCents), 'CLOSE_BLOCKED', 'Example 3 payouts, no override');
  assert.ok(withEx3.message.includes(fx.EX3.blockedText), withEx3.message);
  const withEx2 = refusedWith(root, close('cashout', fx.EX2.payoutCents), 'CLOSE_BLOCKED', 'Example 2 payouts on the short count');
  assert.ok(withEx2.message.includes(fx.EX3.blockedText), withEx2.message);
  const overridden = accepted(root, close('cashout', fx.EX3.payoutCents, { gapChips: -100 }), 'control: override');
  assert.equal(nightOf(overridden).close.chipOverride.gapChips, -100);
  const s = new fx.Script({ start: fx.LATER + SEC });
  s.setChips('E', 796); // recount
  const recounted = s.run(apply, root);
  const clean = accepted(recounted, close('cashout', fx.EX2.payoutCents), 'control: recount, no override');
  assert.equal(nightOf(clean).close.chipOverride, null);
});

test('B2b right reason (EOGHAN "an override for a gap that is no longer the gap"): the new gap of 200 is named, and an override for 200 does close', () => {
  const s = new fx.Script({ start: fx.LATER + SEC });
  const root0 = example2Root(fx.EX3.finalChips);
  s.setChips('E', 596);
  const worse = s.run(apply, root0);
  assert.equal(derive(worse).gapChips, -200);
  const stale = refusedWith(worse, close('cashout', fx.EX3.payoutCents, { gapChips: -100 }), 'CLOSE_BLOCKED', 'stale override');
  assert.ok(stale.message.includes('200 chips short (0.80 EUR)'), stale.message);
  const right = accepted(worse, close('cashout', fx.EX3.payoutCents, { gapChips: -200 }), 'control: override for the real gap');
  assert.equal(nightOf(right).close.chipOverride.gapChips, -200);
});

test('B2b right reason (EOGHAN "unknown mode, negative payouts"): each bad field is named by the close check, and the same night closes when only that field is fixed', () => {
  const root = example1Root();
  const negative = Object.assign({}, fx.EX1.payoutCents, { A: 8000, B: -200 });
  const fraction = Object.assign({}, fx.EX1.payoutCents, { A: 7800.5, C: 4199.5 });
  const text = Object.assign({}, fx.EX1.payoutCents, { A: '7800' });
  const modeError = refusedWith(root, close('chop', fx.EX1.payoutCents), 'CLOSE_BLOCKED', 'unknown mode');
  assert.ok(modeError.message.includes('finishing order or cash-out'), modeError.message);
  refusedWith(root, fx.action('CLOSE_NIGHT', { payouts: fx.EX1.payoutCents, override: null }), 'CLOSE_BLOCKED', 'no mode');
  [['negative', negative], ['half cents', fraction], ['text', text]].forEach(([label, p]) => {
    const e = refusedWith(root, close('finishing', p), 'CLOSE_BLOCKED', label);
    assert.ok(e.message.includes('whole cents'), `${label}: ${e.message}`);
  });
  refusedWith(root, close('finishing', null), 'CLOSE_BLOCKED', 'no payouts at all');
  accepted(root, close('finishing', fx.EX1.payoutCents), 'control: the same night with a valid mode and payouts');
});

/* ================================================================== 2. CLOSE_NIGHT and ERASE_ALL in detail */

test('B2b CLOSE_NIGHT: a missing player is stored as 0, a payout for someone not in the night is refused, an undone buy-in is not in the night', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C').voidLastEntry('C');
  const root = s.run(apply, empty());
  const partial = accepted(root, close('finishing', { A: 4000 }), 'B missing from the map');
  assert.deepEqual(nightOf(partial).close.payouts, { A: 4000, B: 0 });
  const ghost = refusedWith(root, close('finishing', { A: 2000, B: 0, C: 2000 }), 'CLOSE_BLOCKED', 'C has no valid entry');
  assert.ok(ghost.message.includes('not in tonight'), ghost.message);
  refusedWith(root, close('finishing', { A: 2000, B: 2000, nobody: 0 }), 'CLOSE_BLOCKED', 'unknown id');
});

test('B2b CLOSE_NIGHT: closing stops the clock, stamps closedAt, bumps rev once, clears the open night and the closed night derives as stopped', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.at(T0 + 100 * SEC).clockStart();
  const open = s.run(apply, empty());
  const closeAt = T0 + 400 * SEC;
  const closed = accepted(open, Object.assign(close('finishing', fx.EX1.payoutCents), { at: closeAt }), 'close');
  assert.equal(closed.rev, open.rev + 1);
  assert.equal(closed.openNightId, null);
  const n = nightOf(closed);
  assert.equal(n.closedAt, closeAt);
  assert.equal(n.clock.running, false);
  assert.equal(n.clock.savedAt, closeAt);
  assert.equal(n.clock.remainingMs, fx.LEVEL_MS - 300 * SEC, 'frozen at the time left when the night closed');
  const later = derive(closed, closeAt + 50 * HOUR);
  assert.equal(later.status, 'closed');
  assert.equal(later.clock.running, false);
  assert.equal(later.clock.remainingMs, fx.LEVEL_MS - 300 * SEC, 'a closed night\'s clock does not move');
  assert.equal(schema.validateRoot(closed).ok, true);
});

test('B2b CLOSE_NIGHT: an empty night can be closed on finishing order (the way out of a night started by mistake) but not on a cash-out', () => {
  const root = new fx.Script().startDefaults().run(apply, empty());
  const e = refusedWith(root, close('cashout', {}), 'CLOSE_BLOCKED', 'cash-out of an empty night');
  assert.ok(/chips/i.test(e.message), e.message);
  const closed = accepted(root, close('finishing', {}), 'finishing order of an empty night');
  assert.deepEqual(nightOf(closed).close.placements, []);
  assert.deepEqual(season.table(closed), []);
  assert.equal(closed.openNightId, null);
});

test('B2b CLOSE_NIGHT: the override is recorded only when cash-out really needed it; finishing mode and a reconciled count record none', () => {
  const gapRoot = example2Root(fx.EX3.finalChips);
  const ownOverride = nightOf(accepted(gapRoot, close('cashout', fx.EX3.payoutCents, { gapChips: -100 }), 'needed')).close.chipOverride;
  assert.deepEqual(ownOverride, { gapChips: -100, at: fx.LATER });
  const finishing = accepted(gapRoot, close('finishing', fx.EX2.payoutCents, { gapChips: -100 }), 'finishing with a gap and an override');
  assert.equal(nightOf(finishing).close.chipOverride, null);
  const reconciled = accepted(example2Root(), close('cashout', fx.EX2.payoutCents, { gapChips: -100 }), 'reconciled, leftover override');
  assert.equal(nightOf(reconciled).close.chipOverride, null);
  const junk = refusedWith(gapRoot, close('cashout', fx.EX3.payoutCents, { gapChips: '-100' }), 'CLOSE_BLOCKED', 'override with text');
  assert.ok(junk.message.includes('100 chips short'), junk.message);
});

test('B2b ERASE_ALL: needs no open night, works on a closed season too, keeps the settings, and rev keeps counting up', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  const root0 = s.run(apply, empty());
  const withSettings = JSON.parse(JSON.stringify(root0));
  withSettings.settings.tvMarginPct = 3;
  withSettings.settings.soundOn = false;
  assert.equal(withSettings.openNightId, null, 'no night is open');
  const erased = accepted(withSettings, fx.action('ERASE_ALL', {}), 'erase with no open night');
  assert.deepEqual(erased.players, {});
  assert.deepEqual(erased.nights, {});
  assert.equal(erased.openNightId, null);
  assert.deepEqual(erased.settings, withSettings.settings, 'settings are not erased');
  assert.equal(erased.rev, withSettings.rev + 1, 'rev goes up, never back');
  assert.equal(schema.validateRoot(erased).ok, true);
  assert.deepEqual(season.table(erased), []);
});

/* ================================================================== 3. CLOCK_RESTORE */

test('B2a CLOCK_RESTORE: after a reload the clock is paused, same level, at the time left as of the last save; the gap while closed is not spent', () => {
  const s = new fx.Script();
  s.startDefaults().at(T0 + 10 * SEC).clockStart().at(T0 + 20 * SEC).clockTick();
  const saved = s.run(apply, empty());
  assert.equal(nightOf(saved).clock.running, true);
  assert.equal(nightOf(saved).clock.savedAt, T0 + 20 * SEC);
  const reopenedAt = T0 + 3 * HOUR; // the browser was closed for almost 3 hours
  const restored = accepted(saved, fx.action('CLOCK_RESTORE', {}, reopenedAt), 'restore');
  const clock = nightOf(restored).clock;
  assert.deepEqual(clock, { levelIndex: 0, running: false, remainingMs: fx.LEVEL_MS - 10 * SEC, anchorAt: reopenedAt, savedAt: reopenedAt });
  assert.equal(restored.rev, saved.rev + 1);
  const view = derive(restored, reopenedAt + 30 * MIN);
  assert.equal(view.clock.running, false);
  assert.equal(view.clock.levelIndex, 0);
  assert.equal(view.clock.remainingMs, fx.LEVEL_MS - 10 * SEC, 'still paused half an hour later');
  const resumed = accepted(restored, fx.action('CLOCK_RESUME', {}, reopenedAt + 30 * MIN), 'resume');
  assert.equal(derive(resumed, reopenedAt + 30 * MIN + 5 * SEC).clock.remainingMs, fx.LEVEL_MS - 15 * SEC);
});

test('B2a CLOCK_RESTORE: a paused clock stays as it is, and with no open night it is refused', () => {
  const s = new fx.Script();
  s.startDefaults().at(T0 + 10 * SEC).clockStart().at(T0 + 40 * SEC).clockPause();
  const paused = s.run(apply, empty());
  const restored = accepted(paused, fx.action('CLOCK_RESTORE', {}, T0 + HOUR), 'restore a paused clock');
  assert.equal(nightOf(restored).clock.remainingMs, nightOf(paused).clock.remainingMs);
  assert.equal(nightOf(restored).clock.running, false);
  refusedWith(empty(), fx.action('CLOCK_RESTORE', {}), 'NO_OPEN_NIGHT', 'no night');
});

/* ================================================================== 4. re-seating, NO_CHANGE, busts[].adjustId, rev */

test('B2a re-seating: a player whose only buy-in was undone can be seated again and joins at the end; a player already in cannot', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B').start().seat('A', 'B').voidLastEntry('B').voidLastEntry('A');
  s.seat('B', 'A'); // B first this time
  const root = s.run(apply, empty());
  assert.deepEqual(nightOf(root).seats, ['B', 'A'], 'join order follows the second seating, no repeats');
  const d = derive(root);
  assert.equal(fx.row(d, 'B').joinIndex, 0);
  assert.equal(fx.row(d, 'A').joinIndex, 1);
  assert.equal(nightOf(root).entries.length, 4, 'the undone buy-ins stay in the ledger');
  assert.equal(d.entryCount, 2);
  const e = refusedWith(root, fx.action('SEAT_PLAYER', { id: 'zz1', playerId: 'A' }), 'ALREADY_IN_NIGHT', 'second seat');
  assert.ok(/rebuy/i.test(e.message), 'the message points at the rebuy');
});

test('B2a re-seating: a player who busted can rebuy and is back in with the starting chips (R5)', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B').start().seat('A', 'B').bust('A').adjust('B', 5000).rebuy('A'); // B won A's 5,000
  const d = derive(s.run(apply, empty()));
  assert.equal(fx.row(d, 'A').status, 'in');
  assert.equal(fx.row(d, 'A').chips, 5000);
  assert.equal(fx.row(d, 'A').entries, 2);
  assert.equal(d.entryCount, 3);
  assert.equal(d.expectedChips, 15000);
  assert.equal(d.countedChips, 15000);
  assert.equal(d.gapChips, 0);
});

test('B2a NO_CHANGE: typing the chip count a player already has is refused and changes nothing, rev included', () => {
  const { root } = seated(['A', 'B']);
  const e = refusedWith(root, fx.action('SET_CHIPS', { id: 'c1', playerId: 'A', chips: 5000 }), 'NO_CHANGE', 'same chips');
  assert.ok(e.message.includes('5,000'), e.message);
  const after = accepted(root, fx.action('SET_CHIPS', { id: 'c2', playerId: 'A', chips: 5001 }), 'a real change');
  assert.equal(fx.row(derive(after), 'A').chips, 5001);
});

test('B2a busts[].adjustId: the bust points at the chip line it made; an omitted adjustId is invented, and undoing the bust undoes that line', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B').start().seat('A', 'B').adjust('A', 700);
  const root = s.run(apply, empty());
  const given = accepted(root, fx.action('BUST', { id: 'b1', adjustId: 'chipline-1', playerId: 'A' }), 'bust with adjustId');
  const line = nightOf(given).busts[0];
  assert.equal(line.adjustId, 'chipline-1');
  const chipLine = nightOf(given).chipAdjusts.find((x) => x.id === 'chipline-1');
  assert.deepEqual(pickFields(chipLine, ['playerId', 'delta', 'reason', 'voidedAt']), { playerId: 'A', delta: -5700, reason: 'bust', voidedAt: null });
  const invented = accepted(root, fx.action('BUST', { id: 'b2', playerId: 'A' }), 'bust without adjustId');
  const made = nightOf(invented).busts[0].adjustId;
  assert.equal(typeof made, 'string');
  assert.ok(nightOf(invented).chipAdjusts.some((x) => x.id === made && x.reason === 'bust'));
  const undone = accepted(invented, fx.action('VOID_BUST', { bustId: 'b2' }), 'undo the bust');
  assert.equal(fx.row(derive(undone), 'A').chips, 5700, 'the chips come back');
  assert.equal(fx.row(derive(undone), 'A').status, 'in');
  refusedWith(given, fx.action('BUST', { id: 'b3', adjustId: 'chipline-1', playerId: 'B' }), 'DUPLICATE_ID', 'chip line id reused');
});

function pickFields(obj, fields) {
  return fx.pick(obj, fields);
}

test('B2a rev: every accepted action adds exactly 1, a refused one adds nothing, and the old root keeps its rev', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B').start().seat('A', 'B').adjust('A', 100).clockStart().clockTick();
  let root = empty();
  assert.equal(root.rev, 0);
  s.take().forEach((a, i) => {
    const before = root.rev;
    const result = apply(root, a);
    assert.equal(result.ok, true, `step ${i}`);
    assert.equal(result.root.rev, before + 1, `step ${i}: ${a.type}`);
    assert.equal(root.rev, before, `step ${i}: the old root is not touched`);
    root = result.root;
  });
  const failed = apply(root, fx.action('SET_CHIPS', { id: 'x', playerId: 'A', chips: -5 }));
  assert.equal(failed.ok, false);
  assert.equal(root.rev, 8, 'two players, a night, two seats, a chip step, a start and a tick are eight actions');
});

/* ================================================================== 5. limits */

test('B2a limits: names up to 40 letters, ids up to 64 characters and never __proto__', () => {
  const root = empty();
  accepted(root, fx.action('ADD_PLAYER', { id: 'p1', name: 'x'.repeat(LIMITS.maxNameLength) }), '40 letters');
  refusedWith(root, fx.action('ADD_PLAYER', { id: 'p1', name: 'x'.repeat(LIMITS.maxNameLength + 1) }), 'NAME_TOO_LONG', '41 letters');
  accepted(root, fx.action('ADD_PLAYER', { id: 'i'.repeat(LIMITS.maxIdLength), name: 'Ann' }), '64 characters');
  refusedWith(root, fx.action('ADD_PLAYER', { id: 'i'.repeat(LIMITS.maxIdLength + 1), name: 'Ann' }), 'BAD_ID', '65 characters');
  refusedWith(root, fx.action('ADD_PLAYER', { id: '__proto__', name: 'Ann' }), 'BAD_ID', '__proto__');
});

test('B2a limits: chips stop at the maximum per player, for a typed count and for a tap step', () => {
  const { root } = seated(['A']);
  const atMax = accepted(root, fx.action('SET_CHIPS', { id: 'c1', playerId: 'A', chips: LIMITS.maxChips }), 'exactly the maximum');
  assert.equal(fx.row(derive(atMax), 'A').chips, LIMITS.maxChips);
  refusedWith(root, fx.action('SET_CHIPS', { id: 'c2', playerId: 'A', chips: LIMITS.maxChips + 1 }), 'BAD_NUMBER', 'typed over the maximum');
  refusedWith(root, fx.action('ADJUST_CHIPS', { id: 'c3', playerId: 'A', delta: LIMITS.maxChips }), 'TOO_MANY_CHIPS', 'a step that would pass the maximum');
  refusedWith(root, fx.action('ADJUST_CHIPS', { id: 'c4', playerId: 'A', delta: LIMITS.maxChips + 1 }), 'BAD_NUMBER', 'a step bigger than the maximum');
  refusedWith(root, fx.action('ADJUST_CHIPS', { id: 'c5', playerId: 'A', delta: 0 }), 'BAD_NUMBER', 'a step of 0');
});

test('B2a limits: night rules at the edge are accepted and one step past are refused (buy-in, starting chips, level length, blind levels)', () => {
  const start = (over) => fx.action('START_NIGHT', { id: 'nx', rules: fx.rules(over) });
  accepted(empty(), start({ buyInCents: LIMITS.maxBuyInCents }), 'max buy-in');
  refusedWith(empty(), start({ buyInCents: LIMITS.maxBuyInCents + 1 }), 'BAD_RULES', 'buy-in over');
  refusedWith(empty(), start({ buyInCents: 0 }), 'BAD_RULES', 'buy-in 0');
  refusedWith(empty(), start({ buyInCents: 2000.5 }), 'BAD_RULES', 'buy-in half cent');
  accepted(empty(), start({ startingChips: LIMITS.maxStartingChips }), 'max starting chips');
  refusedWith(empty(), start({ startingChips: LIMITS.maxStartingChips + 1 }), 'BAD_RULES', 'starting chips over');
  accepted(empty(), start({ levelMs: LIMITS.maxLevelMs }), 'a level of 24 hours');
  refusedWith(empty(), start({ levelMs: LIMITS.maxLevelMs + 1 }), 'BAD_RULES', 'level over 24 hours');
  const level = (n) => Array.from({ length: n }, (_, i) => ({ sb: i + 1, bb: 2 * (i + 1) }));
  accepted(empty(), start({ blinds: level(LIMITS.maxBlindLevels) }), '100 blind levels');
  refusedWith(empty(), start({ blinds: level(LIMITS.maxBlindLevels + 1) }), 'BAD_RULES', '101 blind levels');
  refusedWith(empty(), start({ blinds: [] }), 'BAD_RULES', 'no blind levels');
});

/* ================================================================== 6. derive extras and formatEuro */

test('B2a derive extras: names and initials, join order, rebuys, counts, level numbers, the chip value line and the gap warning', () => {
  const s = new fx.Script();
  s.addPlayer('A', 'Ann Murphy').addPlayer('B', 'Bob').addPlayer('C', 'Cora Lee Byrne').start().seat('A', 'B', 'C').rebuy('B').bust('C').setChips('A', 9900);
  const d = derive(s.run(apply, empty()));
  const a = fx.row(d, 'A');
  assert.equal(a.name, 'Ann Murphy');
  assert.equal(a.initials, 'AM');
  assert.equal(fx.row(d, 'B').initials, 'BO', 'one word: its first two letters');
  assert.equal(fx.row(d, 'C').initials, 'CB', 'first and last word');
  assert.deepEqual(d.rows.map((r) => r.joinIndex).sort(), [0, 1, 2]);
  assert.equal(fx.row(d, 'B').rebuys, 1);
  assert.equal(fx.row(d, 'B').entries, 2);
  assert.equal(d.playerCount, 3);
  assert.equal(d.inCount, 2);
  assert.equal(d.outCount, 1);
  assert.equal(d.clock.levelNumber, 1);
  assert.equal(d.clock.levelCount, 12);
  assert.equal(d.chipValueText, '5,000 chips = 20.00 EUR');
  // expected 20,000, counted 9,900 + 10,000 + 0 = 19,900
  assert.equal(d.gapChips, -100);
  assert.deepEqual(d.warnings, [{ code: 'CHIP_GAP', message: '100 chips short (0.40 EUR)' }]);
});

test('B2a derive extras: the ledger lists every entry, bust and chip change in time order, undone ones flagged and kept', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B').start().seat('A', 'B').rebuy('A').voidLastEntry('A').adjust('B', 250).bust('B');
  const d = derive(s.run(apply, empty()));
  assert.deepEqual(d.ledger.map((l) => l.type), ['buyin', 'buyin', 'rebuy', 'chips', 'bust']);
  assert.deepEqual(d.ledger.map((l) => l.voided), [false, false, true, false, false]);
  const undone = d.ledger.find((l) => l.type === 'rebuy');
  assert.equal(undone.name, 'A');
  assert.equal(undone.cents, 2000);
  assert.equal(undone.chips, 5000);
  assert.equal(typeof undone.voidedAt, 'number');
  const bust = d.ledger.find((l) => l.type === 'bust');
  assert.equal(bust.chips, -5250, 'a bust line shows the chips it took away');
  fx.assertAllIntegers(d, 'derive');
  assert.deepEqual(d.ledger.map((l) => l.at), d.ledger.map((l) => l.at).sort((x, y) => x - y));
});

test('B2a formatEuro: thousands grouped, a minus sign, "-0.40 EUR", and a non-number reads "? EUR" instead of throwing', () => {
  assert.equal(money.formatEuro(2000), '20.00 EUR');
  assert.equal(money.formatEuro(123450), '1,234.50 EUR');
  assert.equal(money.formatEuro(-40), '-0.40 EUR');
  assert.equal(money.formatEuro(5), '0.05 EUR');
  assert.equal(money.formatEuro(0), '0.00 EUR');
  [NaN, Infinity, undefined, null, '20'].forEach((bad) => assert.equal(money.formatEuro(bad), '? EUR', String(bad)));
  assert.equal(money.formatChips(1234567), '1,234,567');
  assert.equal(money.formatChips(-100), '-100');
});

/* ================================================================== 7. payouts extras */

test('B2b payouts: mulDivFloor is exact where chips x pot passes 2^53 (checked against BigInt, 2,000 seeded cases)', () => {
  const rng = mulberry32(99);
  const big = (limit) => Math.floor(rng() * limit);
  let passed2to53 = 0;
  for (let i = 0; i < 2000; i += 1) {
    const c = 1 + big(2 ** 31);
    const a = big(c + 1); // a part of the total, never more than all of it
    const b = big(2 ** 22) * 2 ** 21 + big(2 ** 21); // up to 2^43 with random low bits too
    if (a * b > Number.MAX_SAFE_INTEGER) passed2to53 += 1;
    const want = Number((BigInt(a) * BigInt(b)) / BigInt(c));
    assert.equal(payouts.mulDivFloor(a, b, c), want, `${a} x ${b} / ${c}`);
  }
  assert.ok(passed2to53 > 500, `the sample must really pass 2^53 (${passed2to53} did)`);
  assert.equal(payouts.mulDivFloor(0, 5, 3), 0);
  assert.equal(payouts.mulDivFloor(7, 0, 3), 0);
  assert.equal(payouts.mulDivFloor(30000, 12000, 30000), 12000, 'one player holding everything gets the whole pot');
});

test('B2b payouts: chipsToCents rounds half away from zero for display and never gives -0', () => {
  const rules = { buyInCents: 2000, startingChips: 5000 };
  assert.equal(payouts.chipsToCents(-100, rules), -40);
  assert.equal(payouts.chipsToCents(100, rules), 40);
  assert.equal(payouts.chipsToCents(1, rules), 0);
  assert.ok(Object.is(payouts.chipsToCents(-1, rules), 0), '-1 chip is 0 cents, not -0');
  assert.equal(payouts.chipsToCents(5, rules), 2, '5 chips = 2.00 cents');
  assert.equal(payouts.chipsToCents(4, rules), 2, '4 chips = 1.6 cents rounds to 2');
  assert.equal(payouts.chipsToCents(1.5, rules), 0, 'not whole chips: 0, not a guess');
  assert.equal(payouts.chipsToCents(10, null), 0);
  const { s, root } = seated(['A', 'B']);
  s.setChips('A', 4999);
  const d = night.derive(s.run(apply, root), NIGHT, NOW);
  assert.equal(d.gapChips, -1);
  assert.ok(Object.is(d.gapCents, 0), 'a gap of one chip shows as 0 cents (and not -0)');
});

test('B2b payouts: structureFor gives a fresh array and reads anything odd as winner takes all', () => {
  const one = payouts.structureFor(5);
  one.push(1);
  assert.deepEqual(payouts.structureFor(5), [65, 35], 'the caller cannot change the answer');
  [NaN, -3, 0, 2.5, '7', null, undefined, Infinity].forEach((bad) => assert.deepEqual(payouts.structureFor(bad), [100], String(bad)));
});

test('B2b payouts: proposeFinishing reports the whole-euro remainder and who got it; proposeCashOut explains the cent in words', () => {
  const s = new fx.Script();
  s.addPlayers(...fx.WHOLE_EURO.players).start({ buyInCents: 1500 }).seat(...fx.WHOLE_EURO.players).bust('E').bust('D').bust('C').adjust('A', 2500).adjust('B', -2500);
  const finishing = payouts.proposeFinishing(night.derive(s.run(apply, empty()), NIGHT, NOW));
  assert.equal(finishing.ok, true);
  assert.equal(finishing.remainderCents, 100);
  assert.equal(finishing.remainderTo, 'A');
  assert.deepEqual(finishing.structure, [65, 35]);
  const cash = payouts.proposeCashOut(night.derive(example2Root(), NIGHT, NOW));
  assert.equal(cash.chipLeader, 'A');
  assert.equal(cash.leftoverCents, 1);
  assert.ok(cash.ruleText.includes('1 cent') && cash.ruleText.includes('A'), cash.ruleText);
  const exact = payouts.proposeCashOut(night.derive(example2Root(fx.CHIP_VALUE_EXACT.finalChips), NIGHT, NOW));
  assert.equal(exact.leftoverTo, null);
  assert.ok(/no cents/i.test(exact.ruleText), exact.ruleText);
});

test('B2b payouts: with nobody holding chips proposeCashOut says so (ok false, NO_CHIPS) and hands back a complete map of zeros', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B').start().seat('A', 'B').setChips('A', 0).setChips('B', 0);
  const result = payouts.proposeCashOut(night.derive(s.run(apply, empty()), NIGHT, NOW));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'NO_CHIPS');
  assert.deepEqual(result.payouts, { A: 0, B: 0 });
});

test('B2b payouts: unreadable input never throws and never says yes', () => {
  [null, undefined, 5, 'x', [], {}, { rows: 'no' }, { rows: [], potCents: 1.5 }, { rows: [{ playerId: 'A', chips: -1 }], potCents: 0, expectedChips: 0 }].forEach((bad) => {
    assert.doesNotThrow(() => {
      assert.equal(payouts.proposeFinishing(bad).ok, false);
      assert.equal(payouts.proposeCashOut(bad).ok, false);
      assert.equal(payouts.reconcileChips(bad).ok, false);
      const verdict = payouts.checkClose(bad, 'finishing', {}, null);
      assert.equal(verdict.canClose, false);
      assert.ok(verdict.blockers.length >= 1);
    }, JSON.stringify(bad));
  });
});

test('B2b payouts: checkClose blockers are { code, message } and the close screen gets the totals it needs', () => {
  const d = night.derive(example2Root(fx.EX3.finalChips), NIGHT, NOW);
  const verdict = payouts.checkClose(d, 'cashout', Object.assign({}, fx.EX3.payoutCents, { B: 3753 }), null);
  assert.deepEqual(verdict.blockers.map((b) => b.code).sort(), ['CHIP_GAP', 'PAYOUTS_SHORT']);
  verdict.blockers.forEach((b) => assert.equal(typeof b.message, 'string'));
  assert.equal(verdict.potCents, 12000);
  assert.equal(verdict.payoutTotalCents, 11900);
  assert.equal(verdict.differenceCents, -100);
  assert.equal(verdict.gapChips, -100);
  assert.equal(verdict.gapCents, -40);
  assert.equal(verdict.overrideApplies, false);
  const excused = payouts.checkClose(d, 'cashout', fx.EX3.payoutCents, { gapChips: -100 });
  assert.equal(excused.overrideApplies, true);
  assert.equal(excused.canClose, true);
  const noNeed = payouts.checkClose(night.derive(example2Root(), NIGHT, NOW), 'cashout', fx.EX2.payoutCents, { gapChips: -100 });
  assert.equal(noNeed.overrideApplies, false, 'an override that is not needed is not applied');
});

test('B2b payouts: a payout for a player who is not in the night is blocked, and a missing player counts as 0', () => {
  const d = night.derive(example1Root(), NIGHT, NOW);
  const withGhost = payouts.checkClose(d, 'finishing', Object.assign({}, fx.EX1.payoutCents, { ghost: 0 }), null);
  assert.equal(withGhost.canClose, false);
  assert.deepEqual(withGhost.blockers.map((b) => b.code), ['UNKNOWN_PAYOUT_PLAYER']);
  const missing = payouts.checkClose(d, 'finishing', { A: 7800, C: 4200 }, null);
  assert.equal(missing.canClose, true, 'B, D and E are simply paid nothing');
});

/* ================================================================== 8. settle, season, lock extras */

test('B2b settle: the same nets in a different key order give the same lines; unreadable nets give nothing', () => {
  const one = { A: 5800, B: -4000, C: 2200, D: -2000, E: -2000 };
  const two = { E: -2000, D: -2000, C: 2200, B: -4000, A: 5800 };
  assert.deepEqual(settle.lines(one), settle.lines(two));
  assert.deepEqual(settle.lines({ A: 100 }), [], 'nets that do not add up to 0 cannot be settled');
  assert.deepEqual(settle.lines({ A: 0.5, B: -0.5 }), []);
  assert.deepEqual(settle.lines({ A: '100', B: -100 }), []);
  assert.deepEqual(settle.lines(null), []);
  assert.deepEqual(settle.lines([]), []);
  assert.deepEqual(settle.nets(null, {}), {});
  assert.deepEqual(settle.nets(night.derive(example1Root(), NIGHT, NOW), null), {});
  assert.deepEqual(settle.nets(night.derive(example1Root(), NIGHT, NOW), { A: 7800.5 }), {}, 'half a cent is not a payout');
  assert.deepEqual(settle.nets(night.derive(example1Root(), NIGHT, NOW), { A: -5 }), {});
});

test('B2b settle: 20 players with a payout for every one are settled with nets conserved (greedy fallback path through real nights)', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `P${String(i).padStart(2, '0')}`);
  const s = new fx.Script();
  s.addPlayers(...ids).start().seat(...ids);
  const d = night.derive(s.run(apply, empty()), NIGHT, NOW);
  assert.equal(d.potCents, 40000);
  const pay = {};
  ids.forEach((id, i) => { pay[id] = i < 10 ? 100 * (i + 1) * 2 : 0; });
  pay.P19 += 40000 - sum(pay);
  const n = settle.nets(d, pay);
  assert.equal(sum(n), 0);
  const lines = settle.lines(n);
  const left = Object.assign({}, n);
  lines.forEach((l) => { left[l.from] += l.cents; left[l.to] -= l.cents; });
  Object.keys(left).forEach((p) => assert.equal(left[p], 0, p));
  assert.ok(lines.length <= ids.length - 1);
});

test('B2b season: the row carries the current name, a net tie falls back to wins and then to the name, and it reads the same every time', () => {
  const s = new fx.Script();
  s.addPlayer('p1', 'Zed').addPlayer('p2', 'amy').addPlayer('p3', 'Bea');
  s.start().seat('p1', 'p2', 'p3').close('finishing', { p1: 0, p2: 0, p3: 6000 });
  const root = s.run(apply, empty());
  const rows = season.table(root);
  assert.deepEqual(rows.map((r) => r.name), ['Bea', 'amy', 'Zed'], 'Bea +40.00; amy and Zed both -20.00 with no wins, so by name, case ignored');
  const renamed = accepted(root, fx.action('RENAME_PLAYER', { playerId: 'p1', name: 'Aaron' }), 'rename');
  assert.deepEqual(season.table(renamed).map((r) => r.name), ['Bea', 'Aaron', 'amy']);
  assert.deepEqual(season.table(root), season.table(root));
});

test('B2b season: unreadable roots give an empty table, and a night that is not closed or has no close record is skipped', () => {
  [null, undefined, 4, 'x', [], {}, { nights: null }, { nights: { n1: null } }, { nights: { n1: { status: 'closed' } } }].forEach((bad) => {
    assert.doesNotThrow(() => assert.deepEqual(season.table(bad), []), JSON.stringify(bad));
  });
});

test('B2b lock: 90 seconds is the line between foreign and free, a record dated in the future counts as fresh, bad arguments are free', () => {
  assert.equal(lock.LOCK_STALE_MS, 90 * SEC);
  const rec = (age) => ({ tabId: 'tab-2', at: T0 - age });
  assert.equal(lock.decide(rec(lock.LOCK_STALE_MS - 1), 'tab-1', T0), 'foreign');
  assert.equal(lock.decide(rec(lock.LOCK_STALE_MS), 'tab-1', T0), 'free');
  assert.equal(lock.decide(rec(-5 * SEC), 'tab-1', T0), 'foreign', 'a clock a few seconds out of step is not a dead tab');
  assert.equal(lock.decide({ tabId: 'tab-2', at: T0 }, '', T0), 'free');
  assert.equal(lock.decide({ tabId: 'tab-2', at: T0 }, null, T0), 'free');
  assert.equal(lock.decide({ tabId: 'tab-2', at: T0 }, 'tab-1', NaN), 'free');
  assert.equal(lock.decide({ tabId: 'tab-2', at: T0 }, 'tab-1', undefined), 'free');
});

/* ================================================================== 9. browser load order */

test('B2b browser load order: money, blinds, schema, payouts, night, settle, season, lock load cleanly in exactly that order, one pass, no CommonJS', () => {
  const order = ['money', 'blinds', 'schema', 'payouts', 'night', 'settle', 'season', 'lock'];
  const sandbox = {};
  vm.createContext(sandbox);
  order.forEach((name) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${name}.js`), 'utf8');
    assert.doesNotThrow(() => vm.runInContext(src, sandbox, { filename: `${name}.js`, timeout: 2000 }), `${name}.js must load after the ones before it`);
    assert.equal(typeof sandbox.PN[name], 'object', `PN.${name} is registered`);
  });
  assert.equal(typeof sandbox.PN.night.applyAction, 'function');
  assert.equal(typeof sandbox.PN.payouts.checkClose, 'function');
  // night.js must refuse to load before payouts.js (the declared dependency), with a message that names it
  const early = {};
  vm.createContext(early);
  ['money', 'blinds', 'schema'].forEach((name) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${name}.js`), 'utf8'), early));
  assert.throws(() => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'night.js'), 'utf8'), early), /payouts\.js/);
});

test('B2b browser mode runs a whole night to a close and a season row (the vm copy and the Node copy agree)', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  ['money', 'blinds', 'schema', 'payouts', 'night', 'settle', 'season', 'lock'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${name}.js`), 'utf8'), sandbox);
  });
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  const actions = JSON.parse(JSON.stringify(s.take()));
  let root = JSON.parse(JSON.stringify(empty()));
  let nodeRoot = empty();
  actions.forEach((a) => {
    const r = sandbox.PN.night.applyAction(root, a);
    assert.equal(r.ok, true, JSON.stringify(r.error));
    root = JSON.parse(JSON.stringify(r.root));
    nodeRoot = apply(nodeRoot, a).root;
  });
  assert.deepEqual(root, JSON.parse(JSON.stringify(nodeRoot)));
  const rows = sandbox.PN.season.table(root);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].playerId, 'A');
  assert.equal(rows[0].netCents, 5800);
});

/* ================================================================== 10. everything together, seeded */

test('B2b seeded run: 150 random nights pushed through propose, close, settle and season keep every cent (pot in = payouts out, nets and season nets add to 0)', () => {
  const rng = mulberry32(20261211);
  const letters = 'ABCDEFGH';
  let closedFinishing = 0;
  let closedClean = 0;
  let closedOverride = 0;
  let refusedWithoutOverride = 0;
  let root = empty();
  let totalPots = 0;
  for (let i = 0; i < 150; i += 1) {
    const n = 2 + Math.floor(rng() * 7);
    const ids = letters.slice(0, n).split('');
    const nightId = `night${i}`;
    const s = new fx.Script({ nightId, start: T0 + i * 10 * HOUR });
    if (i === 0) s.addPlayers(...letters.split('')); // everyone who may ever play, once
    s.start({ buyInCents: [1000, 1500, 2000, 2500][Math.floor(rng() * 4)] }).seat(...ids);
    ids.forEach((p) => { if (rng() < 0.25) s.rebuy(p); });
    const mode = rng() < 0.5 ? 'finishing' : 'cashout';
    if (mode === 'finishing') {
      const bustCount = Math.floor(rng() * n);
      const pool = ids.slice();
      for (let k = 0; k < bustCount; k += 1) s.bust(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    } else {
      // type a final count that is right half of the time
      const probe = s.run(apply, root);
      const d0 = night.derive(probe, nightId, NOW);
      const target = rng() < 0.5 ? d0.expectedChips : d0.expectedChips + (rng() < 0.5 ? -1 : 1) * (1 + Math.floor(rng() * 400));
      const weights = d0.rows.map(() => 0.1 + rng());
      const w = weights.reduce((x, y) => x + y, 0);
      const stacks = weights.map((x) => Math.floor((target * x) / w));
      stacks[0] += target - stacks.reduce((x, y) => x + y, 0);
      d0.rows.forEach((r, k) => { if (stacks[k] !== r.chips) s.setChips(r.playerId, stacks[k]); });
      root = probe;
    }
    root = s.run(apply, root);
    const d = night.derive(root, nightId, NOW);
    const proposal = mode === 'finishing' ? payouts.proposeFinishing(d) : payouts.proposeCashOut(d);
    assert.equal(proposal.ok, true, `night ${i}: ${JSON.stringify(proposal.error)}`);
    assert.equal(sum(proposal.payouts), d.potCents, `night ${i}: the proposal pays out exactly the pot`);
    const gap = d.gapChips;
    let override = null;
    if (mode === 'cashout' && gap !== 0) {
      refusedWith(root, fx.action('CLOSE_NIGHT', { mode, payouts: proposal.payouts, override: null }, T0 + i * 10 * HOUR + 9 * HOUR), 'CLOSE_BLOCKED', `night ${i}: gap ${gap} without an override`);
      refusedWithoutOverride += 1;
      override = { gapChips: gap };
    }
    const at = T0 + i * 10 * HOUR + 9 * HOUR;
    root = accepted(root, fx.action('CLOSE_NIGHT', { mode, payouts: proposal.payouts, override }, at), `night ${i} close`);
    const closed = nightOf(root, nightId);
    assert.equal(sum(closed.close.payouts), d.potCents);
    assert.deepEqual(closed.close.chipOverride, override ? { gapChips: gap, at } : null, `night ${i}: the override is recorded exactly when it was needed`);
    if (mode === 'finishing') closedFinishing += 1; else if (override) closedOverride += 1; else closedClean += 1;
    totalPots += d.potCents;

    const nets = settle.nets(night.derive(root, nightId, NOW), closed.close.payouts);
    assert.equal(sum(nets), 0, `night ${i}: nets add to 0`);
    const lines = settle.lines(nets);
    const left = Object.assign({}, nets);
    lines.forEach((l) => { left[l.from] += l.cents; left[l.to] -= l.cents; });
    Object.keys(left).forEach((p) => assert.equal(left[p], 0, `night ${i}: ${p} settled`));
    assert.ok(lines.length <= Math.max(Object.keys(nets).length - 1, 0));
    assert.equal(schema.validateRoot(root).ok, true, `night ${i}: the root stays valid`);
  }
  const rows = season.table(root);
  assert.equal(rows.reduce((t, r) => t + r.netCents, 0), 0, 'season nets add to 0');
  assert.equal(rows.reduce((t, r) => t + r.wonCents, 0), totalPots, 'everything paid in was paid out');
  assert.equal(rows.reduce((t, r) => t + r.paidInCents, 0), totalPots);
  assert.ok(closedFinishing >= 30 && closedClean >= 10 && closedOverride >= 10, `the sample covers every path (${closedFinishing} finishing, ${closedClean} clean cash-outs, ${closedOverride} overrides)`);
  assert.equal(refusedWithoutOverride, closedOverride, 'every override night was first refused without one');
  fx.assertAllIntegers(rows, 'season rows');
  assert.deepEqual(rows.map((r) => r.netCents), rows.map((r) => r.netCents).slice().sort((x, y) => y - x), 'sorted by net');
});

/* ================================================================== 11. B7 fixes: W2 (same name, different typing), C4 (blind order), C6 (wording) */

const KEY = night.nameKey;
const addPlayer = (id, name) => fx.action('ADD_PLAYER', { id, name });

test('B7 W2 name rule: nameKey and cleanName are exported by night.js, in Node and as PN.night in the browser', () => {
  assert.equal(typeof night.nameKey, 'function');
  assert.equal(typeof night.cleanName, 'function');
  const sandbox = {};
  vm.createContext(sandbox);
  ['money', 'blinds', 'schema', 'payouts', 'night'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${name}.js`), 'utf8'), sandbox);
  });
  assert.equal(typeof sandbox.PN.night.nameKey, 'function');
  assert.equal(sandbox.PN.night.nameKey('Zoë  QUINN'), night.nameKey('Zoë quinn'), 'the browser copy gives the same key as the Node copy');
  assert.equal(sandbox.PN.night.cleanName(' Zoe \t Quinn '), 'Zoe Quinn');
});

test('B7 W2 name rule: these are all the same player (spaces, tabs, no-break and ideographic spaces, case, NFC versus NFD, invisible characters)', () => {
  const same = [
    ['Zoe Quinn', 'Zoe  Quinn'], // two inner spaces: the defect
    ['Zoe Quinn', '   Zoe Quinn   '],
    ['Zoe Quinn', 'Zoe\tQuinn'], // a tab from a paste
    ['Zoe Quinn', 'Zoe\nQuinn'],
    ['Zoe Quinn', 'Zoe Quinn'], // no-break space
    ['Zoe Quinn', 'Zoe　Quinn'], // ideographic space
    ['Zoe Quinn', 'zoe quinn'],
    ['Zoe Quinn', 'ZOE QUINN'],
    ['Zoë Quinn', 'Zoë Quinn'], // e-diaeresis: one letter versus e plus a combining mark
    ['José', 'José'],
    ['Siobhán', 'Siobhán'],
    ['Éamon', 'éAMON'], // capital E-acute against NFD and capitals
    ['Zoe Quinn', 'Zo​e Quinn'], // zero-width space inside a word
    ['Zoe Quinn', 'Zoe​ Quinn'],
    ['Zoe Quinn', 'Zoe ​ Quinn'], // an invisible character between two spaces
    ['Zoe Quinn', '﻿Zoe Quinn'], // byte order mark in front
    ['Zoe Quinn', 'Zoe Quinn‏'], // right-to-left mark behind
    ['Zoe Quinn', 'Zo­e Quinn'], // soft hyphen
    ['Zoe Quinn', 'Zoe Quin⁠n'], // word joiner
    ['Zoe Quinn', 'Zo‍e Quinn'], // zero-width joiner (kept for display, ignored for the key)
    ['Zoe Quinn', 'Zoe️ Quinn'], // variation selector
    ['Zoe Quinn', 'Zoe Quinn⠀'], // braille blank
    ['Straße', 'STRASSE'], // sharp s against SS
    ['οδος', 'ΟΔΟΣ'], // Greek: final sigma against capital sigma
  ];
  same.forEach(([a, b]) => assert.equal(KEY(a), KEY(b), `${JSON.stringify(a)} and ${JSON.stringify(b)} are one player`));
});

test('B7 W2 name rule: these stay two different players (a different letter, a missing space, an accent, a different name)', () => {
  const different = [
    ['Zoe Quinn', 'Zoe Quin'],
    ['Zoe Quinn', 'ZoeQuinn'], // no space at all is a different spelling
    ['Zoe', 'Zoë'], // an accent matters
    ['Zoe Quinn', 'Quinn Zoe'],
    ['Al', 'A1'],
    ['Zoe Quinn', 'Zoe Quinn 2'],
  ];
  different.forEach(([a, b]) => assert.notEqual(KEY(a), KEY(b), `${a} and ${b} are two players`));
});

test('B7 W2 name rule: cleanName gives NFC with single spaces and no invisible characters; the joiners stay for display; keys are idempotent', () => {
  assert.equal(night.cleanName('  Zoe  \t Quinn\n'), 'Zoe Quinn');
  assert.equal(night.cleanName('Zoë'), 'Zoë', 'NFC');
  assert.equal(night.cleanName('Zo​e­ Quinn﻿'), 'Zoe Quinn');
  assert.equal(night.cleanName('e​́'), 'é', 'an invisible character between a letter and its accent does not keep them apart');
  assert.equal(night.cleanName('Mo \u{1F468}‍\u{1F469}'), 'Mo \u{1F468}‍\u{1F469}', 'an emoji sequence keeps its joiner');
  assert.equal(KEY('Mo \u{1F468}‍\u{1F469}'), KEY('Mo \u{1F468}\u{1F469}'), 'but the key ignores it');
  ['Zoe  Quinn', 'Zoë ​ QUINN', 'Straße', 'İstanbul', 'Mo \u{1F468}‍\u{1F469}'].forEach((text) => {
    assert.equal(KEY(KEY(text)), KEY(text), `the key of the key is itself: ${JSON.stringify(text)}`);
    assert.equal(night.cleanName(night.cleanName(text)), night.cleanName(text), `cleaning twice changes nothing: ${JSON.stringify(text)}`);
    assert.equal(KEY(night.cleanName(text)), KEY(text), `a stored name keeps its key: ${JSON.stringify(text)}`);
  });
  [undefined, null, 5, {}, []].forEach((bad) => {
    assert.equal(KEY(bad), '');
    assert.equal(night.cleanName(bad), '');
  });
});

test('B7 W2 ADD_PLAYER: every variant of an existing name is refused as that player, the message names the existing one, and a different name is fine', () => {
  const root = accepted(empty(), addPlayer('p1', 'Zoe Quinn'), 'first');
  [
    'Zoe  Quinn', 'zoe quinn', ' Zoe Quinn ', 'Zoe\tQuinn', 'Zoe Quinn', 'Zo​e Quinn', 'ZOE QUINN﻿',
  ].forEach((variant) => {
    const e = refusedWith(root, addPlayer('p2', variant), 'NAME_TAKEN', JSON.stringify(variant));
    assert.ok(e.message.includes('Zoe Quinn'), e.message);
  });
  const accent = accepted(empty(), addPlayer('p1', 'Zoë Quinn'), 'precomposed');
  refusedWith(accent, addPlayer('p2', 'Zoë Quinn'), 'NAME_TAKEN', 'the same name in NFD');
  const e2 = accepted(root, addPlayer('p2', 'Zoe Quin'), 'a different name');
  assert.equal(Object.keys(e2.players).length, 2);
});

test('B7 W2 ADD_PLAYER: the stored name is the cleaned one (NFC, single spaces), and blank or invisible-only names are refused', () => {
  const root = accepted(empty(), addPlayer('p1', '  Zoë   \t Quinn​ '), 'messy name');
  assert.equal(root.players.p1.name, 'Zoë Quinn');
  assert.equal(root.players.p1.createdAt, fx.LATER);
  assert.equal(schema.validateRoot(root).ok, true);
  ['', '   ', '\t\n', '​', '﻿', '‍', '️', '⠀', '\u0000', ' ​ ­ ', 5, null, undefined].forEach((blank) => {
    refusedWith(empty(), addPlayer('p9', blank), 'BAD_NAME', JSON.stringify(blank));
  });
});

test('B7 W2 ADD_PLAYER: a name saved before the fix (double space, NFD) is still found by its key', () => {
  const legacy = empty();
  legacy.players.old1 = { id: 'old1', name: 'Zoe  Quinn', createdAt: T0 };
  legacy.players.old2 = { id: 'old2', name: 'José', createdAt: T0 };
  refusedWith(legacy, addPlayer('p3', 'Zoe Quinn'), 'NAME_TAKEN', 'legacy double space');
  refusedWith(legacy, addPlayer('p4', 'José'), 'NAME_TAKEN', 'legacy NFD');
  accepted(legacy, addPlayer('p5', 'Zoe Quinn 2'), 'something genuinely new');
});

test('B7 W2 limit: 40 letters count after cleaning (spaces, invisible characters and NFD do not use them up); 41 is still too long', () => {
  const forty = 'x'.repeat(40);
  accepted(empty(), addPlayer('p1', `  ${forty}​  `), '40 letters with padding');
  refusedWith(empty(), addPlayer('p1', `${forty}x`), 'NAME_TOO_LONG', '41 letters');
  const decomposed = 'é'.repeat(21); // 42 units as typed, 21 once composed
  const root = accepted(empty(), addPlayer('p1', decomposed), '21 accented letters in NFD');
  assert.equal(root.players.p1.name, 'é'.repeat(21));
  refusedWith(empty(), addPlayer('p1', `${'a b '.repeat(10)}${'z'.repeat(10)}`), 'NAME_TOO_LONG', '50 characters really');
});

test('B7 W2 RENAME_PLAYER: renaming onto another player\'s name (in any spelling) is refused; a player may re-case, re-space or re-compose their own name', () => {
  let root = accepted(empty(), addPlayer('p1', 'Zoe Quinn'), 'p1');
  root = accepted(root, addPlayer('p2', 'Amy Byrne'), 'p2');
  const rename = (playerId, name) => fx.action('RENAME_PLAYER', { playerId, name });
  ['Zoe  Quinn', 'zoe quinn', 'ZOE QUINN', 'Zo​e Quinn'].forEach((variant) => {
    const e = refusedWith(root, rename('p2', variant), 'NAME_TAKEN', `rename onto ${JSON.stringify(variant)}`);
    assert.ok(e.message.includes('Zoe Quinn'), e.message);
  });
  refusedWith(root, rename('p2', ' ​ '), 'BAD_NAME', 'rename to nothing');
  const recased = accepted(root, rename('p1', 'ZOE QUINN'), 'own name, capitals');
  assert.equal(recased.players.p1.name, 'ZOE QUINN');
  const respaced = accepted(root, rename('p1', 'Zoe   Quinn'), 'own name, extra spaces');
  assert.equal(respaced.players.p1.name, 'Zoe Quinn', 'stored cleaned');
  const accented = accepted(accepted(empty(), addPlayer('p1', 'Zoe Quinn'), 'x'), rename('p1', 'Zoë Quinn'), 'a new spelling of the own name');
  assert.equal(accented.players.p1.name, 'Zoë Quinn');
  const free = accepted(root, rename('p2', 'Amy Byrne-Doyle'), 'a free name');
  assert.equal(free.players.p2.name, 'Amy Byrne-Doyle');
});

test('B7 W2 seeded property: 300 random names, and every re-typing of one (NFD, capitals, lower case, extra spaces, tabs, invisible characters, padding) is the same key and is refused as a second player', () => {
  const rng = mulberry32(1210);
  const units = ['a', 'b', 'z', 'S', 's', 'é', 'é', 'É', 'ß', 'Σ', 'σ', 'ς', 'İ', 'i', 'ö', ' ', ' ', ' '];
  const invisible = ['​', '⁠', '­', '﻿', '‎', '‍', '️'];
  const pick = (list) => list[Math.floor(rng() * list.length)];
  let checked = 0;
  for (let i = 0; i < 300; i += 1) {
    const len = 1 + Math.floor(rng() * 10);
    let text = '';
    for (let k = 0; k < len; k += 1) text += pick(units);
    const key = KEY(text);
    if (key === '') continue;
    const at = Math.floor(rng() * (text.length + 1));
    const variants = [
      text.normalize('NFD'),
      text.toUpperCase(),
      text.toLowerCase(),
      text.replace(/ /g, '  '),
      text.replace(/ /g, '\t'),
      ` ${text} `,
      text.slice(0, at) + pick(invisible) + text.slice(at),
      text.split('').join('​'),
    ];
    const root = accepted(empty(), addPlayer('p1', text), `night ${i} first`);
    variants.forEach((variant, v) => {
      assert.equal(KEY(variant), key, `${JSON.stringify(text)} variant ${v} ${JSON.stringify(variant)}`);
      refusedWith(root, addPlayer('p2', variant), 'NAME_TAKEN', `${JSON.stringify(text)} variant ${v}`);
    });
    checked += 1;
  }
  assert.ok(checked >= 250, `enough names had something visible in them (${checked})`);
});

test('B7 C4 blind order: a small blind bigger than the big blind (100 / 50) is refused when a night starts, naming the level and both numbers', () => {
  const start = (blindsTable) => fx.action('START_NIGHT', { id: 'nx', rules: fx.rules({ blinds: blindsTable }) });
  const e = refusedWith(empty(), start([{ sb: 100, bb: 50 }]), 'BAD_RULES', '100 / 50');
  assert.ok(e.message.includes('Level 1') && e.message.includes('small blind (100)') && e.message.includes('big blind (50)'), e.message);
  const later = refusedWith(empty(), start([{ sb: 25, bb: 50 }, { sb: 50, bb: 100 }, { sb: 300, bb: 200 }]), 'BAD_RULES', 'third level wrong');
  assert.ok(later.message.includes('Level 3'), later.message);
  accepted(empty(), start([{ sb: 25, bb: 50 }, { sb: 50, bb: 100 }]), 'control: a sensible table');
  accepted(empty(), start([{ sb: 50, bb: 50 }]), 'the legal edge: small blind equal to big blind');
  const viaDefaults = empty();
  viaDefaults.settings.defaults.blinds = [{ sb: 100, bb: 50 }];
  refusedWith(viaDefaults, fx.action('START_NIGHT', { id: 'nx' }), 'BAD_RULES', 'a bad default table is caught on the way in too');
});

test('B7 C4 blind order: EDIT_BLINDS refuses a small blind bigger than the big blind, leaves the table and the clock alone, and accepts equal blinds', () => {
  const s = new fx.Script();
  s.addPlayers('A').start().seat('A').clockStart();
  const root = s.run(apply, empty());
  const before = nightOf(root).rules.blinds;
  const e = refusedWith(root, fx.action('EDIT_BLINDS', { blinds: [{ sb: 10, bb: 20 }, { sb: 80, bb: 40 }] }), 'BAD_BLINDS', '80 / 40');
  assert.ok(e.message.includes('Level 2') && e.message.includes('small blind (80)') && e.message.includes('big blind (40)'), e.message);
  assert.deepEqual(nightOf(root).rules.blinds, before);
  const equal = accepted(root, fx.action('EDIT_BLINDS', { blinds: [{ sb: 20, bb: 20 }, { sb: 40, bb: 40 }] }), 'equal blinds are legal');
  assert.deepEqual(nightOf(equal).rules.blinds, [{ sb: 20, bb: 20 }, { sb: 40, bb: 40 }]);
  accepted(root, fx.action('EDIT_BLINDS', { blinds: [{ sb: 10, bb: 20 }, { sb: 40, bb: 80 }] }), 'control: the same edit with the second level fixed');
  [[{ sb: 0, bb: 50 }], [{ sb: 25, bb: 50.5 }], []].forEach((bad) => {
    refusedWith(root, fx.action('EDIT_BLINDS', { blinds: bad }), 'BAD_BLINDS', JSON.stringify(bad));
  });
});

test('B7 C4 blind order: the rule only applies to new input - a night saved earlier with 100 / 50 still validates, migrates, derives and can be played and fixed', () => {
  const { root: fresh } = seated(['A']);
  const old = JSON.parse(JSON.stringify(fresh));
  old.nights[NIGHT].rules.blinds[0] = { sb: 100, bb: 50 };
  assert.equal(schema.validateRoot(old).ok, true, 'nothing saved is rejected on load');
  assert.equal(schema.migrate(old).ok, true);
  assert.deepEqual(derive(old).clock.blinds, { sb: 100, bb: 50 });
  let root = accepted(old, addPlayer('pB', 'Bea'), 'add a player');
  root = accepted(root, fx.action('SEAT_PLAYER', { id: 'eB', playerId: 'pB' }), 'seat into the old night');
  root = accepted(root, fx.action('CLOCK_NEXT', {}), 'clock next');
  refusedWith(old, fx.action('EDIT_BLINDS', { blinds: [{ sb: 100, bb: 50 }] }), 'BAD_BLINDS', 'saving the bad table again');
  accepted(old, fx.action('EDIT_BLINDS', { blinds: [{ sb: 50, bb: 100 }] }), 'the fix');
  assert.equal(schema.blindOrderProblem([{ sb: 1, bb: 2 }, { sb: 3, bb: 3 }]), null);
  assert.equal(schema.blindOrderProblem(null), null);
  assert.ok(schema.blindOrderProblem([{ sb: 4, bb: 3 }]).includes('Level 1'));
});

test('B7 C6 rule text: one cent reads "goes to", two or more read "go to", a tie names the join order, and no cents left says so', () => {
  const root = (finalChips, order) => {
    const s = new fx.Script();
    if (order) s.addPlayers(...order).start().seat(...order).rebuy(order[0]);
    else fx.playExample2(s, finalChips ? { finalChips } : undefined);
    if (order) Object.keys(finalChips).forEach((p) => s.setChips(p, finalChips[p]));
    return s.run(apply, empty());
  };
  const one = payouts.proposeCashOut(night.derive(root(), NIGHT, NOW));
  assert.equal(one.leftoverCents, 1);
  assert.ok(one.ruleText.includes('1 cent left over goes to A,'), one.ruleText);
  assert.ok(!one.ruleText.includes('left over go to'), 'the old wording is gone');
  const sTwo = new fx.Script();
  sTwo.addPlayers(...fx.LEFTOVER_TWO.players).start().seat(...fx.LEFTOVER_TWO.players);
  fx.LEFTOVER_TWO.players.forEach((p) => sTwo.setChips(p, fx.LEFTOVER_TWO.finalChips[p]));
  const two = payouts.proposeCashOut(night.derive(sTwo.run(apply, empty()), NIGHT, NOW));
  assert.equal(two.leftoverCents, 2);
  assert.ok(two.ruleText.includes('2 cents left over go to C,'), two.ruleText);
  const sTie = new fx.Script();
  sTie.addPlayers('B', 'A', 'C').start().seat('B', 'A', 'C');
  Object.keys(fx.TIE_FOR_CENT.finalChips).forEach((p) => sTie.setChips(p, fx.TIE_FOR_CENT.finalChips[p]));
  const tie = payouts.proposeCashOut(night.derive(sTie.run(apply, empty()), NIGHT, NOW));
  assert.ok(tie.ruleText.includes('1 cent left over goes to B, who has the most chips and joined first.'), tie.ruleText);
  const exact = payouts.proposeCashOut(night.derive(example2Root(fx.CHIP_VALUE_EXACT.finalChips), NIGHT, NOW));
  assert.equal(exact.ruleText, 'Each payout is chips x pot / counted chips, rounded down to the cent. No cents are left over.');
});

/* ================================================================== 12. S3: reopen the last closed night */

const reopenAction = (fields, at) => fx.action('REOPEN_NIGHT', fields || {}, at);
const copy = (x) => JSON.parse(JSON.stringify(x));
const REOPEN_DERIVE_FIELDS = ['canReopen', 'reopenBlocked', 'reopenDiscardsNightId', 'reopenCount', 'reopens'];
const withoutReopenFields = (d) => {
  const o = copy(d);
  REOPEN_DERIVE_FIELDS.forEach((k) => { delete o[k]; });
  return o;
};
const dOf = (root, id, now) => night.derive(root, id, now === undefined ? NOW : now);

/**
 * Two closed nights, three players, 20 EUR each (pot 60.00): n1 won by A, n2 won by B.
 * The times are options so a test can make the closing order differ from the creating order.
 */
function twoClosedNights(opts) {
  const o = Object.assign({ n1Closed: T0 + HOUR, n2Created: T0 + 2 * HOUR, n2Closed: T0 + 3 * HOUR }, opts);
  const s1 = new fx.Script({ nightId: 'n1', start: T0 });
  s1.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C');
  let root = s1.run(apply, empty());
  root = accepted(root, Object.assign(close('finishing', { A: 6000, B: 0, C: 0 }), { at: o.n1Closed }), 'close n1');
  const s2 = new fx.Script({ nightId: 'n2', start: o.n2Created });
  s2.start().seat('A', 'B', 'C');
  root = s2.run(apply, root);
  root = accepted(root, Object.assign(close('finishing', { A: 0, B: 6000, C: 0 }), { at: o.n2Closed }), 'close n2');
  return root;
}

[
  ['Example 1 (finishing order)', () => example1Root(), (at) => Object.assign(close('finishing', fx.EX1.payoutCents), { at }), null],
  ['Example 2 (cash-out, chips reconcile)', () => example2Root(), (at) => Object.assign(close('cashout', fx.EX2.payoutCents), { at }), null],
  ['Example 3 (cash-out, 100 chips short, override)', () => example2Root(fx.EX3.finalChips), (at) => Object.assign(close('cashout', fx.EX3.payoutCents, { gapChips: -100 }), { at }), -100],
].forEach(([label, build, closeAt, overrideGap]) => {
  test(`S3 REOPEN_NIGHT after ${label}: the night comes back as it was before the close (same ledger, same derive), clock paused at the time it had, close record kept as audit, override cleared`, () => {
    const started = new fx.Script({ start: T0 + 100 * SEC });
    started.clockStart();
    const open = started.run(apply, build());
    const closeTime = T0 + 400 * SEC;
    const before = dOf(open, NIGHT, closeTime);
    assert.equal(before.clock.running, true, 'control: the clock was running when the night closed');
    const closed = accepted(open, closeAt(closeTime), 'close');
    assert.equal(nightOf(closed).close.chipOverride === null, overrideGap === null, 'control: the override was recorded exactly when needed');
    const reopenTime = closeTime + 5 * HOUR;
    const reopened = accepted(closed, reopenAction({}, reopenTime), 'reopen');

    assert.equal(reopened.rev, closed.rev + 1, 'rev bumps like any action');
    assert.equal(reopened.openNightId, NIGHT);
    assert.deepEqual(reopened.players, closed.players);
    const n = nightOf(reopened);
    assert.equal(n.status, 'open');
    assert.equal(n.closedAt, null);
    assert.equal(n.close, null, 'no close record, so no override either');
    const strip = (x) => { const c = copy(x); delete c.clock; delete c.reopens; return c; };
    assert.deepEqual(strip(n), strip(nightOf(open)), 'rules, seats, entries, busts and chip lines are untouched');
    assert.deepEqual(n.clock, { levelIndex: 0, running: false, remainingMs: fx.LEVEL_MS - 300 * SEC, anchorAt: reopenTime, savedAt: reopenTime }, 'paused at the time left when it closed');

    const after = dOf(reopened, NIGHT, closeTime + 50 * HOUR);
    const expected = withoutReopenFields(before);
    expected.clock.running = false;
    assert.deepEqual(withoutReopenFields(after), expected, 'derive() is what it was just before the close, apart from the paused clock');
    assert.equal(after.clock.remainingMs, before.clock.remainingMs, 'the clock does not run on after a reopen');

    assert.deepEqual(n.reopens, [{ at: reopenTime, previousClose: nightOf(closed).close }], 'the old close record is the audit trail');
    assert.deepEqual(n.reopens[0].previousClose.chipOverride, overrideGap === null ? null : { gapChips: overrideGap, at: closeTime }, 'the audit remembers the override');
    assert.equal(after.reopenCount, 1);
    assert.deepEqual(after.reopens, [{ at: reopenTime, previousClose: nightOf(closed).close }]);
    assert.equal(after.canReopen, false);
    assert.equal(after.reopenBlocked.code, 'NOT_CLOSED');
    assert.equal(schema.validateRoot(reopened).ok, true, schema.validateRoot(reopened).errors.join('; '));
    fx.assertAllIntegers(reopened, 'reopened root');

    // closing it again on the same numbers gives the same close as the first time; the audit trail stays
    const again = accepted(reopened, closeAt(closeTime + 6 * HOUR), 'close again');
    assert.equal(nightOf(again).close.mode, nightOf(closed).close.mode);
    assert.deepEqual(nightOf(again).close.payouts, nightOf(closed).close.payouts);
    assert.deepEqual(nightOf(again).close.placements, nightOf(closed).close.placements);
    assert.deepEqual(nightOf(again).close.chipOverride, overrideGap === null ? null : { gapChips: overrideGap, at: closeTime + 6 * HOUR }, 'the override is recomputed by the new close');
    assert.equal(nightOf(again).reopens.length, 1, 'closing again keeps the audit trail');
  });
});

test('S3 season: a reopened night is out of the season while it is open, and counts again exactly like a fresh close when it is closed with corrected chips and new payouts', () => {
  const s = new fx.Script();
  fx.playExample2(s);
  const base = s.run(apply, empty());
  const closeAt = T0 + 300 * SEC;
  const closed = accepted(base, Object.assign(close('cashout', fx.EX2.payoutCents), { at: closeAt }), 'close');
  const first = season.table(closed);
  assert.equal(first.find((r) => r.playerId === 'A').wonCents, 5682);
  assert.equal(first.find((r) => r.playerId === 'E').wonCents, 318);

  const reopened = accepted(closed, reopenAction({}, closeAt + MIN), 'reopen');
  assert.deepEqual(season.table(reopened), [], 'an open night is not in the season');

  s.at(closeAt + 2 * MIN).setChips('A', 14199).setChips('E', 800); // the recount: A and E were miscounted by 4 chips
  const fixes = s.take();
  const fixed = fx.play(apply, reopened, fixes);
  const proposal = payouts.proposeCashOut(dOf(fixed, NIGHT, closeAt + 3 * MIN));
  assert.equal(proposal.ok, true);
  const reclosedAt = closeAt + 4 * MIN;
  const reclosed = accepted(fixed, Object.assign(close('cashout', proposal.payouts), { at: reclosedAt }), 'close again');
  const direct = accepted(fx.play(apply, base, fixes), Object.assign(close('cashout', proposal.payouts), { at: reclosedAt }), 'the same fixes and close with no detour');
  assert.deepEqual(season.table(reclosed), season.table(direct), 'the season is exactly what a fresh close would give');
  assert.notDeepEqual(season.table(reclosed), first, 'and it is not the old season');
  assert.equal(season.table(reclosed).find((r) => r.playerId === 'A').wonCents, proposal.payouts.A);
  assert.notEqual(proposal.payouts.A, 5682);
  assert.equal(season.table(reclosed).reduce((t, r) => t + r.netCents, 0), 0);
  assert.deepEqual(nightOf(reclosed).close, nightOf(direct).close);
  assert.equal(nightOf(reclosed).closedAt, reclosedAt);
  assert.equal(nightOf(reclosed).reopens[0].previousClose.payouts.A, 5682, 'the first close stays visible');
});

test('S3 only the night closed most recently can be reopened: the older one is refused, a stale nightId is refused, and the other night is never touched', () => {
  const root = twoClosedNights();
  const status = night.reopenStatus(root);
  assert.equal(status.canReopenLast, true);
  assert.equal(status.nightId, 'n2');
  assert.equal(dOf(root, 'n2').canReopen, true);
  assert.equal(dOf(root, 'n1').canReopen, false);
  assert.equal(dOf(root, 'n1').reopenBlocked.code, 'NOT_LATEST_CLOSED');
  const stale = refusedWith(root, reopenAction({ nightId: 'n1' }), 'NOT_LATEST_CLOSED', 'the older night');
  assert.equal(stale.message, dOf(root, 'n1').reopenBlocked.message, 'the screen and the action say the same thing');
  refusedWith(root, reopenAction({ nightId: 'nope' }), 'NOT_LATEST_CLOSED', 'a night that does not exist');
  refusedWith(root, reopenAction({ nightId: null }), 'NOT_LATEST_CLOSED', 'null');
  refusedWith(root, reopenAction({ nightId: 5 }), 'NOT_LATEST_CLOSED', 'a number');
  refusedWith(root, reopenAction({ nightId: {} }), 'NOT_LATEST_CLOSED', 'an object');
  const named = accepted(root, reopenAction({ nightId: 'n2' }), 'by its id');
  const plain = accepted(root, reopenAction({}), 'without an id');
  assert.deepEqual(named, plain, 'with or without the id, the same result');
  assert.equal(named.openNightId, 'n2');
  assert.deepEqual(named.nights.n1, root.nights.n1, 'the older night is exactly as it was');
  assert.equal(named.nights.n1.status, 'closed');
});

test('S3 "most recent" means the latest closedAt, not the latest created; a tie goes to the later-created night, then to the larger id', () => {
  // n1 closed at 10 h by the clock, n2 created later but closed earlier (at 3 h): n1 is the latest closed
  const skewed = twoClosedNights({ n1Closed: T0 + 10 * HOUR, n2Created: T0 + 2 * HOUR, n2Closed: T0 + 3 * HOUR });
  assert.equal(night.reopenStatus(skewed).nightId, 'n1');
  assert.equal(accepted(skewed, reopenAction(), 'reopen').openNightId, 'n1');
  assert.equal(dOf(skewed, 'n1').canReopen, true);
  assert.equal(dOf(skewed, 'n2').canReopen, false);
  // the same closedAt: the night created later wins
  const tie = twoClosedNights({ n1Closed: T0 + 3 * HOUR, n2Created: T0 + 2 * HOUR, n2Closed: T0 + 3 * HOUR });
  assert.equal(nightOf(tie, 'n1').closedAt, nightOf(tie, 'n2').closedAt);
  assert.equal(night.reopenStatus(tie).nightId, 'n2');
  // the same closedAt and the same createdAt: the larger id wins, whatever order the keys are stored in
  const sameStart = twoClosedNights({ n1Closed: T0 + 3 * HOUR, n2Created: T0 + 3 * SEC, n2Closed: T0 + 3 * HOUR });
  assert.equal(nightOf(sameStart, 'n1').createdAt, nightOf(sameStart, 'n2').createdAt);
  assert.equal(night.reopenStatus(sameStart).nightId, 'n2');
  const flipped = copy(sameStart);
  flipped.nights = { n2: flipped.nights.n2, n1: flipped.nights.n1 };
  assert.equal(night.reopenStatus(flipped).nightId, 'n2', 'key order does not matter');
});

test('S3 a night in progress with something in it blocks the reopen with NIGHT_OPEN; undoing everything in it makes it empty and the reopen goes ahead', () => {
  const closedTwo = twoClosedNights();
  const s3 = new fx.Script({ nightId: 'n3', start: T0 + 4 * HOUR });
  s3.start().seat('A');
  const busy = s3.run(apply, closedTwo);
  const err = refusedWith(busy, reopenAction(), 'NIGHT_OPEN', 'one player in tonight');
  assert.ok(err.message.includes('1 player'), err.message);
  refusedWith(busy, reopenAction({ nightId: 'n2' }), 'NIGHT_OPEN', 'by id');
  const d = dOf(busy, 'n2');
  assert.equal(d.canReopen, false);
  assert.equal(d.reopenBlocked.code, 'NIGHT_OPEN');
  assert.equal(d.reopenBlocked.message, err.message, 'the screen and the action say the same thing');
  assert.equal(night.reopenStatus(busy).canReopenLast, false);
  assert.equal(night.reopenStatus(busy).code, 'NIGHT_OPEN');
  assert.equal(dOf(busy, 'n3').canReopen, false);

  s3.voidLastEntry('A');
  const emptied = s3.run(apply, busy);
  assert.equal(dOf(emptied, 'n2').canReopen, true, 'once nothing valid is left in tonight the button works');
  assert.equal(dOf(emptied, 'n2').reopenDiscardsNightId, 'n3');
  const result = accepted(emptied, reopenAction(), 'reopen over an emptied night');
  assert.equal(result.openNightId, 'n2');
  assert.equal(Object.prototype.hasOwnProperty.call(result.nights, 'n3'), false);
});

test('S3 an empty night in progress (a night started by mistake after the settle-up) is thrown away and the reopen goes ahead; one with any valid entry, bust or chip change is not', () => {
  const closedTwo = twoClosedNights();
  const startedByMistake = accepted(closedTwo, fx.action('START_NIGHT', { id: 'n3' }, T0 + 4 * HOUR), 'start a night by mistake');
  assert.equal(startedByMistake.openNightId, 'n3');
  assert.equal(dOf(startedByMistake, 'n2').reopenDiscardsNightId, 'n3');
  const result = accepted(startedByMistake, reopenAction({}, T0 + 5 * HOUR), 'reopen');
  assert.deepEqual(Object.keys(result.nights).sort(), ['n1', 'n2'], 'the empty night is gone');
  assert.equal(result.openNightId, 'n2');
  assert.equal(result.rev, startedByMistake.rev + 1, 'one action, one rev');
  assert.equal(schema.validateRoot(result).ok, true);
  assert.equal(night.derive(result, 'n3', NOW), null);

  const line = {
    entries: { id: 'x1', playerId: 'A', kind: 'buyin', at: T0 + 4 * HOUR, voidedAt: null },
    busts: { id: 'x1', playerId: 'A', adjustId: 'x2', at: T0 + 4 * HOUR, voidedAt: null },
    chipAdjusts: { id: 'x1', playerId: 'A', delta: 100, at: T0 + 4 * HOUR, reason: 'manual', voidedAt: null },
  };
  Object.keys(line).forEach((list) => {
    const withLine = copy(startedByMistake);
    withLine.nights.n3[list].push(Object.assign({}, line[list]));
    refusedWith(withLine, reopenAction(), 'NIGHT_OPEN', `a valid ${list} line`);
    const undone = copy(withLine);
    undone.nights.n3[list][0].voidedAt = T0 + 4 * HOUR + 1;
    const ok = accepted(undone, reopenAction(), `the same ${list} line undone`);
    assert.equal(Object.prototype.hasOwnProperty.call(ok.nights, 'n3'), false, `an undone ${list} line is not "something in it"`);
  });
});

test('S3 a night that has been reopened is never thrown away as "empty", even with every line undone: its history stays', () => {
  const root = twoClosedNights();
  const reopened = accepted(root, reopenAction(), 'reopen n2');
  const s = new fx.Script({ nightId: 'n2', start: T0 + 6 * HOUR });
  nightOf(reopened, 'n2').entries.forEach((e) => s.voidEntry(e.id));
  const hollow = s.run(apply, reopened);
  assert.equal(dOf(hollow, 'n2').playerCount, 0, 'control: nothing valid is left in it');
  refusedWith(hollow, reopenAction(), 'NIGHT_OPEN', 'reopening n1 over a hollow night that has a history');
  assert.equal(Object.prototype.hasOwnProperty.call(hollow.nights, 'n2'), true);
  assert.equal(dOf(hollow, 'n1').canReopen, false);
});

test('S3 no closed night: refused with NO_CLOSED_NIGHT on an empty season, with only an open night, and after ERASE_ALL; the screens know in advance', () => {
  const fresh = empty();
  const e = refusedWith(fresh, reopenAction(), 'NO_CLOSED_NIGHT', 'a fresh root');
  assert.ok(e.message.includes('no closed night'), e.message);
  assert.deepEqual(night.reopenStatus(fresh), { canReopenLast: false, nightId: null, code: 'NO_CLOSED_NIGHT', message: e.message, discardsNightId: null });
  const { root: open } = seated(['A', 'B']);
  refusedWith(open, reopenAction(), 'NO_CLOSED_NIGHT', 'only an open night');
  refusedWith(open, reopenAction({ nightId: NIGHT }), 'NO_CLOSED_NIGHT', 'an open night named by id');
  assert.equal(dOf(open, NIGHT).canReopen, false);
  assert.equal(dOf(open, NIGHT).reopenBlocked.code, 'NOT_CLOSED');
  assert.equal(dOf(open, NIGHT).reopenCount, 0);
  assert.deepEqual(dOf(open, NIGHT).reopens, []);
  const erased = accepted(twoClosedNights(), fx.action('ERASE_ALL', {}), 'erase');
  refusedWith(erased, reopenAction(), 'NO_CLOSED_NIGHT', 'after ERASE_ALL');
  // a reopen needs a valid time, and bad input never throws
  refusedWith(twoClosedNights(), { type: 'REOPEN_NIGHT' }, 'BAD_TIME', 'no time');
  assert.equal(apply(null, reopenAction()).ok, false);
  assert.equal(apply({ players: {}, nights: 5 }, reopenAction()).ok, false);
  assert.equal(night.reopenStatus(null).canReopenLast, false);
  assert.equal(night.reopenStatus({ nights: 5 }).canReopenLast, false);
});

test('S3 ERASE_ALL still clears everything, a reopened night and its audit trail included', () => {
  const reopened = accepted(twoClosedNights(), reopenAction(), 'reopen');
  const erased = accepted(reopened, fx.action('ERASE_ALL', {}), 'erase');
  assert.deepEqual(erased.nights, {});
  assert.deepEqual(erased.players, {});
  assert.equal(erased.openNightId, null);
  assert.equal(erased.rev, reopened.rev + 1);
});

test('S3 persistence: a reopened night survives a JSON round trip, validateRoot and migrate, as a backup text and as a backup wrapper; a changed pot after the reopen is not an error', () => {
  const closed = accepted(example2Root(), close('cashout', fx.EX2.payoutCents), 'close');
  const reopened = accepted(closed, reopenAction({}, fx.LATER + HOUR), 'reopen');
  const text = JSON.stringify(reopened);
  assert.deepEqual(JSON.parse(text), reopened, 'nothing is lost or invented by JSON');
  assert.equal(schema.validateRoot(JSON.parse(text)).ok, true);
  [text, JSON.parse(text), { root: JSON.parse(text), photos: {} }, JSON.stringify({ root: JSON.parse(text), photos: {} })].forEach((input, i) => {
    const m = schema.migrate(input);
    assert.equal(m.ok, true, `form ${i}: ${JSON.stringify(m.error)}`);
    assert.deepEqual(m.root, reopened, `form ${i}: restored exactly`);
  });
  const restored = schema.migrate(text).root;
  const closedAgain = accepted(restored, Object.assign(close('cashout', fx.EX2.payoutCents), { at: fx.LATER + 2 * HOUR }), 'the restored night closes');
  assert.equal(nightOf(closedAgain).reopens.length, 1);
  // a rebuy after the reopen changes the pot: the old close record no longer adds up to it, which is fine (it is history)
  const richer = accepted(reopened, fx.action('REBUY', { id: 'late', playerId: 'C' }, fx.LATER + HOUR + SEC), 'a rebuy after the reopen');
  assert.equal(derive(richer).potCents, 14000);
  assert.equal(sum(nightOf(richer).reopens[0].previousClose.payouts), 12000);
  assert.equal(schema.validateRoot(richer).ok, true);
  assert.equal(schema.migrate(JSON.stringify(richer)).ok, true);
});

test('S3 persistence: a save made before reopen existed (no reopens field anywhere) still validates, migrates and can be reopened; closing never adds the field', () => {
  const closed = accepted(example1Root(), close('finishing', fx.EX1.payoutCents), 'close');
  assert.equal('reopens' in nightOf(closed), false, 'closing adds no audit field');
  assert.equal('reopens' in nightOf(seated(['A']).root), false, 'neither does starting a night');
  assert.equal(schema.SCHEMA_VERSION, 1, 'the schema version did not need to change');
  const text = JSON.stringify(closed);
  [text, JSON.parse(text), { root: JSON.parse(text) }].forEach((input, i) => {
    const m = schema.migrate(input);
    assert.equal(m.ok, true, `form ${i}`);
    assert.equal(accepted(m.root, reopenAction(), `reopen a restored save (form ${i})`).openNightId, NIGHT);
  });
});

test('S3 persistence: a damaged audit trail is still caught by validateRoot, so a bad save is never taken for a good one', () => {
  const closed = accepted(example1Root(), close('finishing', fx.EX1.payoutCents), 'close');
  const reopened = accepted(closed, reopenAction(), 'reopen');
  assert.equal(schema.validateRoot(reopened).ok, true, 'control');
  [
    ['not a list', (n) => { n.reopens = 'x'; }],
    ['null', (n) => { n.reopens = null; }],
    ['an entry that is not an object', (n) => { n.reopens = [5]; }],
    ['no time', (n) => { delete n.reopens[0].at; }],
    ['no previousClose', (n) => { delete n.reopens[0].previousClose; }],
    ['an unknown mode', (n) => { n.reopens[0].previousClose.mode = 'chop'; }],
    ['a negative payout', (n) => { n.reopens[0].previousClose.payouts.A = -1; }],
    ['half a cent', (n) => { n.reopens[0].previousClose.payouts.A = 7800.5; }],
    ['payouts that are not an object', (n) => { n.reopens[0].previousClose.payouts = []; }],
    ['placements that are not a list', (n) => { n.reopens[0].previousClose.placements = 'A'; }],
    ['a placement that is not an id', (n) => { n.reopens[0].previousClose.placements = [1]; }],
    ['a malformed override', (n) => { n.reopens[0].previousClose.chipOverride = { gapChips: 'x', at: 1 }; }],
  ].forEach(([label, damage]) => {
    const r = copy(reopened);
    damage(r.nights[NIGHT]);
    assert.equal(schema.validateRoot(r).ok, false, label);
    assert.equal(schema.migrate(r).ok, false, `${label}: migrate refuses it`);
  });
});

test('S3 undo works again after a reopen: a chip line can be undone, a bust can be undone, the A6 rules still hold, and the corrected night closes', () => {
  const s = new fx.Script();
  fx.playExample2(s);
  const base = s.run(apply, empty());
  const closed = accepted(base, Object.assign(close('cashout', fx.EX2.payoutCents), { at: T0 + 300 * SEC }), 'close');
  refusedWith(closed, fx.action('VOID_CHIP_ADJUST', { adjustId: 'whatever' }), 'NO_OPEN_NIGHT', 'while it is closed nothing can be edited');
  const reopened = accepted(closed, reopenAction({}, T0 + 301 * SEC), 'reopen');
  s.at(T0 + 400 * SEC).voidLastAdjust('E');
  const undone = fx.play(apply, reopened, s.take());
  assert.equal(derive(undone, T0 + 500 * SEC).rows.find((r) => r.playerId === 'E').chips, 5000, 'E is back at the starting chips');
  assert.equal(derive(undone, T0 + 500 * SEC).gapChips, 5000 - 796);
  const s2 = new fx.Script({ start: T0 + 600 * SEC });
  s2.setChips('E', 796);
  const recounted = s2.run(apply, undone);
  const proposal = payouts.proposeCashOut(dOf(recounted, NIGHT, T0 + 700 * SEC));
  const done = accepted(recounted, Object.assign(close('cashout', proposal.payouts), { at: T0 + 700 * SEC }), 'close the corrected night');
  assert.deepEqual(nightOf(done).close.payouts, fx.EX2.payoutCents, 'the same chips give the same payouts as the first close');

  // Example 1: B busted after a rebuy, so undoing the rebuy would leave B below zero (refused); undoing C's bust is fine
  const reopened1 = accepted(accepted(example1Root(), close('finishing', fx.EX1.payoutCents), 'close'), reopenAction(), 'reopen Example 1');
  const rebuyId = nightOf(reopened1).entries.find((e) => e.kind === 'rebuy').id;
  const bad = refusedWith(reopened1, fx.action('VOID_ENTRY', { entryId: rebuyId }), 'NEGATIVE_CHIPS', 'undo B\'s rebuy');
  assert.ok(bad.message.includes('below zero'), bad.message);
  const bustId = nightOf(reopened1).busts[nightOf(reopened1).busts.length - 1].id;
  const unbusted = accepted(reopened1, fx.action('VOID_BUST', { bustId }), 'undo the last bust');
  assert.equal(derive(unbusted).inCount, 2, 'the busted player is back in');
});

test('S3 reopen then close in the other payout mode: the new mode and payouts are what the season counts, and the audit keeps the first mode', () => {
  // Example 2 closed as a cash-out, reopened, closed as a finishing order
  const closed2 = accepted(example2Root(), close('cashout', fx.EX2.payoutCents), 'close as cash-out');
  const reopened2 = accepted(closed2, reopenAction(), 'reopen');
  const finishing = payouts.proposeFinishing(dOf(reopened2, NIGHT));
  assert.equal(finishing.ok, true);
  const asFinishing = accepted(reopened2, Object.assign(close('finishing', finishing.payouts), { at: fx.LATER + HOUR }), 'close as finishing order');
  assert.equal(nightOf(asFinishing).close.mode, 'finishing');
  assert.equal(nightOf(asFinishing).reopens[0].previousClose.mode, 'cashout');
  assert.equal(sum(nightOf(asFinishing).close.payouts), 12000);
  assert.equal(season.table(asFinishing).find((r) => r.playerId === 'A').wonCents, finishing.payouts.A);
  assert.notEqual(finishing.payouts.A, fx.EX2.payoutCents.A);
  // Example 1 closed as a finishing order, reopened, closed as a cash-out
  const closed1 = accepted(example1Root(), close('finishing', fx.EX1.payoutCents), 'close as finishing order');
  const reopened1 = accepted(closed1, reopenAction(), 'reopen');
  const cashout = payouts.proposeCashOut(dOf(reopened1, NIGHT));
  assert.equal(cashout.ok, true);
  const asCashout = accepted(reopened1, Object.assign(close('cashout', cashout.payouts), { at: fx.LATER + HOUR }), 'close as cash-out');
  assert.equal(nightOf(asCashout).close.mode, 'cashout');
  assert.equal(nightOf(asCashout).reopens[0].previousClose.mode, 'finishing');
  assert.equal(season.table(asCashout).reduce((t, r) => t + r.netCents, 0), 0);
  assert.equal(dOf(asCashout, NIGHT).canReopen, true, 'and it can be reopened again');
});

test('S3 reopening twice in a row: the second ask is refused (nothing to reopen, or a night in progress), never a reopen of the older night underneath; reopen, close and reopen again keeps every audit entry', () => {
  const one = accepted(example1Root(), close('finishing', fx.EX1.payoutCents), 'close');
  const reopenedOnce = accepted(one, reopenAction({}, fx.LATER + HOUR), 'reopen');
  refusedWith(reopenedOnce, reopenAction({}, fx.LATER + 2 * HOUR), 'NO_CLOSED_NIGHT', 'second reopen, only one night ever closed');

  const n2Open = accepted(twoClosedNights(), reopenAction(), 'reopen n2');
  const second = refusedWith(n2Open, reopenAction({}, fx.LATER), 'NIGHT_OPEN', 'second reopen with a second closed night underneath');
  assert.ok(second.message.includes('3 players'), second.message);
  assert.equal(n2Open.nights.n1.status, 'closed', 'the older night stays closed');
  assert.equal(night.reopenStatus(n2Open).canReopenLast, false);

  // reopen, change, close, reopen: two audit entries, oldest first, the second holding the second close
  const at1 = fx.LATER;
  let r = accepted(reopenedOnce, fx.action('ADJUST_CHIPS', { id: 'fix1', playerId: 'A', delta: 10 }, at1 + MIN), 'a change after the reopen');
  const payoutsB = Object.assign({}, fx.EX1.payoutCents, { A: 8000, C: 4000 });
  r = accepted(r, Object.assign(close('finishing', payoutsB), { at: at1 + 10 * MIN }), 'second close');
  const secondCloseRecord = copy(nightOf(r).close);
  r = accepted(r, reopenAction({}, at1 + 20 * MIN), 'second reopen');
  assert.equal(nightOf(r).reopens.length, 2);
  assert.deepEqual(nightOf(r).reopens[0].previousClose, nightOf(one).close, 'the first entry is the first close');
  assert.deepEqual(nightOf(r).reopens[1].previousClose, secondCloseRecord, 'the second entry is the second close');
  assert.deepEqual(nightOf(r).reopens.map((x) => x.at), [fx.LATER + HOUR, at1 + 20 * MIN]);
  assert.equal(dOf(r, NIGHT).reopenCount, 2);
  assert.equal(schema.validateRoot(r).ok, true);
});

test('S3 derive and reopenStatus agree with the action: canReopen is true for exactly the night REOPEN_NIGHT would reopen, with the same reason when it is not', () => {
  const root = twoClosedNights();
  const withPlayer = fx.play(apply, root, new fx.Script({ nightId: 'n3', start: T0 + 4 * HOUR }).start().seat('A').take());
  const cases = [
    ['two closed nights, nothing open', root],
    ['a night in progress with a player', withPlayer],
    ['a night in progress with nobody', accepted(root, fx.action('START_NIGHT', { id: 'n3' }, T0 + 4 * HOUR), 'start')],
    ['n2 reopened', accepted(root, reopenAction(), 'reopen')],
  ];
  cases.forEach(([label, r]) => {
    const status = night.reopenStatus(r);
    let reopenable = 0;
    Object.keys(r.nights).forEach((id) => {
      const d = dOf(r, id);
      if (r.nights[id].status !== 'closed') {
        assert.equal(d.canReopen, false, `${label}: ${id} is open`);
        assert.equal(d.reopenBlocked.code, 'NOT_CLOSED', `${label}: ${id}`);
        return;
      }
      const probe = apply(r, reopenAction({ nightId: id }, fx.LATER));
      assert.equal(d.canReopen, probe.ok, `${label}: ${id} flag matches the action`);
      if (probe.ok) {
        reopenable += 1;
        assert.equal(d.reopenBlocked, null, `${label}: ${id}`);
        assert.equal(status.nightId, id);
        assert.equal(d.reopenDiscardsNightId, status.discardsNightId);
      } else {
        assert.equal(d.reopenBlocked.code, probe.error.code, `${label}: ${id} reason matches the action`);
        assert.equal(d.reopenBlocked.message, probe.error.message, `${label}: ${id} message matches the action`);
        assert.equal(d.reopenDiscardsNightId, null);
      }
    });
    assert.ok(reopenable <= 1, `${label}: never more than one night can be reopened`);
    assert.equal(status.canReopenLast, reopenable === 1, `${label}: the root-level flag agrees`);
  });
});

test('S3 seeded property: 80 random runs of 70 actions (reopen, close, undo, chips, erase and all) never throw, a refusal changes nothing, every accepted root stays valid, whole-number and single-open, the season always balances, and the screens\' canReopen never disagrees with the action', () => {
  const rng = mulberry32(20261210);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const people = ['A', 'B', 'C', 'D', 'E'];
  const seen = { accepted: 0, reopened: 0, discarded: 0, nightOpenRefusals: 0, reclosed: 0, closed: 0, notLatest: 0, erased: 0 };
  for (let run = 0; run < 80; run += 1) {
    let root = empty();
    let t = T0 + run * 200 * HOUR;
    let seq = 0;
    const nextId = (p) => `${p}${run}x${(seq += 1)}`;
    const act = (type, f) => {
      t += 1000 + Math.floor(rng() * 5000);
      return Object.assign({ type, at: t }, f);
    };
    const reopenedIds = new Set();
    const step = (a) => {
      const before = JSON.stringify(root);
      const result = apply(root, a);
      assert.equal(typeof result.ok, 'boolean');
      if (!result.ok) {
        assert.equal(JSON.stringify(root), before, `a refused ${a.type} changed the root (${result.error.code})`);
        assert.ok(result.error.code && result.error.message, 'a refusal always says why');
        if (a.type === 'REOPEN_NIGHT' && result.error.code === 'NIGHT_OPEN') seen.nightOpenRefusals += 1;
        if (a.type === 'REOPEN_NIGHT' && result.error.code === 'NOT_LATEST_CLOSED') seen.notLatest += 1;
        return;
      }
      seen.accepted += 1;
      const next = result.root;
      assert.equal(next.rev, root.rev + 1, `${a.type}: rev goes up by exactly one`);
      const verdict = schema.validateRoot(next);
      assert.equal(verdict.ok, true, `${a.type}: ${verdict.errors.join('; ')}`);
      fx.assertAllIntegers(next, `root after ${a.type}`);
      const open = Object.keys(next.nights).filter((id) => next.nights[id].status === 'open');
      assert.ok(open.length <= 1, 'at most one open night');
      assert.equal(next.openNightId, open.length === 1 ? open[0] : null);
      if (a.type === 'REOPEN_NIGHT') {
        seen.reopened += 1;
        const target = next.openNightId;
        reopenedIds.add(target);
        assert.equal(next.nights[target].close, null);
        assert.equal(next.nights[target].clock.running, false, 'never running after a reopen');
        const gone = Object.keys(root.nights).filter((id) => !Object.prototype.hasOwnProperty.call(next.nights, id));
        seen.discarded += gone.length;
        assert.ok(gone.length <= 1);
        Object.keys(next.nights).forEach((id) => {
          if (id !== target) assert.deepEqual(next.nights[id], root.nights[id], `reopening ${target} touched ${id}`);
        });
        assert.equal(next.nights[target].reopens.length, (root.nights[target].reopens || []).length + 1);
      }
      if (a.type === 'CLOSE_NIGHT') {
        seen.closed += 1;
        if (reopenedIds.has(root.openNightId)) seen.reclosed += 1;
      }
      if (a.type === 'ERASE_ALL') seen.erased += 1;
      root = next;
      // the season balances: nets add to 0 and what was won is exactly the pots of the closed nights
      const rows = season.table(root);
      assert.equal(rows.reduce((x, r) => x + r.netCents, 0), 0, 'season nets add to 0');
      const pots = Object.keys(root.nights).filter((id) => root.nights[id].status === 'closed').reduce((x, id) => x + dOf(root, id, t).potCents, 0);
      assert.equal(rows.reduce((x, r) => x + r.wonCents, 0), pots, 'the season pays out exactly the closed pots');
      // the screens agree with the action, for every closed night
      let reopenable = 0;
      Object.keys(root.nights).forEach((id) => {
        const d = dOf(root, id, t);
        assert.equal(d.reopenCount, (root.nights[id].reopens || []).length);
        if (root.nights[id].status !== 'closed') return;
        const probe = apply(root, reopenAction({ nightId: id }, t + 1));
        assert.equal(d.canReopen, probe.ok, `canReopen for ${id} (${probe.ok ? 'action says yes' : probe.error.code})`);
        if (probe.ok) reopenable += 1;
        else assert.equal(d.reopenBlocked.code, probe.error.code);
      });
      assert.ok(reopenable <= 1);
      assert.equal(night.reopenStatus(root).canReopenLast, reopenable === 1);
    };

    people.forEach((p) => step(act('ADD_PLAYER', { id: p, name: p })));
    for (let i = 0; i < 70; i += 1) {
      const open = root.openNightId === null ? null : root.nights[root.openNightId];
      const closedIds = Object.keys(root.nights).filter((id) => root.nights[id].status === 'closed');
      const latest = night.reopenStatus(root).nightId;
      const reopenFields = () => (rng() < 0.7 && latest ? { nightId: latest } : rng() < 0.5 && closedIds.length ? { nightId: pick(closedIds) } : {});
      if (!open) {
        const roll = rng();
        if (roll < 0.45) step(act('START_NIGHT', { id: nextId('n') }));
        else if (roll < 0.97) step(act('REOPEN_NIGHT', reopenFields()));
        else step(act('ERASE_ALL', {}));
        if (Object.keys(root.players).length === 0) people.forEach((p) => step(act('ADD_PLAYER', { id: p, name: p })));
        continue;
      }
      const d = dOf(root, open.id, t);
      const lines = (list) => open[list].filter((l) => l.voidedAt === null);
      const manual = lines('chipAdjusts').filter((x) => x.reason === 'manual');
      const roll = rng();
      if (d.playerCount === 0 && roll < 0.55) step(act('SEAT_PLAYER', { id: nextId('e'), playerId: pick(people) }));
      else if (roll < 0.2) step(act('SEAT_PLAYER', { id: nextId('e'), playerId: pick(people) }));
      else if (roll < 0.27) step(act('REBUY', { id: nextId('e'), playerId: pick(people) }));
      else if (roll < 0.34) step(act('BUST', { id: nextId('b'), playerId: pick(people) }));
      else if (roll < 0.42) step(act('SET_CHIPS', { id: nextId('a'), playerId: pick(people), chips: Math.floor(rng() * 12000) }));
      else if (roll < 0.47) step(act('ADJUST_CHIPS', { id: nextId('a'), playerId: pick(people), delta: (rng() < 0.5 ? -1 : 1) * (1 + Math.floor(rng() * 800)) }));
      else if (roll < 0.52 && lines('entries').length) step(act('VOID_ENTRY', { entryId: pick(lines('entries')).id }));
      else if (roll < 0.56 && lines('busts').length) step(act('VOID_BUST', { bustId: pick(lines('busts')).id }));
      else if (roll < 0.6 && manual.length) step(act('VOID_CHIP_ADJUST', { adjustId: pick(manual).id }));
      else if (roll < 0.66) step(act(pick(['CLOCK_START', 'CLOCK_PAUSE', 'CLOCK_NEXT', 'CLOCK_PREV', 'CLOCK_TICK']), {}));
      else if (roll < 0.88) {
        const mode = rng() < 0.5 ? 'finishing' : 'cashout';
        const proposal = mode === 'finishing' ? payouts.proposeFinishing(d) : payouts.proposeCashOut(d);
        const pay = proposal.ok ? proposal.payouts : {};
        const override = mode === 'cashout' && d.gapChips !== 0 && rng() < 0.85 ? { gapChips: d.gapChips } : null;
        step(act('CLOSE_NIGHT', { mode, payouts: pay, override }));
      } else if (roll < 0.97) step(act('REOPEN_NIGHT', reopenFields()));
      else step(act('START_NIGHT', { id: nextId('n') }));
    }
  }
  assert.ok(seen.reopened >= 40, `reopens accepted: ${JSON.stringify(seen)}`);
  assert.ok(seen.reclosed >= 15, `reopened nights closed again: ${JSON.stringify(seen)}`);
  assert.ok(seen.discarded >= 1, `an empty night was discarded at least once: ${JSON.stringify(seen)}`);
  assert.ok(seen.nightOpenRefusals >= 3, `NIGHT_OPEN refusals: ${JSON.stringify(seen)}`);
  assert.ok(seen.notLatest >= 3, `NOT_LATEST_CLOSED refusals: ${JSON.stringify(seen)}`);
  assert.ok(seen.closed >= 80, `closes: ${JSON.stringify(seen)}`);
});

test('S3 browser mode: PN.night.applyAction reopens a night, PN.night.reopenStatus and derive carry the flags, and the result equals the Node copy', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  ['money', 'blinds', 'schema', 'payouts', 'night', 'settle', 'season', 'lock'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${name}.js`), 'utf8'), sandbox);
  });
  assert.equal(typeof sandbox.PN.night.reopenStatus, 'function');
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  const actions = JSON.parse(JSON.stringify(s.take()));
  actions.push(JSON.parse(JSON.stringify(reopenAction({ nightId: NIGHT }, fx.LATER + HOUR))));
  let root = JSON.parse(JSON.stringify(empty()));
  let nodeRoot = empty();
  actions.forEach((a, i) => {
    if (i === actions.length - 1) {
      const status = sandbox.PN.night.reopenStatus(root);
      assert.equal(status.canReopenLast, true);
      assert.equal(status.nightId, NIGHT);
      assert.equal(sandbox.PN.night.derive(root, NIGHT, NOW).canReopen, true);
    }
    const r = sandbox.PN.night.applyAction(root, a);
    assert.equal(r.ok, true, JSON.stringify(r.error));
    root = JSON.parse(JSON.stringify(r.root));
    nodeRoot = apply(nodeRoot, a).root;
  });
  assert.deepEqual(root, JSON.parse(JSON.stringify(nodeRoot)));
  assert.equal(root.nights[NIGHT].status, 'open');
  assert.equal(root.nights[NIGHT].reopens.length, 1);
  assert.equal(sandbox.PN.night.derive(root, NIGHT, NOW).reopenCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.PN.season.table(root))), []);
  const refused = sandbox.PN.night.applyAction(root, reopenAction({}, fx.LATER + 2 * HOUR));
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'NO_CLOSED_NIGHT');
});

/* ================================================================== 13. S3 follow-up: an empty closed night is never "the last night" */

/** Starts a night with the defaults, adds nobody, and closes it on finishing order: what "Close the night to get out of it" does. */
function withEmptyNight(root, id, startAt, closeAt) {
  const started = accepted(root, fx.action('START_NIGHT', { id }, startAt), `start ${id}`);
  return accepted(started, Object.assign(close('finishing', {}), { at: closeAt }), `close ${id} with nobody in it`);
}

/** A real night of A, B and C (20 EUR each, pot 60.00) that `winner` wins; the three players must exist already. */
function withRealNight(root, id, startAt, closeAt, winner) {
  const s = new fx.Script({ nightId: id, start: startAt });
  s.start().seat('A', 'B', 'C');
  const played = s.run(apply, root);
  const pay = { A: winner === 'A' ? 6000 : 0, B: winner === 'B' ? 6000 : 0, C: winner === 'C' ? 6000 : 0 };
  return accepted(played, Object.assign(close('finishing', pay), { at: closeAt }), `close ${id}`);
}

const hasEntry = (n) => n.entries.some((e) => e.voidedAt === null);
const EMPTY_TEXT = 'Nobody played in this night, so there is nothing to reopen.';

test('S3 empty night (EOGHAN\'s repro): Example 1 closed, then a night started with nobody and closed - Example 1 is still the last night, still reopens, and the season still counts one night with Example 1\'s numbers', () => {
  const ex1 = accepted(example1Root(), Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + HOUR }), 'close Example 1');
  const seasonBefore = season.table(ex1);
  const both = withEmptyNight(ex1, 'n2', T0 + 2 * HOUR, T0 + 2 * HOUR + MIN);
  // the empty night stays recorded, exactly as before
  assert.equal(nightOf(both, 'n2').status, 'closed');
  assert.deepEqual(nightOf(both, 'n2').close.placements, []);
  assert.equal(both.openNightId, null);
  // but it is not the last night, in any of the ways a screen can ask
  assert.equal(night.lastNightId(both), NIGHT);
  assert.deepEqual(night.closedNightIds(both), [NIGHT]);
  assert.deepEqual(night.reopenStatus(both), { canReopenLast: true, nightId: NIGHT, code: null, message: '', discardsNightId: null });
  assert.equal(dOf(both, NIGHT).canReopen, true);
  assert.equal(dOf(both, NIGHT).reopenBlocked, null);
  // the empty night itself cannot be reopened, by the screen's flag or by the action
  assert.equal(dOf(both, 'n2').canReopen, false);
  assert.deepEqual(dOf(both, 'n2').reopenBlocked, { code: 'EMPTY_NIGHT', message: EMPTY_TEXT });
  const refused = refusedWith(both, reopenAction({ nightId: 'n2' }), 'EMPTY_NIGHT', 'the empty night by id');
  assert.equal(refused.message, EMPTY_TEXT);
  // the real night reopens, with and without its id
  const reopened = accepted(both, reopenAction({ nightId: NIGHT }), 'reopen Example 1');
  assert.deepEqual(reopened, accepted(both, reopenAction({}), 'reopen without an id'));
  assert.equal(reopened.openNightId, NIGHT);
  assert.equal(nightOf(reopened, 'n2').status, 'closed', 'the empty night is left alone, still recorded');
  // the season is Example 1's, one night, and the same as before the empty night existed
  assert.deepEqual(season.table(both), seasonBefore);
  assert.ok(season.table(both).every((r) => r.nights === 1));
  assert.equal(night.closedNightIds(both).length, 1, 'the Season screen says 1 night closed, not 2');
  assert.equal(season.table(both).find((r) => r.playerId === 'A').netCents, fx.EX1.netCents.A);
});

test('S3 empty night: two empty nights in a row change nothing either', () => {
  const ex1 = accepted(example1Root(), Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + HOUR }), 'close Example 1');
  let root = withEmptyNight(ex1, 'e1', T0 + 2 * HOUR, T0 + 2 * HOUR + MIN);
  root = withEmptyNight(root, 'e2', T0 + 3 * HOUR, T0 + 3 * HOUR + MIN);
  assert.equal(night.lastNightId(root), NIGHT);
  assert.deepEqual(night.closedNightIds(root), [NIGHT]);
  assert.equal(night.reopenStatus(root).nightId, NIGHT);
  ['e1', 'e2'].forEach((id) => {
    assert.equal(dOf(root, id).canReopen, false, id);
    assert.equal(dOf(root, id).reopenBlocked.code, 'EMPTY_NIGHT', id);
    refusedWith(root, reopenAction({ nightId: id }), 'EMPTY_NIGHT', id);
  });
  assert.equal(accepted(root, reopenAction(), 'reopen').openNightId, NIGHT);
  assert.deepEqual(season.table(root), season.table(ex1));
});

test('S3 empty night: an empty night closed before any real night leaves nothing to reopen; the first real night after it is the last night', () => {
  const players = new fx.Script({ start: T0 }).addPlayers('A', 'B', 'C').run(apply, empty());
  const onlyEmpty = withEmptyNight(players, 'e0', T0 + HOUR, T0 + HOUR + MIN);
  assert.equal(night.lastNightId(onlyEmpty), null);
  assert.deepEqual(night.closedNightIds(onlyEmpty), []);
  assert.equal(night.reopenStatus(onlyEmpty).canReopenLast, false);
  assert.equal(night.reopenStatus(onlyEmpty).code, 'NO_CLOSED_NIGHT');
  refusedWith(onlyEmpty, reopenAction(), 'NO_CLOSED_NIGHT', 'no night id, only an empty night closed');
  refusedWith(onlyEmpty, reopenAction({ nightId: 'e0' }), 'EMPTY_NIGHT', 'the empty night by id');
  assert.deepEqual(season.table(onlyEmpty), []);
  const real = withRealNight(onlyEmpty, 'n1', T0 + 2 * HOUR, T0 + 3 * HOUR, 'A');
  assert.equal(night.lastNightId(real), 'n1');
  assert.deepEqual(night.closedNightIds(real), ['n1']);
  assert.equal(accepted(real, reopenAction(), 'reopen').openNightId, 'n1');
  // the empty night closed LATER than the real one, and one that closed earlier than a real night but was created after it
  const later = withEmptyNight(real, 'e1', T0 + 4 * HOUR, T0 + 5 * HOUR);
  assert.equal(night.lastNightId(later), 'n1');
  const skewed = withEmptyNight(real, 'e2', T0 + 4 * HOUR, T0 + 1 * HOUR);
  assert.equal(night.lastNightId(skewed), 'n1');
});

test('S3 empty night: an empty night closed between two real nights is skipped; the later real night is the last, the earlier one is still "not the latest"', () => {
  const players = new fx.Script({ start: T0 }).addPlayers('A', 'B', 'C').run(apply, empty());
  let root = withRealNight(players, 'n1', T0 + HOUR, T0 + 2 * HOUR, 'A');
  root = withEmptyNight(root, 'e1', T0 + 3 * HOUR, T0 + 4 * HOUR);
  root = withRealNight(root, 'n2', T0 + 5 * HOUR, T0 + 6 * HOUR, 'B');
  assert.deepEqual(night.closedNightIds(root), ['n2', 'n1'], 'the real nights, newest first');
  assert.equal(night.lastNightId(root), 'n2');
  assert.equal(dOf(root, 'n2').canReopen, true);
  assert.equal(dOf(root, 'n1').reopenBlocked.code, 'NOT_LATEST_CLOSED');
  assert.equal(dOf(root, 'e1').reopenBlocked.code, 'EMPTY_NIGHT');
  refusedWith(root, reopenAction({ nightId: 'n1' }), 'NOT_LATEST_CLOSED', 'the older real night');
  refusedWith(root, reopenAction({ nightId: 'e1' }), 'EMPTY_NIGHT', 'the empty night in the middle');
  assert.equal(accepted(root, reopenAction(), 'reopen').openNightId, 'n2');
  // with the empty night as the very latest one closed, the real night before it is still the one that reopens
  const tail = withEmptyNight(root, 'e2', T0 + 7 * HOUR, T0 + 8 * HOUR);
  assert.equal(night.lastNightId(tail), 'n2');
  assert.equal(accepted(tail, reopenAction(), 'reopen').openNightId, 'n2');
  assert.equal(season.table(tail).reduce((t, r) => t + r.nights, 0), 6, 'six player-nights: three players in two real nights');
});

test('S3 empty night: reopen the real night with an empty night closed after it, then close it again - the order, the audit trail and the season come out right', () => {
  const ex1 = accepted(example1Root(), Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + HOUR }), 'close Example 1');
  const withEmpty = withEmptyNight(ex1, 'e1', T0 + 2 * HOUR, T0 + 2 * HOUR + MIN);
  const reopened = accepted(withEmpty, reopenAction({ nightId: NIGHT }, T0 + 3 * HOUR), 'reopen');
  assert.equal(night.lastNightId(reopened), null, 'while Example 1 is open there is no closed night with players');
  assert.deepEqual(night.closedNightIds(reopened), []);
  assert.deepEqual(season.table(reopened), []);
  assert.equal(dOf(reopened, 'e1').reopenBlocked.code, 'EMPTY_NIGHT');
  refusedWith(reopened, fx.action('START_NIGHT', { id: 'e2' }, T0 + 3 * HOUR + MIN), 'NIGHT_OPEN', 'a night is open again');
  const again = accepted(reopened, Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + 4 * HOUR }), 'close again');
  assert.equal(night.lastNightId(again), NIGHT);
  assert.equal(nightOf(again).reopens.length, 1);
  assert.deepEqual(season.table(again), season.table(ex1));
  assert.equal(night.closedNightIds(again).length, 1);
  assert.equal(dOf(again, NIGHT).canReopen, true);
  assert.equal(accepted(again, reopenAction(), 'reopen a second time').openNightId, NIGHT);
});

test('S3 empty night: JSON round trip, validateRoot and migrate (as a backup) keep every answer, and a root made before the rule behaves the same', () => {
  const ex1 = accepted(example1Root(), Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + HOUR }), 'close Example 1');
  let root = withEmptyNight(ex1, 'e1', T0 + 2 * HOUR, T0 + 2 * HOUR + MIN);
  root = accepted(root, reopenAction({}, T0 + 3 * HOUR), 'reopen Example 1');
  root = accepted(root, Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + 4 * HOUR }), 'close it again');
  const text = JSON.stringify(root);
  assert.deepEqual(JSON.parse(text), root);
  [text, JSON.parse(text), { root: JSON.parse(text), photos: {} }].forEach((input, i) => {
    const m = schema.migrate(input);
    assert.equal(m.ok, true, `form ${i}: ${JSON.stringify(m.error)}`);
    assert.deepEqual(m.root, root, `form ${i}`);
    assert.equal(night.lastNightId(m.root), NIGHT, `form ${i}`);
    assert.deepEqual(night.closedNightIds(m.root), [NIGHT], `form ${i}`);
    assert.equal(dOf(m.root, 'e1').reopenBlocked.code, 'EMPTY_NIGHT', `form ${i}`);
    assert.deepEqual(season.table(m.root), season.table(ex1), `form ${i}`);
  });
  // a save with no empty night in it answers exactly as it did before: newest first, by closedAt, then creation, then id
  const plain = twoClosedNights();
  assert.deepEqual(night.closedNightIds(plain), ['n2', 'n1']);
  assert.equal(night.lastNightId(plain), 'n2');
  assert.deepEqual(night.reopenStatus(plain), { canReopenLast: true, nightId: 'n2', code: null, message: '', discardsNightId: null });
  assert.equal(night.lastNightId(empty()), null);
  assert.deepEqual(night.closedNightIds(empty()), []);
  assert.deepEqual(night.closedNightIds(null), []);
  assert.equal(night.lastNightId({ nights: 5 }), null);
});

test('S3 empty night: ERASE_ALL clears it with everything else, and a night whose every entry was undone before closing counts as empty too', () => {
  const ex1 = accepted(example1Root(), Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + HOUR }), 'close Example 1');
  const withEmpty = withEmptyNight(ex1, 'e1', T0 + 2 * HOUR, T0 + 2 * HOUR + MIN);
  const erased = accepted(withEmpty, fx.action('ERASE_ALL', {}), 'erase');
  assert.deepEqual(erased.nights, {});
  assert.equal(night.lastNightId(erased), null);
  assert.deepEqual(night.closedNightIds(erased), []);
  refusedWith(erased, reopenAction(), 'NO_CLOSED_NIGHT', 'after ERASE_ALL');
  // somebody seated, then undid everything and closed: no valid entry, so it is an empty night
  const s = new fx.Script({ nightId: 'u1', start: T0 + 2 * HOUR });
  s.start().seat('A', 'B').voidLastEntry('A').voidLastEntry('B');
  const undone = accepted(s.run(apply, ex1), Object.assign(close('finishing', {}), { at: T0 + 3 * HOUR }), 'close a night with every entry undone');
  assert.equal(night.lastNightId(undone), NIGHT);
  assert.equal(dOf(undone, 'u1').reopenBlocked.code, 'EMPTY_NIGHT');
  // but a night with one valid entry is a real night
  const s2 = new fx.Script({ nightId: 'u2', start: T0 + 2 * HOUR });
  s2.start().seat('A');
  const solo = accepted(s2.run(apply, ex1), Object.assign(close('finishing', { A: 2000 }), { at: T0 + 3 * HOUR }), 'a one-player night');
  assert.equal(night.lastNightId(solo), 'u2');
});

test('S3 empty night, browser mode: PN.night.lastNightId and closedNightIds skip an empty night and agree with the Node copy', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  ['money', 'blinds', 'schema', 'payouts', 'night', 'settle', 'season', 'lock'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${name}.js`), 'utf8'), sandbox);
  });
  const ex1 = accepted(example1Root(), Object.assign(close('finishing', fx.EX1.payoutCents), { at: T0 + HOUR }), 'close Example 1');
  const both = JSON.parse(JSON.stringify(withEmptyNight(ex1, 'e1', T0 + 2 * HOUR, T0 + 2 * HOUR + MIN)));
  assert.equal(sandbox.PN.night.lastNightId(both), NIGHT);
  assert.deepEqual(Array.from(sandbox.PN.night.closedNightIds(both)), [NIGHT]);
  const refused = sandbox.PN.night.applyAction(both, JSON.parse(JSON.stringify(reopenAction({ nightId: 'e1' }))));
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'EMPTY_NIGHT');
});

test('S3 empty night seeded property: in 60 random runs heavy with nights started and closed with nobody in them, the last night and the reopen target are always a closed night with an entry (checked against a brute-force reference), empty nights never reopen, and the season never changes because of them', () => {
  const rng = mulberry32(20261211);
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const people = ['A', 'B', 'C', 'D'];
  const seen = { accepted: 0, emptyClosed: 0, reopened: 0, reopenedWithEmptyAround: 0, emptyRefused: 0, noClosedRefused: 0, realClosed: 0 };
  // the reference: closed nights with a valid entry, the one with the largest [closedAt, createdAt, id]
  const referenceLast = (root) => {
    let best = null;
    Object.keys(root.nights).forEach((id) => {
      const n = root.nights[id];
      if (n.status !== 'closed' || !hasEntry(n)) return;
      const key = [n.closedAt, n.createdAt, id];
      const bigger = best === null || key[0] > best[0] || (key[0] === best[0] && (key[1] > best[1] || (key[1] === best[1] && key[2] > best[2])));
      if (bigger) best = key;
    });
    return best === null ? null : best[2];
  };
  for (let run = 0; run < 60; run += 1) {
    let root = empty();
    let t = T0 + run * 200 * HOUR;
    let seq = 0;
    const nextId = (p) => `${p}${run}x${(seq += 1)}`;
    const act = (type, f) => {
      t += 1000 + Math.floor(rng() * 5000);
      return Object.assign({ type, at: t }, f);
    };
    const step = (a) => {
      const before = JSON.stringify(root);
      const result = apply(root, a);
      if (!result.ok) {
        assert.equal(JSON.stringify(root), before, `a refused ${a.type} changed the root`);
        if (a.type === 'REOPEN_NIGHT' && result.error.code === 'EMPTY_NIGHT') seen.emptyRefused += 1;
        if (a.type === 'REOPEN_NIGHT' && result.error.code === 'NO_CLOSED_NIGHT') seen.noClosedRefused += 1;
        return;
      }
      seen.accepted += 1;
      const next = result.root;
      assert.equal(schema.validateRoot(next).ok, true, `${a.type}: ${schema.validateRoot(next).errors.join('; ')}`);
      if (a.type === 'REOPEN_NIGHT') {
        seen.reopened += 1;
        const target = next.openNightId;
        assert.equal(hasEntry(root.nights[target]), true, 'only a night with an entry is ever reopened');
        if (Object.keys(root.nights).some((id) => root.nights[id].status === 'closed' && !hasEntry(root.nights[id]))) seen.reopenedWithEmptyAround += 1;
      }
      if (a.type === 'CLOSE_NIGHT') {
        if (hasEntry(root.nights[root.openNightId])) seen.realClosed += 1;
        else seen.emptyClosed += 1;
      }
      root = next;

      // the last night is the reference, and is always a closed night with an entry
      const expected = referenceLast(root);
      assert.equal(night.lastNightId(root), expected, 'lastNightId is the newest closed night with an entry');
      assert.equal(night.reopenStatus(root).nightId, expected, 'the reopen target is the same night');
      if (expected !== null) {
        assert.equal(root.nights[expected].status, 'closed');
        assert.equal(hasEntry(root.nights[expected]), true);
      }
      const ids = night.closedNightIds(root);
      assert.deepEqual(ids.slice().sort(), Object.keys(root.nights).filter((id) => root.nights[id].status === 'closed' && hasEntry(root.nights[id])).sort(), 'every closed night with an entry, and nothing else');
      assert.equal(ids[0] === undefined ? null : ids[0], expected);
      // the season is the same with every empty closed night taken out of the root
      const stripped = copy(root);
      Object.keys(stripped.nights).forEach((id) => { if (stripped.nights[id].status === 'closed' && !hasEntry(stripped.nights[id])) delete stripped.nights[id]; });
      assert.deepEqual(season.table(root), season.table(stripped), 'empty nights do not touch the season');
      // the screens and the action agree on every closed night, the empty ones included
      Object.keys(root.nights).forEach((id) => {
        if (root.nights[id].status !== 'closed') return;
        const d = dOf(root, id, t);
        const probe = apply(root, reopenAction({ nightId: id }, t + 1));
        assert.equal(d.canReopen, probe.ok, `canReopen for ${id}`);
        if (!hasEntry(root.nights[id])) {
          assert.equal(probe.ok, false);
          assert.equal(probe.error.code, 'EMPTY_NIGHT');
          assert.equal(d.reopenBlocked.code, 'EMPTY_NIGHT');
        } else if (!probe.ok) {
          assert.equal(d.reopenBlocked.code, probe.error.code);
        }
      });
    };

    people.forEach((p) => step(act('ADD_PLAYER', { id: p, name: p })));
    for (let i = 0; i < 60; i += 1) {
      const open = root.openNightId === null ? null : root.nights[root.openNightId];
      const closedIds = Object.keys(root.nights).filter((id) => root.nights[id].status === 'closed');
      const reopenFields = () => {
        const roll = rng();
        if (roll < 0.4 && closedIds.length) return { nightId: pick(closedIds) };
        if (roll < 0.6 && night.lastNightId(root)) return { nightId: night.lastNightId(root) };
        return {};
      };
      if (!open) {
        const roll = rng();
        if (roll < 0.6) step(act('START_NIGHT', { id: nextId('n') }));
        else if (roll < 0.97) step(act('REOPEN_NIGHT', reopenFields()));
        else step(act('ERASE_ALL', {}));
        if (Object.keys(root.players).length === 0) people.forEach((p) => step(act('ADD_PLAYER', { id: p, name: p })));
        continue;
      }
      const d = dOf(root, open.id, t);
      const roll = rng();
      if (d.playerCount === 0) {
        if (roll < 0.5) step(act('CLOSE_NIGHT', { mode: 'finishing', payouts: {}, override: null }));
        else if (roll < 0.85) step(act('SEAT_PLAYER', { id: nextId('e'), playerId: pick(people) }));
        else step(act('REOPEN_NIGHT', reopenFields()));
      } else if (roll < 0.25) {
        step(act('SEAT_PLAYER', { id: nextId('e'), playerId: pick(people) }));
      } else if (roll < 0.55) {
        const proposal = payouts.proposeFinishing(d);
        step(act('CLOSE_NIGHT', { mode: 'finishing', payouts: proposal.ok ? proposal.payouts : {}, override: null }));
      } else if (roll < 0.7) {
        step(act('BUST', { id: nextId('b'), playerId: pick(people) }));
      } else if (roll < 0.8) {
        const lines = open.entries.filter((e) => e.voidedAt === null);
        if (lines.length) step(act('VOID_ENTRY', { entryId: pick(lines).id }));
      } else {
        step(act('REOPEN_NIGHT', reopenFields()));
      }
    }
  }
  assert.ok(seen.emptyClosed >= 40, `empty nights closed: ${JSON.stringify(seen)}`);
  assert.ok(seen.realClosed >= 40, `real nights closed: ${JSON.stringify(seen)}`);
  assert.ok(seen.reopened >= 20, `reopens accepted: ${JSON.stringify(seen)}`);
  assert.ok(seen.reopenedWithEmptyAround >= 10, `real nights reopened with an empty closed night in the root: ${JSON.stringify(seen)}`);
  assert.ok(seen.emptyRefused >= 5, `reopens of an empty night refused: ${JSON.stringify(seen)}`);
});
