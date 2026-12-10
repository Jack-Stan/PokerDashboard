'use strict';

/*
 * payouts.test.js: src/core/payouts.js (structureFor, proposeFinishing, proposeCashOut, reconcileChips,
 * checkClose).
 *
 * The note names the functions, the rules (Q4 structure, floor(chips x pot / counted chips), leftover cents
 * to the chip leader, the two blocked messages) and checkClose(derived, mode, payouts, override) ->
 * { canClose, blockers[] }. It does not name the argument or result shapes of the others, so, as listed
 * at the top of tests/fixtures/worked-examples.js (P1 to P5, D1):
 *  - every function that needs the night takes the object returned by night.derive(), nothing else.
 *  - structureFor(playerCount) -> integer percentages in place order ([100], [65, 35], [50, 30, 20]).
 *    One player is [100] (the "close with one player only" edge case).
 *  - proposeFinishing(derived) and proposeCashOut(derived) -> { payouts: { playerId: cents } }, a complete
 *    map: every player in the night has an integer entry, zeros included. Finishing mode floors each share
 *    to whole euros and gives the remainder to first place. Cash-out reports { leftoverCents, leftoverTo }.
 *  - reconcileChips(derived) -> { expectedChips, countedChips, gapChips, gapCents }.
 *  - blockers are strings or { message } objects; the texts carry the note's wording ("1.00 EUR short",
 *    "100 chips short (0.40 EUR)") and say "over" when the amount or the chips are too high.
 *  - override is null or { gapChips }; it covers exactly that gap and never excuses payouts that do not
 *    add up to the pot. With nobody holding chips (counted = 0) a cash-out can never close.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const payouts = require('../src/core/payouts.js');
const night = require('../src/core/night.js');
const schema = require('../src/core/schema.js');
const fx = require('./fixtures/worked-examples.js');

const NIGHT = 'n1';
const apply = night.applyAction;
const empty = () => schema.emptyRoot();
const snap = (x) => JSON.stringify(x);
const derived = (root) => night.derive(root, NIGHT, fx.NOW);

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

const sum = (map) => Object.keys(map).reduce((total, k) => total + map[k], 0);

function ex1() {
  const s = new fx.Script();
  fx.playExample1(s);
  return derived(s.run(apply, empty()));
}

function ex2(finalChips) {
  const s = new fx.Script();
  fx.playExample2(s, finalChips ? { finalChips } : undefined);
  return derived(s.run(apply, empty()));
}

/** Four players at 20 EUR; D and C bust; A and B are left with the chip adjustments given. */
function fourPlayers(adjA, adjB) {
  const s = new fx.Script();
  s.addPlayers('A', 'B', 'C', 'D').start().seat('A', 'B', 'C', 'D').bust('D').bust('C');
  if (adjA) s.adjust('A', adjA);
  if (adjB) s.adjust('B', adjB);
  return derived(s.run(apply, empty()));
}

/** Players seated in the order given, final chips typed in (each different from the 5,000 they start with). */
function cashOutNight(order, finalChips) {
  const s = new fx.Script();
  s.addPlayers(...order).start().seat(...order);
  order.forEach((p) => s.setChips(p, finalChips[p]));
  return derived(s.run(apply, empty()));
}

function resultOf(derivedNight, fn) {
  const result = payouts[fn](derivedNight);
  assert.ok(result && typeof result === 'object', `${fn} returns an object`);
  assert.ok(result.payouts && typeof result.payouts === 'object', `${fn} returns { payouts }`);
  fx.assertAllIntegers(result.payouts, `${fn}.payouts`);
  return result;
}

test('Contract: payouts.js exports structureFor, proposeFinishing, proposeCashOut, reconcileChips and checkClose', () => {
  ['structureFor', 'proposeFinishing', 'proposeCashOut', 'reconcileChips', 'checkClose'].forEach((name) => {
    assert.equal(typeof payouts[name], 'function', `payouts.${name} must be a function`);
  });
});

/* ================================================================== structure (Q4) and finishing order */

