'use strict';

/*
 * money.test.js: src/core/money.js (parseEuro, formatEuro, formatChips, floorDiv).
 *
 * Assumptions used here (full list at the top of tests/fixtures/worked-examples.js):
 *  M1  parseEuro trims surrounding spaces, gives integer cents or null, and never throws, whatever it is
 *      given. "0" and "0,00" are 0 (a zero buy-in is START_NIGHT's business, not the parser's).
 *      Anything with more than two decimals, a minus sign, an exponent or letters is null.
 *  M2  formatEuro(cents) shows the amount with exactly two decimals ("20.00"). A minus sign for negative
 *      amounts. Whether it also adds "EUR" or a euro sign is left open; these tests only look at the
 *      number inside the text. Amounts stay under 1,000 EUR here so thousands separators do not matter.
 *  M3  formatChips(n) groups thousands with commas and adds nothing else: 5000 -> "5,000".
 *  M4  floorDiv(a, b) is the integer floor of a / b for integers, toward minus infinity, and returns +0
 *      (never -0) when the result is zero. It is not asked to divide by zero.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../src/core/money.js');
const fx = require('./fixtures/worked-examples.js');

// Seeded generator, written here so the test owns its randomness.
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

test('Contract: money.js exports parseEuro, formatEuro, formatChips and floorDiv', () => {
  ['parseEuro', 'formatEuro', 'formatChips', 'floorDiv'].forEach((name) => {
    assert.equal(typeof money[name], 'function', `money.${name} must be a function`);
  });
});

test('R1 parsing (note): "20", "20.5" and "20,50" read as 2,000, 2,050 and 2,050 cents', () => {
  fx.PARSE.accepted.forEach(([text, cents]) => {
    const got = money.parseEuro(text);
    assert.equal(got, cents, `parseEuro(${JSON.stringify(text)})`);
    assert.ok(Number.isInteger(got));
  });
});

test('R1 parsing (note): "20.555", "-5" and "abc" are refused with null', () => {
  fx.PARSE.refused.forEach((text) => {
    assert.equal(money.parseEuro(text), null, `parseEuro(${JSON.stringify(text)})`);
  });
});

test('R1 parsing: other malformed input is refused with null and never throws', () => {
  const bad = ['', '   ', '1e3', 'NaN', 'Infinity', '20,5,0', '20..5', '--5', '2 0', '20.5.5', 'twenty', '20,555'];
  bad.forEach((text) => assert.equal(money.parseEuro(text), null, `parseEuro(${JSON.stringify(text)})`));
  [undefined, null, {}, [], true].forEach((value) => {
    assert.doesNotThrow(() => money.parseEuro(value));
    assert.equal(money.parseEuro(value), null, `parseEuro(${String(value)})`);
  });
});

test('R1 parsing: decimals pick up no floating point error (0.29, 1.15, 4.35, 19.99, 20.55)', () => {
  // 0.29 * 100 = 28.999999999999996 and 1.15 * 100 = 114.99999999999999 in JavaScript.
  const cases = [
    ['0.29', 29],
    ['1.15', 115],
    ['4.35', 435],
    ['19.99', 1999],
    ['20.55', 2055],
    ['0,07', 7],
    ['99999.99', 9999999],
  ];
  cases.forEach(([text, cents]) => {
    const got = money.parseEuro(text);
    assert.equal(got, cents, `parseEuro(${JSON.stringify(text)})`);
    assert.ok(Number.isInteger(got));
  });
});

test('R1 parsing: zero, cents only and spaces around the number', () => {
  assert.equal(money.parseEuro('0'), 0);
  assert.equal(money.parseEuro('0,00'), 0);
  assert.equal(money.parseEuro('0.05'), 5);
  assert.equal(money.parseEuro('20.0'), 2000);
  assert.equal(money.parseEuro('20.00'), 2000);
  assert.equal(money.parseEuro('  20,50 '), 2050);
  assert.ok(Object.is(money.parseEuro('0'), 0), 'zero is +0');
});

test('R1 formatEuro shows exactly two decimals: 20.00, 0.40, 0.05, 56.82, 120.00, 134.82', () => {
  const cases = [
    [2000, '20.00'],
    [40, '0.40'],
    [5, '0.05'],
    [0, '0.00'],
    [5682, '56.82'],
    [12000, '120.00'],
    [13482, '134.82'],
    [318, '3.18'],
  ];
  cases.forEach(([cents, expected]) => {
    assert.equal(fx.euroNumber(money.formatEuro(cents)), expected, `formatEuro(${cents})`);
  });
});

test('R6 formatEuro shows a minus sign for negative amounts (gap -0.40 EUR, net -1.60 EUR)', () => {
  const gap = money.formatEuro(-40);
  assert.ok(gap.includes('-'), `formatEuro(-40) = ${gap}`);
  assert.equal(fx.euroNumber(gap), '0.40');
  const net = money.formatEuro(-160);
  assert.ok(net.includes('-'), `formatEuro(-160) = ${net}`);
  assert.equal(fx.euroNumber(net), '1.60');
  assert.ok(!money.formatEuro(160).includes('-'), 'positive amounts carry no minus sign');
});

test('R1 formatEuro and parseEuro round-trip for every amount from 0 to 99,999 cents', () => {
  for (let cents = 0; cents < 100000; cents += 1) {
    const text = fx.euroNumber(money.formatEuro(cents));
    assert.ok(text, `formatEuro(${cents}) has no two-decimal number`);
    const back = money.parseEuro(text.replace(/,/g, ''));
    if (back !== cents) assert.equal(back, cents, `round trip failed for ${cents} via ${text}`);
  }
});

test('R1 formatChips groups thousands: 5,000, 14,203, 30,000 and small numbers stay plain', () => {
  assert.equal(money.formatChips(5000), '5,000');
  assert.equal(money.formatChips(14203), '14,203');
  assert.equal(money.formatChips(30000), '30,000');
  assert.equal(money.formatChips(796), '796');
  assert.equal(money.formatChips(0), '0');
  assert.equal(money.formatChips(1000000), '1,000,000');
});

test('R10 formatChips keeps the sign of a gap (-100 chips)', () => {
  const text = money.formatChips(-100);
  assert.ok(/-\s?100/.test(text), `formatChips(-100) = ${text}`);
  assert.ok(!money.formatChips(100).includes('-'));
});

test('R6 floorDiv floors toward minus infinity and never returns -0', () => {
  assert.equal(money.floorDiv(7, 2), 3);
  assert.equal(money.floorDiv(10, 5), 2);
  assert.equal(money.floorDiv(-7, 2), -4);
  assert.equal(money.floorDiv(7, -2), -4);
  assert.equal(money.floorDiv(-7, -2), 3);
  assert.equal(money.floorDiv(-10, 5), -2);
  assert.equal(money.floorDiv(-1, 5000), -1);
  assert.equal(money.floorDiv(1, 5000), 0);
  assert.ok(Object.is(money.floorDiv(0, 5), 0), 'floorDiv(0, 5) is +0');
  assert.ok(Object.is(money.floorDiv(3, 5), 0), 'floorDiv(3, 5) is +0');
});

test('R6 floorDiv reproduces the floors of Examples 2 and 3 (chips x pot / counted chips)', () => {
  fx.EX2.players.forEach((p) => {
    const got = money.floorDiv(fx.EX2.finalChips[p] * fx.EX2.potCents, fx.EX2.countedChips);
    assert.equal(got, fx.EX2.floorCents[p], `Example 2 floor for ${p}`);
  });
  fx.EX3.players.forEach((p) => {
    const got = money.floorDiv(fx.EX3.finalChips[p] * fx.EX3.potCents, fx.EX3.countedChips);
    assert.equal(got, fx.EX3.floorCents[p], `Example 3 floor for ${p}`);
  });
});

test('R6 floorDiv agrees with exact BigInt floor division on 3,000 seeded random integer pairs', () => {
  const rng = mulberry32(20261209);
  const big = (n) => BigInt(n);
  for (let i = 0; i < 3000; i += 1) {
    const magnitude = [1e3, 1e6, 1e9, 1e12, 2 ** 52][Math.floor(rng() * 5)];
    let a = Math.floor(rng() * magnitude);
    let b = 1 + Math.floor(rng() * [10, 5000, 30000, 1e6, 1e9][Math.floor(rng() * 5)]);
    if (rng() < 0.3) a = -a;
    if (rng() < 0.2) b = -b;
    let q = big(a) / big(b); // BigInt division truncates toward zero
    if (big(a) % big(b) !== 0n && (big(a) < 0n) !== (big(b) < 0n)) q -= 1n;
    const got = money.floorDiv(a, b);
    assert.ok(Number.isInteger(got), `floorDiv(${a}, ${b}) must be an integer`);
    if (got !== Number(q)) assert.equal(got, Number(q), `floorDiv(${a}, ${b})`);
  }
});
