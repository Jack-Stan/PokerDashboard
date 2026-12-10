'use strict';

/*
 * settle.test.js: src/core/settle.js (nets, lines).
 *
 * Assumptions (S1 in tests/fixtures/worked-examples.js):
 *  - nets(derived, payouts) takes the object from night.derive() and a payout map { playerId: cents }
 *    and returns a complete map { playerId: payout - paid in } (a player who nets 0 is in it with 0).
 *  - lines(netsMap) returns an array of { from, to, cents }: `from` pays `to`, from a player who is owed
 *    nothing (net < 0) to one who is owed money (net > 0), cents a positive integer. The order of the
 *    lines and the exact pairing are free ("any valid set of lines is accepted"); what is fixed is that
 *    every net ends at exactly 0 and that the number of lines is the minimum (exact up to 16 non-zero
 *    nets; the greedy fallback past 16 only has to keep nets conserved and use at most non-zero - 1 lines).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const settle = require('../src/core/settle.js');
const night = require('../src/core/night.js');
const schema = require('../src/core/schema.js');
const fx = require('./fixtures/worked-examples.js');

const NIGHT = 'n1';
const apply = night.applyAction;
const empty = () => schema.emptyRoot();
const derived = (root) => night.derive(root, NIGHT, fx.NOW);
const snap = (x) => JSON.stringify(x);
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

/**
 * The minimum number of payments that settle `values` (which must add up to 0), by brute force:
 * non-zero count minus the largest number of groups the non-zero nets can be split into where every
 * group adds up to 0. Subset DP over bitmasks; written here, not taken from any code under test.
 */
function bruteForceMinLines(values) {
  const vals = values.filter((v) => v !== 0);
  const n = vals.length;
  if (n === 0) return 0;
  const full = (1 << n) - 1;
  const sums = new Array(full + 1).fill(0);
  for (let m = 1; m <= full; m += 1) {
    const low = m & -m;
    sums[m] = sums[m ^ low] + vals[Math.log2(low)];
  }
  const groups = new Array(full + 1).fill(-Infinity);
  groups[0] = 0;
  for (let m = 1; m <= full; m += 1) {
    if (sums[m] !== 0) continue;
    let best = -Infinity;
    for (let s = m; s > 0; s = (s - 1) & m) {
      if (sums[s] === 0 && groups[m ^ s] > -Infinity) best = Math.max(best, groups[m ^ s] + 1);
    }
    groups[m] = best;
  }
  return n - groups[full];
}

/** A plain largest-with-largest greedy, only used to prove the random cases can tell exact from greedy. */
function greedyLineCount(values) {
  const debtors = values.filter((v) => v < 0).map((v) => -v).sort((a, b) => b - a);
  const creditors = values.filter((v) => v > 0).sort((a, b) => b - a);
  let count = 0;
  while (debtors.length && creditors.length) {
    const pay = Math.min(debtors[0], creditors[0]);
    debtors[0] -= pay;
    creditors[0] -= pay;
    count += 1;
    if (debtors[0] === 0) debtors.shift();
    if (creditors[0] === 0) creditors.shift();
    debtors.sort((a, b) => b - a);
    creditors.sort((a, b) => b - a);
  }
  return count;
}

/** Checks a list of lines against a net map: whole positive cents, debtor to creditor, every net cleared. */
function assertSettles(netMap, lines, label) {
  assert.ok(Array.isArray(lines), `${label}: lines() returns an array`);
  fx.assertAllIntegers(lines, `${label} lines`);
  const balance = Object.assign({}, netMap);
  lines.forEach((l, i) => {
    assert.ok(Number.isInteger(l.cents) && l.cents > 0, `${label}: line ${i} has positive whole cents`);
    assert.notEqual(l.from, l.to, `${label}: line ${i} pays nobody but itself`);
    assert.ok(netMap[l.from] < 0, `${label}: line ${i} payer ${l.from} must owe money`);
    assert.ok(netMap[l.to] > 0, `${label}: line ${i} payee ${l.to} must be owed money`);
    balance[l.from] += l.cents;
    balance[l.to] -= l.cents;
  });
  Object.keys(balance).forEach((p) => assert.equal(balance[p], 0, `${label}: ${p} ends at ${balance[p]}, not 0`));
  const positives = Object.keys(netMap).reduce((total, p) => total + Math.max(netMap[p], 0), 0);
  assert.equal(lines.reduce((total, l) => total + l.cents, 0), positives, `${label}: payments add up to the sum of the positive nets`);
}