test('R6 structureFor follows the Q4 bands: 2 to 3 winner takes all, 4 to 6 top two 65 / 35, 7 or more top three 50 / 30 / 20', () => {
  [1, 2, 3].forEach((n) => assert.deepEqual(payouts.structureFor(n), [100], `${n} players`));
  [4, 5, 6].forEach((n) => assert.deepEqual(payouts.structureFor(n), [65, 35], `${n} players`));
  [7, 8, 9, 10, 12, 20].forEach((n) => assert.deepEqual(payouts.structureFor(n), [50, 30, 20], `${n} players`));
  for (let n = 1; n <= 20; n += 1) {
    assert.equal(payouts.structureFor(n).reduce((a, b) => a + b, 0), 100, `${n} players: the shares add to 100`);
  }
});

test('Example 1 finishing order: 5 players fall in the 65 / 35 band, A takes 78 EUR and C 42 EUR', () => {
  const d = ex1();
  const result = resultOf(d, 'proposeFinishing');
  assert.deepEqual(result.payouts, fx.EX1.payoutCents);
  assert.equal(sum(result.payouts), fx.EX1.potCents);
});

test('R6 whole-euro rule: five players at 15 EUR, pot 75: 65% and 35% floor to 48 and 26, the 1 EUR left goes to first: 49 / 26', () => {
  const s = new fx.Script();
  s.addPlayers(...fx.WHOLE_EURO.players).start({ buyInCents: 1500 }).seat(...fx.WHOLE_EURO.players);
  s.bust('E').bust('D').bust('C').adjust('A', 2500).adjust('B', -2500);
  const d = derived(s.run(apply, empty()));
  assert.equal(d.potCents, 7500);
  const result = resultOf(d, 'proposeFinishing');
  assert.deepEqual(result.payouts, fx.WHOLE_EURO.payoutCents);
  assert.equal(sum(result.payouts), 7500);
});

test('R6 two or three players: winner takes all, and the band counts players, not entries (3 players, 5 entries)', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C').rebuy('B').rebuy('C').bust('C').bust('B');
  const d = derived(s.run(apply, empty()));
  assert.equal(d.entryCount, 5);
  assert.equal(d.potCents, 10000);
  const result = resultOf(d, 'proposeFinishing');
  assert.deepEqual(result.payouts, { A: 10000, B: 0, C: 0 }, '3 players is winner takes all even with 5 entries');
});

test('Second check: three players, pot 60 EUR, winner takes all in either mode; the winner holds 15,000 chips', () => {
  const s = new fx.Script();
  s.addPlayers(...fx.SECOND_CHECK.players).start().seat(...fx.SECOND_CHECK.players).bust('B').bust('C').setChips('A', fx.SECOND_CHECK.winnerChips);
  const d = derived(s.run(apply, empty()));
  assert.equal(d.potCents, 6000);
  assert.equal(d.gapChips, 0);
  assert.deepEqual(resultOf(d, 'proposeFinishing').payouts, fx.SECOND_CHECK.payoutCents);
  assert.deepEqual(resultOf(d, 'proposeCashOut').payouts, fx.SECOND_CHECK.payoutCents, 'cash-out mode gives the same payouts');
});

test('R6 seven players at 17 EUR: top three 50 / 30 / 20 in whole euros, the 2 EUR left over goes to first (61 / 35 / 23)', () => {
  const s = new fx.Script();
  s.addPlayers(...fx.SEVEN_PLAYERS.players).start({ buyInCents: 1700 }).seat(...fx.SEVEN_PLAYERS.players);
  s.bust('G').bust('F').bust('E').bust('D');
  const d = derived(s.run(apply, empty()));
  assert.equal(d.potCents, 11900);
  const result = resultOf(d, 'proposeFinishing');
  assert.deepEqual(result.payouts, fx.SEVEN_PLAYERS.payoutCents);
  assert.equal(sum(result.payouts), 11900);
});

test('Edge: chips differ from the finishing order: finishing mode follows the places and ignores how many chips anyone holds', () => {
  const expected = { A: 2800, B: 5200, C: 0, D: 0 };
  const tight = fourPlayers(-3000, 3000); // A 2,000, B 8,000
  const wide = fourPlayers(-2000, 2000); // A 3,000, B 7,000: different chips, same order
  const gappy = fourPlayers(-4900, 100); // A 100, B 5,100: nowhere near reconciled
  [tight, wide, gappy].forEach((d, i) => {
    assert.equal(fx.placeOrder(d)[0], 'B', `case ${i}: B leads on chips`);
    assert.deepEqual(resultOf(d, 'proposeFinishing').payouts, expected, `case ${i}: payouts depend on the order only`);
  });
  assert.notEqual(gappy.gapChips, 0, 'the last case really has a chip gap');
  const verdict = payouts.checkClose(gappy, 'finishing', expected, null);
  assert.equal(verdict.canClose, true, `finishing mode does not care about the chip gap: ${fx.blockerTexts(verdict)}`);
});

/* ================================================================== cash-out by chips */

test('Example 2 cash-out: floor(chips x pot / counted chips), the leftover cent goes to A the chip leader', () => {
  const result = resultOf(ex2(), 'proposeCashOut');
  assert.deepEqual(result.payouts, fx.EX2.payoutCents);
  assert.equal(sum(result.payouts), fx.EX2.potCents);
});

test('Example 2 the rounding rule is reported for the screen: 1 cent left over, given to A', () => {
  const result = resultOf(ex2(), 'proposeCashOut');
  assert.equal(result.leftoverCents, fx.EX2.leftoverCents);
  assert.equal(result.leftoverTo, fx.EX2.leftoverTo);
});

test('Example 3 override: pro rata on the 29,900 counted chips, floor(chips x 12,000 / 29,900), leftover cent to A', () => {
  const d = ex2(fx.EX3.finalChips);
  assert.equal(d.countedChips, 29900);
  const result = resultOf(d, 'proposeCashOut');
  assert.deepEqual(result.payouts, fx.EX3.payoutCents);
  assert.equal(sum(result.payouts), 12000);
  assert.equal(result.leftoverCents, fx.EX3.leftoverCents);
  assert.equal(result.leftoverTo, fx.EX3.leftoverTo);
});

test('R6 when the chips reconcile, cash-out pays chips x chip value (0.4 cent per chip) on stacks that are whole cents', () => {
  const d = ex2(fx.CHIP_VALUE_EXACT.finalChips);
  assert.equal(d.gapChips, 0);
  const result = resultOf(d, 'proposeCashOut');
  assert.deepEqual(result.payouts, fx.CHIP_VALUE_EXACT.payoutCents);
  Object.keys(fx.CHIP_VALUE_EXACT.finalChips).forEach((p) => {
    assert.equal(result.payouts[p], (fx.CHIP_VALUE_EXACT.finalChips[p] * fx.CENTS_PER_1000_CHIPS) / 1000, `${p}: chips x 0.4`);
  });
  assert.equal(result.leftoverCents, 0, 'nothing left over when every stack is a whole number of cents');
});

test('Edge: odd chip counts that leave 2 cents over: both go to the chip leader', () => {
  const d = cashOutNight(fx.LEFTOVER_TWO.players, fx.LEFTOVER_TWO.finalChips);
  assert.equal(d.gapChips, 0);
  const result = resultOf(d, 'proposeCashOut');
  assert.deepEqual(result.payouts, fx.LEFTOVER_TWO.payoutCents);
  assert.equal(result.leftoverCents, 2);
  assert.equal(result.leftoverTo, fx.LEFTOVER_TWO.leftoverTo);
  assert.equal(sum(result.payouts), 8000);
});

test('Edge: two players tied on chips for the leftover cent: the earlier joiner gets it', () => {
  const aFirst = cashOutNight(['A', 'B', 'C'], fx.TIE_FOR_CENT.finalChips);
  assert.deepEqual(resultOf(aFirst, 'proposeCashOut').payouts, fx.TIE_FOR_CENT.payoutIfAJoinedFirst);
  assert.equal(resultOf(aFirst, 'proposeCashOut').leftoverTo, 'A');
  const bFirst = cashOutNight(['B', 'A', 'C'], fx.TIE_FOR_CENT.finalChips);
  assert.deepEqual(resultOf(bFirst, 'proposeCashOut').payouts, fx.TIE_FOR_CENT.payoutIfBJoinedFirst);
  assert.equal(resultOf(bFirst, 'proposeCashOut').leftoverTo, 'B');
});

test('Edge: cash-out with one player holding every chip: that player takes the whole pot, the others get 0', () => {
  const result = resultOf(ex1(), 'proposeCashOut');
  assert.deepEqual(result.payouts, { A: 12000, B: 0, C: 0, D: 0, E: 0 });
  assert.equal(result.leftoverCents, 0);
});