const sortedLines = (lines) => lines.map((l) => ({ from: l.from, to: l.to, cents: l.cents }))
  .sort((a, b) => (a.from + a.to + a.cents).localeCompare(b.from + b.to + b.cents));

test('Contract: settle.js exports nets and lines', () => {
  assert.equal(typeof settle.nets, 'function');
  assert.equal(typeof settle.lines, 'function');
});

/* ================================================================== nets */

test('R7 Example 1 nets: payout minus entries x buy-in, A +58, B -40, C +22, D -20, E -20, adding to 0', () => {
  const nets = settle.nets(ex1(), fx.EX1.payoutCents);
  assert.deepEqual(nets, fx.EX1.netCents);
  assert.equal(sum(nets), 0);
  fx.assertAllIntegers(nets, 'Example 1 nets');
});

test('R7 Example 2 nets (cash-out): A +36.82, B -1.60, C -7.40, D -11.00, E -16.82, adding to 0', () => {
  const nets = settle.nets(ex2(), fx.EX2.payoutCents);
  assert.deepEqual(nets, fx.EX2.netCents);
  assert.equal(sum(nets), 0);
});

test('R7 Example 3 nets (override, pro rata): A +3,701, B -147, C -736, D -1,097, E -1,721', () => {
  const nets = settle.nets(ex2(fx.EX3.finalChips), fx.EX3.payoutCents);
  assert.deepEqual(nets, fx.EX3.netCents);
  assert.equal(sum(nets), 0);
});

test('Second check nets: three players at 20 EUR, winner takes 60: +40, -20, -20', () => {
  const s = new fx.Script();
  s.addPlayers(...fx.SECOND_CHECK.players).start().seat(...fx.SECOND_CHECK.players).bust('B').bust('C').setChips('A', fx.SECOND_CHECK.winnerChips);
  const nets = settle.nets(derived(s.run(apply, empty())), fx.SECOND_CHECK.payoutCents);
  assert.deepEqual(nets, fx.SECOND_CHECK.netCents);
});

test('Edge: close with one player only: the net is 0 and there is nothing to settle', () => {
  const s = new fx.Script();
  s.addPlayers('A').start().seat('A');
  const d = derived(s.run(apply, empty()));
  const nets = settle.nets(d, { A: 2000 });
  assert.deepEqual(nets, { A: 0 });
  assert.deepEqual(settle.lines(nets), []);
});

test('R7 nets leaves its inputs alone and is deterministic', () => {
  const d = ex1();
  const payouts = fx.clone(fx.EX1.payoutCents);
  const before = snap([d, payouts]);
  const a = settle.nets(d, payouts);
  const b = settle.nets(d, payouts);
  assert.deepEqual(a, b);
  assert.equal(snap([d, payouts]), before);
});

/* ================================================================== lines on the worked examples */

test('R7 Example 1: four lines settle every net, 80 EUR moves, and four is the minimum', () => {
  const nets = fx.clone(fx.EX1.netCents);
  const lines = settle.lines(nets);
  assertSettles(nets, lines, 'Example 1');
  assert.equal(lines.length, fx.EX1.lineCount);
  assert.equal(lines.reduce((total, l) => total + l.cents, 0), fx.EX1.totalMovedCents);
  assert.equal(bruteForceMinLines(Object.values(nets)), 4, 'the note says four is the minimum (no group of debtors adds up to one creditor)');
});

test('R7 the note\'s own Example 1 settle-up (B pays A 40, D pays A 18, D pays C 2, E pays C 20) is a valid answer by the same checker', () => {
  assertSettles(fx.clone(fx.EX1.netCents), fx.clone(fx.EX1.noteLines), 'the note\'s lines');
});

test('R7 Example 2: one creditor, so exactly B pays A 1.60, C pays A 7.40, D pays A 11.00, E pays A 16.82', () => {
  const nets = fx.clone(fx.EX2.netCents);
  const lines = settle.lines(nets);
  assertSettles(nets, lines, 'Example 2');
  assert.deepEqual(sortedLines(lines), sortedLines(fx.EX2.noteLines));
  assert.equal(lines.reduce((total, l) => total + l.cents, 0), fx.EX2.totalMovedCents);
});