test('Edge: cash-out with nobody holding chips must block, not divide by zero', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C').setChips('A', 0).setChips('B', 0).setChips('C', 0);
  const d = derived(s.run(apply, empty()));
  assert.equal(d.countedChips, 0);
  assert.equal(d.potCents, 6000);
  let result;
  assert.doesNotThrow(() => { result = payouts.proposeCashOut(d); }, 'proposeCashOut must not throw');
  const payoutsOrNothing = (result && result.payouts) || {};
  fx.assertAllIntegers(payoutsOrNothing, 'whatever payouts it returns');
  Object.keys(payoutsOrNothing).forEach((p) => assert.ok(Number.isFinite(payoutsOrNothing[p]), `${p} is not NaN or Infinity`));
  const zeros = { A: 0, B: 0, C: 0 };
  assert.equal(payouts.checkClose(d, 'cashout', zeros, null).canClose, false, 'nothing counted: blocked');
  assert.equal(payouts.checkClose(d, 'cashout', zeros, { gapChips: -15000 }).canClose, false, 'an override cannot pay out zero chips');
  assert.doesNotThrow(() => payouts.checkClose(d, 'cashout', { A: 2000, B: 2000, C: 2000 }, null));
});

test('R10 reconcileChips reports expected, counted and the gap in chips and cents (Example 2: 0, Example 3: -100 = -0.40 EUR, 100 over: +0.40 EUR)', () => {
  const ok = payouts.reconcileChips(ex2());
  assert.equal(ok.expectedChips, 30000);
  assert.equal(ok.countedChips, 30000);
  assert.equal(ok.gapChips, 0);
  assert.equal(ok.gapCents + 0, 0);
  const short = payouts.reconcileChips(ex2(fx.EX3.finalChips));
  assert.equal(short.expectedChips, 30000);
  assert.equal(short.countedChips, 29900);
  assert.equal(short.gapChips, -100);
  assert.equal(short.gapCents, -40);
  const over = payouts.reconcileChips(ex2(Object.assign({}, fx.EX2.finalChips, { E: 896 })));
  assert.equal(over.countedChips, 30100);
  assert.equal(over.gapChips, 100);
  assert.equal(over.gapCents, 40);
  fx.assertAllIntegers([ok, short, over], 'reconcileChips');
});

/* ================================================================== checkClose */

test('R6 checkClose: payouts that add up to the pot can close in finishing mode (Example 1)', () => {
  const d = ex1();
  const verdict = payouts.checkClose(d, 'finishing', fx.EX1.payoutCents, null);
  assert.equal(verdict.canClose, true, fx.blockerTexts(verdict));
  assert.ok(Array.isArray(verdict.blockers));
  assert.equal(verdict.blockers.length, 0, 'no blockers when it can close');
});

test('Edge: payouts 1 EUR off the pot are blocked and the screen says "1.00 EUR short" (R6)', () => {
  const d = ex1();
  const verdict = payouts.checkClose(d, 'finishing', Object.assign({}, fx.EX1.payoutCents, { A: 7700 }), null);
  assert.equal(verdict.canClose, false);
  assert.ok(verdict.blockers.length >= 1);
  assert.ok(fx.blockerTexts(verdict).includes('1.00 EUR short'), `blockers: ${fx.blockerTexts(verdict)}`);
});

test('R6 checkClose: payouts 1 EUR over the pot are blocked and say so', () => {
  const d = ex1();
  const verdict = payouts.checkClose(d, 'finishing', Object.assign({}, fx.EX1.payoutCents, { A: 7900 }), null);
  assert.equal(verdict.canClose, false);
  const text = fx.blockerTexts(verdict);
  assert.ok(text.includes('1.00 EUR'), `blockers: ${text}`);
  assert.ok(/over/i.test(text), `the text says "over": ${text}`);
  assert.ok(!/short/i.test(text), `and does not say "short": ${text}`);
});

test('R6 checkClose: negative, half-cent or non-numeric payouts are blocked even when they add up to the pot', () => {
  const d = ex1();
  const bad = [
    ['negative', Object.assign({}, fx.EX1.payoutCents, { A: 8000, B: -200 })],
    ['half cents', Object.assign({}, fx.EX1.payoutCents, { A: 7800.5, C: 4199.5 })],
    ['text', Object.assign({}, fx.EX1.payoutCents, { A: '7800' })],
  ];
  bad.forEach(([label, p]) => {
    let verdict;
    assert.doesNotThrow(() => { verdict = payouts.checkClose(d, 'finishing', p, null); }, label);
    assert.equal(verdict.canClose, false, `${label} payouts must block`);
  });
});