test('R7 Example 3: four lines, every debtor pays A, 37.01 EUR moves', () => {
  const nets = fx.clone(fx.EX3.netCents);
  const lines = settle.lines(nets);
  assertSettles(nets, lines, 'Example 3');
  assert.deepEqual(sortedLines(lines), sortedLines(fx.EX3.lines));
  assert.equal(lines.reduce((total, l) => total + l.cents, 0), fx.EX3.totalMovedCents);
});

test('Second check: +40, -20, -20 settles in two lines of 20 EUR', () => {
  const nets = fx.clone(fx.SECOND_CHECK.netCents);
  const lines = settle.lines(nets);
  assertSettles(nets, lines, 'Second check');
  assert.deepEqual(sortedLines(lines), sortedLines(fx.SECOND_CHECK.lines));
});

test('R7 a player whose net is 0 is left out of every line', () => {
  const nets = { A: 1000, B: 0, C: -1000, D: 0 };
  const lines = settle.lines(nets);
  assertSettles(nets, lines, 'zero nets');
  assert.deepEqual(lines, [{ from: 'C', to: 'A', cents: 1000 }]);
  assert.deepEqual(settle.lines({ A: 0, B: 0 }), []);
});

test('R7 two independent pairs stay two lines (the exact answer is not one chain of three)', () => {
  const nets = { A: 500, B: -500, C: 300, D: -300 };
  const lines = settle.lines(nets);
  assertSettles(nets, lines, 'two pairs');
  assert.equal(lines.length, 2);
  assert.deepEqual(sortedLines(lines), sortedLines([{ from: 'B', to: 'A', cents: 500 }, { from: 'D', to: 'C', cents: 300 }]));
});

test('R7 lines leaves its input alone and is deterministic', () => {
  const nets = fx.clone(fx.EX1.netCents);
  const before = snap(nets);
  const a = settle.lines(nets);
  const b = settle.lines(nets);
  assert.deepEqual(a, b);
  assert.equal(snap(nets), before);
});

/* ================================================================== properties */

test('R7 property: for 1,500 seeded random nets of 2 to 7 players, nets are conserved, lines are at most non-zero minus one, and the count equals the brute-force minimum', () => {
  const rng = mulberry32(20261209);
  let greedyWorse = 0;
  let zeroSumSubsets = 0;
  for (let iteration = 0; iteration < 1500; iteration += 1) {
    const n = 2 + Math.floor(rng() * 6);
    const ids = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6'].slice(0, n);
    let values = [];
    const mode = rng();
    if (mode < 0.35) {
      // fully random whole cents
      for (let k = 0; k < n - 1; k += 1) values.push(Math.round((rng() - 0.5) * 10000));
      values.push(-values.reduce((a, b) => a + b, 0));
    } else if (mode < 0.7) {
      // small values in steps of 100: plenty of accidental zero-sum subsets
      for (let k = 0; k < n - 1; k += 1) values.push((Math.floor(rng() * 9) - 4) * 100);
      values.push(-values.reduce((a, b) => a + b, 0));
    } else {
      // built from hidden zero-sum groups of 2 to 4 players, some players at exactly 0
      let left = n;
      while (left > 0) {
        const size = left === 1 ? 1 : Math.min(left, 2 + Math.floor(rng() * 3));
        const group = [];
        for (let k = 0; k < size - 1; k += 1) group.push((Math.floor(rng() * 40) - 20) * 50);
        group.push(-group.reduce((a, b) => a + b, 0));
        values = values.concat(group);
        left -= size;
      }
    }
    // shuffle (Fisher-Yates with the seeded generator)
    for (let k = values.length - 1; k > 0; k -= 1) {
      const j = Math.floor(rng() * (k + 1));
      [values[k], values[j]] = [values[j], values[k]];
    }
    const nets = {};
    ids.forEach((id, k) => { nets[id] = values[k] + 0; });
    assert.equal(sum(nets), 0, `iteration ${iteration}: the generator must produce nets that add up to 0`);
    const before = snap(nets);
    const lines = settle.lines(nets);
    assert.equal(snap(nets), before, `iteration ${iteration}: lines() changed its input`);
    assertSettles(nets, lines, `iteration ${iteration} ${before}`);
    const nonZero = values.filter((v) => v !== 0).length;
    assert.ok(lines.length <= Math.max(nonZero - 1, 0), `iteration ${iteration}: ${lines.length} lines for ${nonZero} non-zero nets ${before}`);
    const min = bruteForceMinLines(values);
    assert.equal(lines.length, min, `iteration ${iteration}: ${lines.length} lines, the brute-force minimum is ${min}, nets ${before}`);
    if (greedyLineCount(values) > min) greedyWorse += 1;
    if (min < Math.max(nonZero - 1, 0)) zeroSumSubsets += 1;
  }
  assert.ok(greedyWorse >= 10, `the sample must contain cases where a plain greedy is not minimal (found ${greedyWorse}), or it proves nothing`);
  assert.ok(zeroSumSubsets >= 100, `the sample must contain cases with hidden zero-sum groups (found ${zeroSumSubsets})`);
});