test('R6 D7 checkClose: cash-out with E miscounted by 100 chips is blocked and says "100 chips short (0.40 EUR)"', () => {
  const d = ex2(fx.EX3.finalChips);
  const verdict = payouts.checkClose(d, 'cashout', fx.EX3.payoutCents, null);
  assert.equal(verdict.canClose, false);
  assert.ok(fx.blockerTexts(verdict).includes(fx.EX3.blockedText), `blockers: ${fx.blockerTexts(verdict)}`);
});

test('R6 checkClose: 100 chips too many is blocked as "over" with the same 0.40 EUR', () => {
  const d = ex2(Object.assign({}, fx.EX2.finalChips, { E: 896 }));
  const verdict = payouts.checkClose(d, 'cashout', fx.EX2.payoutCents, null);
  assert.equal(verdict.canClose, false);
  const text = fx.blockerTexts(verdict);
  assert.ok(text.includes('100 chips'), text);
  assert.ok(text.includes('0.40 EUR'), text);
  assert.ok(/over/i.test(text), text);
  assert.ok(!/short/i.test(text), text);
});

test('R6 checkClose: cash-out with the chips reconciled can close on payouts that add up (Example 2)', () => {
  const verdict = payouts.checkClose(ex2(), 'cashout', fx.EX2.payoutCents, null);
  assert.equal(verdict.canClose, true, fx.blockerTexts(verdict));
});

test('R6 checkClose: the override unblocks the chip gap (Example 3) but never payouts that do not add up', () => {
  const d = ex2(fx.EX3.finalChips);
  const withOverride = payouts.checkClose(d, 'cashout', fx.EX3.payoutCents, { gapChips: -100 });
  assert.equal(withOverride.canClose, true, fx.blockerTexts(withOverride));
  const short = Object.assign({}, fx.EX3.payoutCents, { B: 3753 });
  const stillBlocked = payouts.checkClose(d, 'cashout', short, { gapChips: -100 });
  assert.equal(stillBlocked.canClose, false);
  assert.ok(fx.blockerTexts(stillBlocked).includes('1.00 EUR short'), fx.blockerTexts(stillBlocked));
  assert.ok(!fx.blockerTexts(stillBlocked).includes('chips short'), 'the chip gap is excused, so it is not listed');
});

test('R6 checkClose: both problems at once give both blockers (payouts 1 EUR short and chips 100 short)', () => {
  const d = ex2(fx.EX3.finalChips);
  const verdict = payouts.checkClose(d, 'cashout', Object.assign({}, fx.EX3.payoutCents, { B: 3753 }), null);
  assert.equal(verdict.canClose, false);
  assert.ok(verdict.blockers.length >= 2, `expected two blockers, got ${fx.blockerTexts(verdict)}`);
  const text = fx.blockerTexts(verdict);
  assert.ok(text.includes('1.00 EUR short'), text);
  assert.ok(text.includes(fx.EX3.blockedText), text);
});

test('Edge: override used, then the gap fixed and the override cleared: close is open again with no override (R6)', () => {
  const gap = ex2(fx.EX3.finalChips);
  assert.equal(payouts.checkClose(gap, 'cashout', fx.EX3.payoutCents, null).canClose, false);
  assert.equal(payouts.checkClose(gap, 'cashout', fx.EX3.payoutCents, { gapChips: -100 }).canClose, true);
  const fixed = ex2(); // E recounted at 796
  assert.equal(payouts.checkClose(fixed, 'cashout', fx.EX2.payoutCents, null).canClose, true, 'no override needed any more');
  assert.equal(payouts.checkClose(fixed, 'cashout', fx.EX2.payoutCents, { gapChips: -100 }).canClose, true, 'a leftover override does no harm');
});

test('R6 checkClose: an override for -100 does not cover a gap of -200', () => {
  const worse = ex2(Object.assign({}, fx.EX3.finalChips, { E: 596 }));
  assert.equal(worse.gapChips, -200);
  const verdict = payouts.checkClose(worse, 'cashout', fx.EX3.payoutCents, { gapChips: -100 });
  assert.equal(verdict.canClose, false);
  assert.ok(fx.blockerTexts(verdict).includes('200 chips short (0.80 EUR)'), fx.blockerTexts(verdict));
});

test('R6 checkClose: finishing mode closes with a chip gap and no override (chips are ignored there)', () => {
  const d = ex2(fx.EX3.finalChips); // gap -100
  const verdict = payouts.checkClose(d, 'finishing', fx.EX2.payoutCents, null);
  assert.equal(verdict.canClose, true, fx.blockerTexts(verdict));
});

test('R6 checkClose: an unknown mode is blocked, and the result is always { canClose, blockers[] } and never throws', () => {
  const d = ex1();
  const verdict = payouts.checkClose(d, 'chop', fx.EX1.payoutCents, null);
  assert.equal(verdict.canClose, false);
  [[d, 'finishing', {}, null], [d, 'cashout', {}, null], [d, 'finishing', null, null], [d, undefined, undefined, undefined]].forEach((args) => {
    let v;
    assert.doesNotThrow(() => { v = payouts.checkClose(...args); }, `checkClose(${JSON.stringify(args.slice(1))})`);
    assert.equal(typeof v.canClose, 'boolean');
    assert.ok(Array.isArray(v.blockers));
    assert.equal(v.canClose, v.blockers.length === 0, 'canClose is true exactly when nothing blocks');
  });
});

test('R6 the propose and check functions leave their input alone and are deterministic', () => {
  const d = ex2(fx.EX3.finalChips);
  const before = snap(d);
  const a = payouts.proposeCashOut(d);
  const b = payouts.proposeCashOut(d);
  payouts.proposeFinishing(d);
  payouts.reconcileChips(d);
  payouts.checkClose(d, 'cashout', fx.EX3.payoutCents, null);
  assert.deepEqual(a, b);
  assert.equal(snap(d), before);
});

/* ================================================================== properties */

test('R6 random chip splits: cash-out payouts always add up to the pot and match floor(chips x pot / counted) with the leftover to the leader (300 seeded nights)', () => {
  const rng = mulberry32(20261209);
  const letters = 'ABCDEFGHIJ';
  let reconciled = 0;
  let unreconciled = 0;
  for (let iteration = 0; iteration < 300; iteration += 1) {
    const n = 2 + Math.floor(rng() * 9);
    const ids = letters.slice(0, n).split('');
    const buyIn = [500, 800, 1000, 1500, 2000, 2500, 5000][Math.floor(rng() * 7)];
    const startChips = [1000, 2500, 5000, 10000][Math.floor(rng() * 4)];
    const s = new fx.Script();
    s.addPlayers(...ids).start({ buyInCents: buyIn, startingChips: startChips }).seat(...ids);
    const entries = {};
    ids.forEach((p) => { entries[p] = 1; });
    ids.forEach((p) => {
      if (rng() < 0.3) {
        const extra = 1 + Math.floor(rng() * 2);
        for (let k = 0; k < extra; k += 1) { s.rebuy(p); entries[p] += 1; }
      }
    });
    const totalEntries = ids.reduce((total, p) => total + entries[p], 0);
    const expected = totalEntries * startChips;
    const reconcile = rng() < 0.5;
    const target = reconcile ? expected : 1 + Math.floor(rng() * expected * 1.5);
    const weights = ids.map(() => (rng() < 0.2 ? 0 : rng()));
    if (weights.every((w) => w === 0)) weights[0] = 1;
    const wsum = weights.reduce((a, b) => a + b, 0);
    const chips = weights.map((w) => Math.floor((target * w) / wsum));
    const rest = target - chips.reduce((a, b) => a + b, 0);
    chips[Math.floor(rng() * n)] += rest;
    ids.forEach((p, k) => { if (chips[k] !== startChips * entries[p]) s.setChips(p, chips[k]); });
    const d = derived(s.run(apply, empty()));

    // independent model, in BigInt so floating point cannot be the reason it agrees
    const pot = totalEntries * buyIn;
    const counted = chips.reduce((a, b) => a + b, 0);
    assert.equal(d.potCents, pot, `night ${iteration}: pot`);
    assert.equal(d.countedChips, counted, `night ${iteration}: counted`);
    const base = chips.map((c) => Number((BigInt(c) * BigInt(pot)) / BigInt(counted)));
    const leftover = pot - base.reduce((a, b) => a + b, 0);
    let leader = 0;
    chips.forEach((c, k) => { if (c > chips[leader]) leader = k; });
    const want = {};
    ids.forEach((p, k) => { want[p] = base[k] + (k === leader ? leftover : 0); });

    const result = resultOf(d, 'proposeCashOut');
    assert.deepEqual(result.payouts, want, `night ${iteration}: payouts`);
    assert.equal(sum(result.payouts), pot, `night ${iteration}: payouts add up to the pot`);
    assert.ok(leftover >= 0 && leftover < n, `night ${iteration}: leftover ${leftover} is under one cent per player`);
    if (leftover > 0) {
      assert.equal(result.leftoverCents, leftover, `night ${iteration}: leftover reported`);
      assert.equal(result.leftoverTo, ids[leader], `night ${iteration}: leftover goes to the chip leader`);
    }
    Object.keys(result.payouts).forEach((p) => assert.ok(result.payouts[p] >= 0, `night ${iteration}: ${p} is not paid a negative amount`));

    // the gate: it closes on its own exactly when the chips reconcile, and an override for the right gap opens it
    const gap = counted - expected;
    const plain = payouts.checkClose(d, 'cashout', result.payouts, null);
    assert.equal(plain.canClose, gap === 0, `night ${iteration}: gap ${gap}, blockers ${fx.blockerTexts(plain)}`);
    const withOverride = payouts.checkClose(d, 'cashout', result.payouts, { gapChips: gap });
    assert.equal(withOverride.canClose, true, `night ${iteration}: override for the real gap, blockers ${fx.blockerTexts(withOverride)}`);
    assert.equal(payouts.reconcileChips(d).gapChips, gap, `night ${iteration}: reconcileChips gap`);
    if (gap === 0) reconciled += 1; else unreconciled += 1;
  }
  assert.ok(reconciled >= 50 && unreconciled >= 50, `the sample covers both cases (${reconciled} reconciled, ${unreconciled} not)`);
});