test('R7 exactly 16 non-zero nets (four hidden groups of four): still the exact minimum', () => {
  const groups = [
    [700, -300, -250, -150],
    [900, -450, -300, -150],
    [1100, -500, -400, -200],
    [1300, -650, -400, -250],
  ];
  const values = [].concat(...groups);
  const nets = {};
  values.forEach((v, k) => { nets[`P${k}`] = v; });
  assert.equal(sum(nets), 0);
  const lines = settle.lines(nets);
  assertSettles(nets, lines, '16 nets');
  const min = bruteForceMinLines(values);
  assert.ok(min <= 12, 'four hidden groups of four need at most 12 lines');
  assert.equal(lines.length, min, `16 non-zero nets: exact minimum is ${min}`);
});

test('R7 more than 16 non-zero nets (greedy fallback): nets still conserved, at most non-zero minus one lines (3 seeded nights of 20 players)', () => {
  const rng = mulberry32(777);
  for (let night1 = 0; night1 < 3; night1 += 1) {
    const values = [];
    for (let k = 0; k < 19; k += 1) values.push((Math.floor(rng() * 60) - 30) * 100 || 100);
    values.push(-values.reduce((a, b) => a + b, 0));
    const nets = {};
    values.forEach((v, k) => { nets[`P${k}`] = v; });
    const nonZero = values.filter((v) => v !== 0).length;
    assert.ok(nonZero > 16, `night ${night1}: the case has more than 16 non-zero nets`);
    const lines = settle.lines(nets);
    assertSettles(nets, lines, `20 players night ${night1}`);
    assert.ok(lines.length <= nonZero - 1, `night ${night1}: ${lines.length} lines for ${nonZero} non-zero nets`);
  }
});

test('R7 property on real nights: nets built from derive() and typed payouts always add to 0 and settle in at most players - 1 lines', () => {
  const rng = mulberry32(31415);
  const letters = 'ABCDEFG';
  for (let iteration = 0; iteration < 120; iteration += 1) {
    const n = 2 + Math.floor(rng() * 6);
    const ids = letters.slice(0, n).split('');
    const s = new fx.Script();
    s.addPlayers(...ids).start().seat(...ids);
    const entries = {};
    ids.forEach((p) => { entries[p] = 1; });
    ids.forEach((p) => { if (rng() < 0.3) { s.rebuy(p); entries[p] += 1; } });
    const d = derived(s.run(apply, empty()));
    // any split of the pot into whole cents is a legal set of payouts
    const pot = d.potCents;
    const cuts = ids.slice(1).map(() => Math.floor(rng() * (pot + 1))).sort((a, b) => a - b);
    const payouts = {};
    let previous = 0;
    ids.forEach((p, k) => {
      const upTo = k < cuts.length ? cuts[k] : pot;
      payouts[p] = upTo - previous;
      previous = upTo;
    });
    assert.equal(sum(payouts), pot);
    const nets = settle.nets(d, payouts);
    ids.forEach((p) => assert.equal(nets[p], payouts[p] - entries[p] * 2000, `iteration ${iteration}: net of ${p}`));
    assert.equal(sum(nets), 0, `iteration ${iteration}: nets add up to 0`);
    const lines = settle.lines(nets);
    assertSettles(nets, lines, `real night ${iteration}`);
    assert.ok(lines.length <= n - 1, `iteration ${iteration}: ${lines.length} lines for ${n} players`);
    assert.equal(lines.length, bruteForceMinLines(Object.values(nets)), `iteration ${iteration}: minimum`);
  }
});