test('R6 random finishing splits: payouts always add up to the pot, follow the Q4 shares in whole euros, remainder to first (300 seeded nights)', () => {
  const rng = mulberry32(1218);
  const letters = 'ABCDEFGHIJ';
  for (let iteration = 0; iteration < 300; iteration += 1) {
    const n = 1 + Math.floor(rng() * 10);
    const ids = letters.slice(0, n).split('');
    const buyIn = [500, 1000, 1250, 1500, 1700, 2000, 2500][Math.floor(rng() * 7)];
    const s = new fx.Script();
    s.addPlayers(...ids).start({ buyInCents: buyIn }).seat(...ids);
    const entries = {};
    ids.forEach((p) => { entries[p] = 1; });
    ids.forEach((p) => {
      if (rng() < 0.25) { s.rebuy(p); entries[p] += 1; }
    });
    // bust some players in a random order, keep at least one in
    const bustCount = Math.floor(rng() * n);
    const pool = ids.slice();
    const busted = [];
    for (let k = 0; k < bustCount; k += 1) busted.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    busted.forEach((p) => s.bust(p));
    const staying = pool; // still in, in seat order
    const chips = {};
    staying.forEach((p) => {
      const current = 5000 * entries[p];
      const typed = 100 * Math.floor(rng() * 200);
      chips[p] = typed === current ? typed + 100 : typed;
      s.setChips(p, chips[p]);
    });
    const d = derived(s.run(apply, empty()));

    // independent places: staying players by chips desc then seat order, then the busted latest first
    const stayOrder = staying.slice().sort((x, y) => chips[y] - chips[x] || ids.indexOf(x) - ids.indexOf(y));
    const placeList = stayOrder.concat(busted.slice().reverse());
    assert.deepEqual(fx.placeOrder(d), placeList, `night ${iteration}: places`);
    const totalEntries = ids.reduce((total, p) => total + entries[p], 0);
    const pot = totalEntries * buyIn;
    const percents = n <= 3 ? [100] : n <= 6 ? [65, 35] : [50, 30, 20];
    const shares = percents.map((pct) => Math.floor((pct * pot) / 10000) * 100);
    shares[0] += pot - shares.reduce((a, b) => a + b, 0);
    const want = {};
    placeList.forEach((p, k) => { want[p] = k < shares.length ? shares[k] : 0; });

    const result = resultOf(d, 'proposeFinishing');
    assert.deepEqual(result.payouts, want, `night ${iteration}: payouts`);
    assert.equal(sum(result.payouts), pot, `night ${iteration}: payouts add up to the pot`);
    const verdict = payouts.checkClose(d, 'finishing', result.payouts, null);
    assert.equal(verdict.canClose, true, `night ${iteration}: ${fx.blockerTexts(verdict)}`);
  }
});
