'use strict';

/*
 * night.test.js: src/core/night.js (applyAction, derive).
 *
 * The note fixes the action NAMES, the data shape of a night and what derive() returns in words, but not
 * the payload field names or the field names inside derive(). Everything below leans on the assumptions
 * listed at the top of tests/fixtures/worked-examples.js: T1 to T4, A1 to A11 and D1. In short:
 *  - ids go in the `id` field of the creating action (night, player, entry, bust, chip line); pointers
 *    are playerId, entryId, bustId, adjustId. Every action has an integer `at`.
 *  - actions act on the open night; a refusal is { ok:false, error:{ code, message } } and changes nothing.
 *  - derive() gives potCents, entryCount, expectedChips, countedChips, gapChips, gapCents,
 *    rows[{ playerId, entries, paidInCents, status, chips, place }], clock{ levelIndex, running,
 *    remainingMs, blinds, next }, warnings. gap = counted - expected.
 *  - no accepted action leaves negative chips, or an 'out' player with chips (A6): so undoing a rebuy
 *    after the player busted is refused until the bust is undone first.
 *  - CLOCK_TICK stamps clock.savedAt = at (that is what makes "restore at the last saved time" work).
 *  - a typed chip count equal to the current one is not tested (accepting it or refusing it are both fine).
 * Error codes and messages are not asserted beyond "a string code and a non-empty message".
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const night = require('../src/core/night.js');
const schema = require('../src/core/schema.js');
const blinds = require('../src/core/blinds.js');
const money = require('../src/core/money.js');
const fx = require('./fixtures/worked-examples.js');

const { T0, SEC, MIN, NOW, LATER } = fx;
const NIGHT = 'n1';
const apply = night.applyAction;
const empty = () => schema.emptyRoot();
const snap = (x) => JSON.stringify(x);
const nightOf = (root, id) => root.nights[id || NIGHT];
const derive = (root, now) => night.derive(root, NIGHT, now === undefined ? NOW : now);
const row = fx.row;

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

/** Runs `a` against `root`, expects a refusal in the T3 shape, and expects `root` to be untouched. */
function refused(root, a, label) {
  const before = snap(root);
  const result = apply(root, a);
  assert.equal(result.ok, false, `${label}: must be refused`);
  assert.ok(result.error, `${label}: a refusal carries an error`);
  assert.equal(typeof result.error.code, 'string', `${label}: error.code is a string`);
  assert.equal(typeof result.error.message, 'string', `${label}: error.message is a string`);
  assert.ok(result.error.message.length > 0, `${label}: error.message is not empty`);
  assert.equal(snap(root), before, `${label}: a refused action must not change the root`);
  return result;
}

/** Players added, a night started with `over` rules, and everybody seated. */
function seated(players, over) {
  const s = new fx.Script();
  s.addPlayers(...players).start(over).seat(...players);
  return { s, root: s.run(apply, empty()) };
}

/** Example 1, played up to the close, still open. */
function example1() {
  const s = new fx.Script();
  fx.playExample1(s);
  return { s, root: s.run(apply, empty()) };
}

/** Example 2 or 3 (pass finalChips), played up to the close, still open. */
function example2(finalChips) {
  const s = new fx.Script();
  fx.playExample2(s, finalChips ? { finalChips } : undefined);
  return { s, root: s.run(apply, empty()) };
}

test('Contract: night.js exports applyAction and derive', () => {
  assert.equal(typeof night.applyAction, 'function');
  assert.equal(typeof night.derive, 'function');
});

/* ================================================================== R1: start a night */

test('R1 a new night with the defaults: clock ready at level 1, pot 0, no players, "5,000 chips = 20.00 EUR"', () => {
  const root = new fx.Script().startDefaults().run(apply, empty());
  assert.equal(root.openNightId, NIGHT);
  const n = nightOf(root);
  assert.equal(n.status, 'open');
  assert.equal(n.createdAt, T0);
  assert.equal(n.closedAt, null);
  assert.equal(n.close, null);
  assert.equal(n.rules.buyInCents, 2000);
  assert.equal(n.rules.startingChips, 5000);
  assert.equal(n.rules.levelMs, 15 * MIN);
  assert.deepEqual(n.rules.blinds, fx.DEFAULT_BLINDS);
  ['seats', 'entries', 'busts', 'chipAdjusts'].forEach((list) => {
    assert.deepEqual(n[list], [], `a new night has no ${list}`);
  });
  const d = derive(root);
  assert.equal(d.potCents, 0);
  assert.equal(d.entryCount, 0);
  assert.equal(d.expectedChips, 0);
  assert.equal(d.countedChips, 0);
  assert.equal(d.gapChips, 0);
  assert.deepEqual(d.rows, []);
  assert.equal(d.clock.levelIndex, 0, 'ready at level 1 (index 0)');
  assert.equal(d.clock.running, false, 'ready, not running');
  assert.equal(d.clock.remainingMs, 15 * MIN);
  assert.deepEqual(d.clock.blinds, { sb: 25, bb: 50 });
  assert.deepEqual(d.clock.next, { sb: 50, bb: 100 });
  assert.ok(Array.isArray(d.warnings));
  const line = `${money.formatChips(n.rules.startingChips)} chips = ${fx.euroNumber(money.formatEuro(n.rules.buyInCents))} EUR`;
  assert.equal(line, '5,000 chips = 20.00 EUR');
  fx.assertAllIntegers(d, 'derive');
});

test('R1 a night can start with its own buy-in, starting chips, level length and blind table', () => {
  const custom = { buyInCents: 1500, startingChips: 10000, levelMs: 10 * MIN, blinds: [{ sb: 10, bb: 20 }, { sb: 20, bb: 40 }] };
  const { root } = seated(['A'], custom);
  const n = nightOf(root);
  assert.equal(n.rules.buyInCents, 1500);
  assert.equal(n.rules.startingChips, 10000);
  assert.equal(n.rules.levelMs, 10 * MIN);
  assert.deepEqual(n.rules.blinds, custom.blinds);
  const d = derive(root);
  assert.equal(d.potCents, 1500);
  assert.equal(d.expectedChips, 10000);
  assert.equal(row(d, 'A').chips, 10000);
  assert.equal(d.clock.remainingMs, 10 * MIN);
  assert.deepEqual(d.clock.blinds, { sb: 10, bb: 20 });
  assert.deepEqual(d.clock.next, { sb: 20, bb: 40 });
});

test('R1 START_NIGHT refuses nonsense setup (fractions, zero, negatives, text, empty or broken blind table)', () => {
  const cases = [
    ['zero buy-in', { buyInCents: 0 }],
    ['negative buy-in', { buyInCents: -100 }],
    ['fractional cents', { buyInCents: 2000.5 }],
    ['buy-in as text', { buyInCents: '2000' }],
    ['NaN buy-in', { buyInCents: NaN }],
    ['zero starting chips', { startingChips: 0 }],
    ['negative starting chips', { startingChips: -5 }],
    ['fractional starting chips', { startingChips: 100.5 }],
    ['zero level length', { levelMs: 0 }],
    ['negative level length', { levelMs: -900000 }],
    ['fractional level length', { levelMs: 900000.5 }],
    ['empty blind table', { blinds: [] }],
    ['blind table is text', { blinds: 'x' }],
    ['zero small blind', { blinds: [{ sb: 0, bb: 50 }] }],
    ['fractional big blind', { blinds: [{ sb: 25, bb: 50.5 }] }],
    ['level without a big blind', { blinds: [{ sb: 25 }] }],
  ];
  cases.forEach(([label, over]) => {
    const a = fx.action('START_NIGHT', { id: NIGHT, rules: fx.rules(over) }, T0);
    refused(empty(), a, label);
  });
});

test('R1 START_NIGHT with no or partial rules falls back on settings.defaults', () => {
  const root = fx.clone(empty());
  root.settings.defaults = { buyInCents: 1000, startingChips: 2000, levelMinutes: 10, blinds: [{ sb: 10, bb: 20 }, { sb: 20, bb: 40 }] };
  const whole = apply(root, fx.action('START_NIGHT', { id: NIGHT }, T0));
  assert.equal(whole.ok, true);
  const n = nightOf(whole.root);
  assert.equal(n.rules.buyInCents, 1000);
  assert.equal(n.rules.startingChips, 2000);
  assert.equal(n.rules.levelMs, 10 * MIN);
  assert.deepEqual(n.rules.blinds, root.settings.defaults.blinds);
  const partial = apply(root, fx.action('START_NIGHT', { id: NIGHT, rules: { buyInCents: 1500 } }, T0));
  assert.equal(partial.ok, true);
  const p = nightOf(partial.root);
  assert.equal(p.rules.buyInCents, 1500, 'what was given wins');
  assert.equal(p.rules.startingChips, 2000, 'what was not given comes from the defaults');
  assert.equal(p.rules.levelMs, 10 * MIN);
});

test('R1 only one night can be open at a time', () => {
  const root = new fx.Script().startDefaults().run(apply, empty());
  refused(root, fx.action('START_NIGHT', { id: 'n2' }, LATER), 'second START_NIGHT while n1 is open');
});

/* ================================================================== purity of applyAction and derive */

test('Purity: applyAction returns a new root, leaves the old one untouched and is deterministic (every step of Example 1)', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  let root = empty();
  s.take().forEach((a, i) => {
    const before = snap(root);
    const first = apply(root, a);
    assert.equal(first.ok, true, `step ${i} ${a.type}: ${JSON.stringify(first.error)}`);
    assert.equal(snap(root), before, `step ${i} ${a.type}: the old root was changed`);
    assert.notEqual(first.root, root, `step ${i} ${a.type}: must return a new root`);
    const second = apply(root, a);
    assert.deepEqual(second.root, first.root, `step ${i} ${a.type}: same input, same output`);
    if (first.root.nights[NIGHT]) {
      const d1 = night.derive(first.root, NIGHT, NOW);
      const before2 = snap(first.root);
      const d2 = night.derive(first.root, NIGHT, NOW);
      assert.deepEqual(d1, d2, 'derive is deterministic');
      assert.equal(snap(first.root), before2, 'derive must not change the root');
    }
    root = first.root;
  });
});

test('Purity: unknown action types and actions without a whole-number timestamp are refused', () => {
  const root = new fx.Script().addPlayer('A').run(apply, empty());
  refused(root, fx.action('NO_SUCH_ACTION', {}, LATER), 'unknown type');
  refused(root, { at: LATER, id: 'p9', name: 'Z' }, 'no type');
  refused(root, null, 'null action');
  refused(root, 'ADD_PLAYER', 'text instead of an action');
  [undefined, 1.5, '1000', NaN, null].forEach((bad) => {
    const a = { type: 'ADD_PLAYER', id: 'p9', name: 'Zed', at: bad };
    if (bad === undefined) delete a.at;
    refused(root, a, `ADD_PLAYER with at = ${String(bad)}`);
  });
});

test('A1 every night action is refused when no night is open', () => {
  const root = new fx.Script().addPlayers('A', 'B').run(apply, empty());
  const actions = [
    fx.action('SEAT_PLAYER', { id: 'x1', playerId: 'A' }),
    fx.action('REBUY', { id: 'x2', playerId: 'A' }),
    fx.action('VOID_ENTRY', { entryId: 'x1' }),
    fx.action('BUST', { id: 'x3', adjustId: 'x4', playerId: 'A' }),
    fx.action('VOID_BUST', { bustId: 'x3' }),
    fx.action('ADJUST_CHIPS', { id: 'x5', playerId: 'A', delta: 100 }),
    fx.action('SET_CHIPS', { id: 'x6', playerId: 'A', chips: 100 }),
    fx.action('VOID_CHIP_ADJUST', { adjustId: 'x5' }),
    fx.action('CLOCK_START', {}),
    fx.action('CLOCK_PAUSE', {}),
    fx.action('CLOCK_RESUME', {}),
    fx.action('CLOCK_NEXT', {}),
    fx.action('CLOCK_PREV', {}),
    fx.action('CLOCK_TICK', {}),
    fx.action('EDIT_BLINDS', { blinds: [{ sb: 10, bb: 20 }] }),
    fx.action('CLOSE_NIGHT', { mode: 'finishing', payouts: { A: 0, B: 0 }, override: null }),
  ];
  actions.forEach((a) => refused(root, a, `${a.type} with no open night`));
});

/* ================================================================== R2: add players at any time */

test('R2 add three players, add a 4th mid-level: the clock keeps running and nothing resets', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C');
  s.at(T0 + 10 * SEC).clockStart();
  let root = s.run(apply, empty());
  const before = derive(root, T0 + 70 * SEC);
  assert.equal(before.clock.remainingMs, 15 * MIN - 60 * SEC);
  s.at(T0 + 70 * SEC).addPlayer('D').seat('D');
  root = s.run(apply, root);
  const d = derive(root, T0 + 100 * SEC);
  assert.equal(d.clock.running, true, 'still running');
  assert.equal(d.clock.levelIndex, 0, 'still level 1');
  assert.equal(d.clock.remainingMs, 15 * MIN - 90 * SEC, 'the countdown never reset');
  assert.equal(d.entryCount, 4);
  assert.equal(d.potCents, 8000);
  assert.equal(d.rows.length, 4);
  ['A', 'B', 'C', 'D'].forEach((p) => {
    assert.equal(row(d, p).chips, 5000, `${p} has the starting chips`);
    assert.equal(row(d, p).status, 'in');
  });
});

test('Edge: same name typed twice: the second is refused, no duplicate player (R2)', () => {
  const root = new fx.Script().addPlayer('p1', 'Tara').run(apply, empty());
  ['Tara', 'tara', '  TARA  ', 'tARA'].forEach((typed) => {
    refused(root, fx.action('ADD_PLAYER', { id: 'p2', name: typed }, LATER), `typing ${JSON.stringify(typed)}`);
  });
  assert.equal(Object.keys(root.players).length, 1);
  const other = apply(root, fx.action('ADD_PLAYER', { id: 'p2', name: 'Sam' }, LATER));
  assert.equal(other.ok, true, 'a different name is fine');
  assert.equal(Object.keys(other.root.players).length, 2);
});

test('R2 names are stored trimmed, blank names are refused, players can be added with no night open', () => {
  const root = new fx.Script().at(T0 + 5 * SEC).addPlayer('p1', '  Niall ').run(apply, empty());
  assert.equal(root.openNightId, null, 'no night is open');
  assert.equal(root.players.p1.name, 'Niall');
  assert.equal(root.players.p1.id, 'p1');
  assert.equal(root.players.p1.createdAt, T0 + 5 * SEC);
  ['', '   ', undefined, null, 42].forEach((name) => {
    refused(root, fx.action('ADD_PLAYER', { id: 'p2', name }, LATER), `name ${JSON.stringify(name)}`);
  });
});

test('R2 seating an unknown player, or a player who is already in the night, is refused', () => {
  const { root } = seated(['A', 'B']);
  refused(root, fx.action('SEAT_PLAYER', { id: 'z1', playerId: 'ghost' }), 'unknown player');
  refused(root, fx.action('SEAT_PLAYER', { id: 'z2', playerId: 'A' }), 'A is already seated (use a rebuy)');
  assert.equal(nightOf(root).seats.length, 2);
  assert.deepEqual(nightOf(root).seats, ['A', 'B'], 'seats keep the join order');
});

test('R2 RENAME_PLAYER renames, refuses a name another player already has, allows a case change of its own name', () => {
  const root = new fx.Script().addPlayers('p1', 'p2').run(apply, empty());
  const ok = apply(root, fx.action('RENAME_PLAYER', { playerId: 'p1', name: 'Una' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.root.players.p1.name, 'Una');
  refused(ok.root, fx.action('RENAME_PLAYER', { playerId: 'p2', name: 'una' }), 'rename onto an existing name');
  refused(ok.root, fx.action('RENAME_PLAYER', { playerId: 'ghost', name: 'Zed' }), 'rename an unknown player');
  const caseChange = apply(ok.root, fx.action('RENAME_PLAYER', { playerId: 'p1', name: 'UNA' }));
  assert.equal(caseChange.ok, true, 'changing the case of your own name is allowed');
  assert.equal(caseChange.root.players.p1.name, 'UNA');
});

test('Edge: add a player after others have busted: the late joiner is in with the starting chips, the busted stay out', () => {
  const { s, root } = seated(['A', 'B', 'C']);
  s.bust('B');
  s.addPlayer('D').seat('D');
  const after = s.run(apply, root);
  const d = derive(after);
  assert.equal(row(d, 'D').status, 'in');
  assert.equal(row(d, 'D').chips, 5000);
  assert.equal(row(d, 'B').status, 'out');
  assert.equal(row(d, 'B').chips, 0);
  assert.equal(d.entryCount, 4);
  assert.equal(d.potCents, 8000);
  assert.equal(d.expectedChips, 20000);
  assert.equal(d.countedChips, 15000, 'B took 5,000 chips off the table with the bust');
  assert.equal(d.gapChips, -5000);
  assert.deepEqual(fx.placeOrder(d), ['A', 'C', 'D', 'B'], 'in by chips (ties: joined first), the busted last');
});

/* ================================================================== R3: entries ledger */

test('R3 4 players plus 1 rebuy: 5 entries, pot 100 EUR, 25,000 chips expected; undo the rebuy: 4 entries, 80 EUR, 20,000, the voided line still shows', () => {
  const { s, root } = seated(['A', 'B', 'C', 'D']);
  s.rebuy('B');
  const withRebuy = s.run(apply, root);
  let d = derive(withRebuy);
  assert.equal(d.entryCount, 5);
  assert.equal(d.potCents, 10000);
  assert.equal(d.expectedChips, 25000);
  assert.equal(d.countedChips, 25000);
  assert.equal(d.gapChips, 0);
  s.voidLastEntry('B');
  const undone = s.run(apply, withRebuy);
  d = derive(undone);
  assert.equal(d.entryCount, 4);
  assert.equal(d.potCents, 8000);
  assert.equal(d.expectedChips, 20000);
  assert.equal(d.countedChips, 20000);
  assert.equal(d.gapChips, 0);
  const entries = nightOf(undone).entries;
  assert.equal(entries.length, 5, 'the voided line stays in the ledger');
  const voided = entries.filter((e) => e.voidedAt !== null);
  assert.equal(voided.length, 1);
  assert.equal(voided[0].kind, 'rebuy');
  assert.equal(voided[0].playerId, 'B');
  assert.equal(voided[0].voidedAt, s.lastAt, 'voidedAt is the time of the undo');
  assert.equal(entries.filter((e) => e.voidedAt === null).length, 4);
});

test('R3 every entry has an id, a kind, a time and a player, and starts valid', () => {
  const { s, root } = seated(['A', 'B', 'C']);
  s.rebuy('A');
  const after = s.run(apply, root);
  const entries = nightOf(after).entries;
  assert.equal(entries.length, 4);
  const ids = new Set();
  let lastAt = 0;
  entries.forEach((e, i) => {
    assert.equal(typeof e.id, 'string');
    assert.ok(!ids.has(e.id), 'entry ids are unique');
    ids.add(e.id);
    assert.ok(['buyin', 'rebuy'].includes(e.kind), `kind ${e.kind}`);
    assert.equal(e.kind, i < 3 ? 'buyin' : 'rebuy');
    assert.ok(Number.isInteger(e.at) && e.at >= T0, 'a whole-number time');
    assert.ok(e.at > lastAt, 'entries are in time order');
    lastAt = e.at;
    assert.equal(e.voidedAt, null);
    assert.equal(typeof e.playerId, 'string');
  });
});

test('R3 a rebuy adds one entry, one more buy-in owed and the same starting chips', () => {
  const { s, root } = seated(['A', 'B']);
  s.rebuy('B');
  const d = derive(s.run(apply, root));
  assert.equal(row(d, 'B').entries, 2);
  assert.equal(row(d, 'B').paidInCents, 4000);
  assert.equal(row(d, 'B').chips, 10000);
  assert.equal(row(d, 'A').entries, 1);
  assert.equal(row(d, 'A').paidInCents, 2000);
  assert.equal(row(d, 'A').chips, 5000);
  assert.equal(d.expectedChips, 15000);
  assert.equal(d.countedChips, 15000);
});

test('R3 undoing the same entry twice, an unknown entry, or a rebuy for someone not seated is refused', () => {
  const { s, root } = seated(['A']);
  s.addPlayer('B');
  const withB = s.run(apply, root);
  const entryId = s.entries.A[0];
  s.voidEntry(entryId);
  const voided = s.run(apply, withB);
  refused(voided, fx.action('VOID_ENTRY', { entryId }), 'void the same entry twice');
  refused(withB, fx.action('VOID_ENTRY', { entryId: 'nope' }), 'void an unknown entry');
  refused(withB, fx.action('REBUY', { id: 'r1', playerId: 'B' }), 'rebuy for a player who was never seated');
  refused(withB, fx.action('REBUY', { id: 'r2', playerId: 'ghost' }), 'rebuy for an unknown player');
});

test('R3 undoing a player\'s only buy-in takes that player out of the night', () => {
  const { s, root } = seated(['A', 'B', 'C']);
  s.voidLastEntry('A');
  const after = s.run(apply, root);
  const d = derive(after);
  assert.equal(d.rows.length, 2);
  assert.equal(d.rows.find((r) => r.playerId === 'A'), undefined, 'A has no valid entry, so no row');
  assert.equal(d.entryCount, 2);
  assert.equal(d.potCents, 4000);
  assert.equal(d.expectedChips, 10000);
  assert.equal(nightOf(after).entries.length, 3, 'the voided buy-in is still in the ledger');
});

test('R3 undoing a rebuy that would leave the player with negative chips is refused until the bust is undone first', () => {
  const { s, root } = seated(['A', 'B']);
  s.rebuy('A').bust('A');
  const busted = s.run(apply, root);
  assert.equal(row(derive(busted), 'A').chips, 0);
  const rebuyId = s.entries.A[1];
  refused(busted, fx.action('VOID_ENTRY', { entryId: rebuyId }), 'undo the rebuy after the 10,000 chips were busted away');
  s.voidBust('A').voidEntry(rebuyId);
  const fixed = s.run(apply, busted);
  const d = derive(fixed);
  assert.equal(row(d, 'A').chips, 5000);
  assert.equal(row(d, 'A').status, 'in');
  assert.equal(row(d, 'A').entries, 1);
});

test('Edge: a night with a rebuy that is later undone: expected chips drop, the gap does not move (R3, R10)', () => {
  const { s, root } = seated(['A', 'B', 'C']);
  s.setChips('C', 4200);
  const base = s.run(apply, root);
  let d = derive(base);
  assert.equal(d.expectedChips, 15000);
  assert.equal(d.countedChips, 14200);
  assert.equal(d.gapChips, -800);
  assert.equal(d.gapCents, -320, '-800 chips x 0.4 cent');
  s.rebuy('B');
  const withRebuy = s.run(apply, base);
  d = derive(withRebuy);
  assert.equal(d.expectedChips, 20000);
  assert.equal(d.countedChips, 19200);
  assert.equal(d.gapChips, -800, 'a rebuy moves expected and counted together');
  s.voidLastEntry('B');
  const undone = s.run(apply, withRebuy);
  d = derive(undone);
  assert.equal(d.expectedChips, 15000, 'expected chips drop back');
  assert.equal(d.countedChips, 14200, 'and so do the counted chips');
  assert.equal(d.gapChips, -800, 'the gap did not move');
  assert.equal(d.gapCents, -320);
});

/* ================================================================== R4: blind timer through the actions */

test('R4 CLOCK_START, CLOCK_PAUSE and CLOCK_RESUME: pausing 30 s loses nothing and gains nothing', () => {
  const s = new fx.Script();
  s.startDefaults();
  s.at(T0 + 10 * SEC).clockStart();
  s.at(T0 + 60 * SEC).clockPause();
  let root = s.run(apply, empty());
  let d = derive(root, T0 + 10 * MIN);
  assert.equal(d.clock.running, false);
  assert.equal(d.clock.levelIndex, 0);
  assert.equal(d.clock.remainingMs, 15 * MIN - 50 * SEC, 'it ran for 50 s, then froze');
  s.at(T0 + 90 * SEC).clockResume();
  root = s.run(apply, root);
  d = derive(root, T0 + 90 * SEC);
  assert.equal(d.clock.running, true);
  assert.equal(d.clock.remainingMs, 15 * MIN - 50 * SEC, 'the 30 s pause cost nothing');
  d = derive(root, T0 + 100 * SEC);
  assert.equal(d.clock.remainingMs, 15 * MIN - 60 * SEC);
});

test('R4 CLOCK_NEXT and CLOCK_PREV change the level, restart the countdown and show the blinds now and next', () => {
  const s = new fx.Script();
  s.startDefaults().at(T0 + 10 * SEC).clockStart().at(T0 + 100 * SEC).clockNext();
  let root = s.run(apply, empty());
  let d = derive(root, T0 + 100 * SEC);
  assert.equal(d.clock.levelIndex, 1);
  assert.deepEqual(d.clock.blinds, { sb: 50, bb: 100 });
  assert.deepEqual(d.clock.next, { sb: 75, bb: 150 });
  assert.equal(d.clock.remainingMs, 15 * MIN, 'next level restarts the countdown');
  assert.equal(d.clock.running, true);
  d = derive(root, T0 + 130 * SEC);
  assert.equal(d.clock.remainingMs, 15 * MIN - 30 * SEC);
  s.at(T0 + 200 * SEC).clockPrev();
  root = s.run(apply, root);
  d = derive(root, T0 + 200 * SEC);
  assert.equal(d.clock.levelIndex, 0);
  assert.deepEqual(d.clock.blinds, { sb: 25, bb: 50 });
  assert.deepEqual(d.clock.next, { sb: 50, bb: 100 });
  assert.equal(d.clock.remainingMs, 15 * MIN);
});

test('R4 after the last level the last level repeats (CLOCK_NEXT past the end of a 3 level table)', () => {
  const table = [{ sb: 10, bb: 20 }, { sb: 20, bb: 40 }, { sb: 40, bb: 80 }];
  const s = new fx.Script();
  s.start({ blinds: table, levelMs: 10 * MIN }).at(T0 + 10 * SEC).clockStart();
  for (let i = 0; i < 5; i += 1) s.clockNext();
  const root = s.run(apply, empty());
  const d = derive(root, s.lastAt);
  assert.equal(d.clock.levelIndex, 2, 'stays on the last level');
  assert.deepEqual(d.clock.blinds, { sb: 40, bb: 80 });
  assert.ok(d.clock.next === null || (d.clock.next.sb === 40 && d.clock.next.bb === 80), 'there is no later level: null or the last again');
  assert.equal(d.clock.remainingMs, 10 * MIN, 'and each press restarts the full level');
});

test('R4 CLOCK_TICK when a level has run out starts the next one (the alert moment)', () => {
  const start = T0 + 10 * SEC;
  const s = new fx.Script();
  s.startDefaults().at(start).clockStart().at(start + 15 * MIN - 1).clockTick();
  let root = s.run(apply, empty());
  assert.equal(nightOf(root).clock.levelIndex, 0, '1 ms before the end it is still level 1');
  s.at(start + 15 * MIN).clockTick();
  root = s.run(apply, root);
  assert.equal(nightOf(root).clock.levelIndex, 1, 'at the end the next level starts');
  const d = derive(root, start + 15 * MIN);
  assert.equal(d.clock.levelIndex, 1);
  assert.equal(d.clock.remainingMs, 15 * MIN);
  assert.equal(d.clock.running, true);
  assert.equal(nightOf(root).clock.savedAt, start + 15 * MIN, 'a tick is a save');
});

test('Edge: tab asleep for 40 minutes, then one CLOCK_TICK catches up several levels (R4)', () => {
  const start = T0 + 10 * SEC;
  const s = new fx.Script();
  s.startDefaults().at(start).clockStart().at(start + 40 * MIN).clockTick();
  const root = s.run(apply, empty());
  assert.equal(nightOf(root).clock.levelIndex, 2);
  const d = derive(root, start + 40 * MIN);
  assert.equal(d.clock.levelIndex, 2);
  assert.deepEqual(d.clock.blinds, { sb: 75, bb: 150 });
  assert.deepEqual(d.clock.next, { sb: 100, bb: 200 });
  assert.equal(d.clock.remainingMs, 5 * MIN);
  assert.equal(d.clock.running, true);
});

test('R4 CLOCK_TICK on a paused clock changes neither the level nor the time left', () => {
  const start = T0 + 10 * SEC;
  const s = new fx.Script();
  s.startDefaults().at(start).clockStart().at(start + 60 * SEC).clockPause().at(start + 10 * MIN).clockTick();
  const root = s.run(apply, empty());
  const d = derive(root, start + 10 * MIN);
  assert.equal(d.clock.levelIndex, 0);
  assert.equal(d.clock.running, false);
  assert.equal(d.clock.remainingMs, 15 * MIN - 60 * SEC);
});

test('R4 EDIT_BLINDS replaces the table and leaves the running clock alone', () => {
  const start = T0 + 10 * SEC;
  const table = [{ sb: 10, bb: 20 }, { sb: 20, bb: 40 }];
  const s = new fx.Script();
  s.startDefaults().at(start).clockStart().at(start + 30 * SEC).editBlinds(table);
  const root = s.run(apply, empty());
  assert.deepEqual(nightOf(root).rules.blinds, table);
  assert.equal(nightOf(root).rules.levelMs, 15 * MIN, 'the level length is not part of a blind edit');
  const d = derive(root, start + 30 * SEC);
  assert.equal(d.clock.running, true);
  assert.equal(d.clock.levelIndex, 0);
  assert.equal(d.clock.remainingMs, 15 * MIN - 30 * SEC);
  assert.deepEqual(d.clock.blinds, { sb: 10, bb: 20 });
  assert.deepEqual(d.clock.next, { sb: 20, bb: 40 });
});

test('R4 EDIT_BLINDS refuses a table that is empty, not a list, or has a broken level', () => {
  const root = new fx.Script().startDefaults().run(apply, empty());
  const bad = [[], 'x', null, undefined, [{ sb: 0, bb: 50 }], [{ sb: -5, bb: 10 }], [{ sb: 25, bb: 50.5 }], [{ sb: 25 }], [{ sb: '25', bb: '50' }]];
  bad.forEach((blindsValue, i) => {
    refused(root, fx.action('EDIT_BLINDS', { blinds: blindsValue }), `blind table #${i}`);
  });
});

test('R4 EDIT_BLINDS to a shorter table pulls the current level back onto the last level of the new table', () => {
  const s = new fx.Script();
  s.startDefaults().at(T0 + 10 * SEC).clockStart();
  for (let i = 0; i < 5; i += 1) s.clockNext();
  s.editBlinds([{ sb: 10, bb: 20 }, { sb: 20, bb: 40 }, { sb: 40, bb: 80 }]);
  const root = s.run(apply, empty());
  const d = derive(root, s.lastAt);
  assert.equal(d.clock.levelIndex, 2);
  assert.deepEqual(d.clock.blinds, { sb: 40, bb: 80 });
  assert.ok(nightOf(root).clock.levelIndex <= 2, 'the stored level is in range too');
});

/* ================================================================== R5: player status */

test('R5 bust A then B: both out in bust order (A first, B below) and B ranks above A', () => {
  const { s, root } = seated(['A', 'B', 'C', 'D']);
  s.bust('A').bust('B');
  const after = s.run(apply, root);
  const d = derive(after);
  assert.equal(row(d, 'A').status, 'out');
  assert.equal(row(d, 'B').status, 'out');
  assert.equal(row(d, 'A').chips, 0);
  assert.equal(row(d, 'B').chips, 0);
  assert.equal(row(d, 'C').status, 'in');
  assert.equal(row(d, 'D').status, 'in');
  assert.ok(row(d, 'B').place < row(d, 'A').place, 'the last to bust takes the best place among the busted');
  assert.deepEqual(fx.placeOrder(d), ['C', 'D', 'B', 'A']);
  const n = nightOf(after);
  assert.deepEqual(n.busts.map((b) => b.playerId), ['A', 'B'], 'bust order is recorded');
  assert.ok(n.busts[0].at < n.busts[1].at);
  assert.equal(n.busts.every((b) => b.voidedAt === null), true);
  const bustLines = n.chipAdjusts.filter((x) => x.reason === 'bust');
  assert.equal(bustLines.length, 2);
  bustLines.forEach((x) => assert.equal(x.delta, -5000));
});

test('R5 undo B\'s bust: B is back in with the chips B had, A stays out, the voided bust still shows', () => {
  const { s, root } = seated(['A', 'B', 'C', 'D']);
  s.adjust('B', 500).adjust('C', -500); // B holds 5,500, C 4,500
  s.bust('A').bust('B');
  const busted = s.run(apply, root);
  assert.equal(row(derive(busted), 'B').chips, 0);
  s.voidBust('B');
  const after = s.run(apply, busted);
  const d = derive(after);
  assert.equal(row(d, 'B').status, 'in');
  assert.equal(row(d, 'B').chips, 5500, 'the chips B had');
  assert.equal(row(d, 'A').status, 'out');
  assert.equal(row(d, 'A').chips, 0);
  assert.deepEqual(fx.placeOrder(d), ['B', 'D', 'C', 'A']);
  const n = nightOf(after);
  assert.equal(n.busts.length, 2, 'the voided bust stays in the list');
  assert.notEqual(n.busts.find((b) => b.playerId === 'B').voidedAt, null);
  const validForB = n.chipAdjusts.filter((x) => x.playerId === 'B' && x.voidedAt === null);
  assert.deepEqual(validForB.map((x) => x.reason), ['manual'], 'the chip line the bust made is void too');
});

test('Edge: rebuy after a bust puts the player back in with the starting chips and the order recalculates (R5)', () => {
  const { s, root } = seated(['A', 'B', 'C', 'D']);
  s.bust('A').bust('B');
  const busted = s.run(apply, root);
  s.rebuy('A');
  const after = s.run(apply, busted);
  const d = derive(after);
  assert.equal(row(d, 'A').status, 'in');
  assert.equal(row(d, 'A').chips, 5000);
  assert.equal(row(d, 'A').entries, 2);
  assert.equal(row(d, 'A').paidInCents, 4000);
  assert.equal(row(d, 'B').status, 'out');
  assert.deepEqual(fx.placeOrder(d), ['A', 'C', 'D', 'B'], 'A is back in; tied on chips, A joined first');
  assert.equal(d.entryCount, 5);
  assert.equal(d.expectedChips, 25000);
  assert.equal(d.countedChips, 15000);
  assert.equal(d.gapChips, -10000);
});

test('Edge: undo a bust: the chips come back, in the same night, whatever the stack was (R5)', () => {
  const { s, root } = seated(['A', 'B']);
  s.adjust('A', 2300).adjust('B', -2300).bust('A');
  const busted = s.run(apply, root);
  const bustLine = nightOf(busted).chipAdjusts.filter((x) => x.reason === 'bust');
  assert.equal(bustLine.length, 1);
  assert.equal(bustLine[0].playerId, 'A');
  assert.equal(bustLine[0].delta, -7300, 'a bust takes the whole stack');
  assert.equal(row(derive(busted), 'A').chips, 0);
  s.voidBust('A');
  const back = s.run(apply, busted);
  assert.equal(row(derive(back), 'A').chips, 7300);
  assert.equal(row(derive(back), 'A').status, 'in');
  assert.equal(derive(back).gapChips, 0);
});

test('R5 busting a player who is already out, who is unknown, or who is not in the night is refused', () => {
  const { s, root } = seated(['A', 'B']);
  s.addPlayer('C');
  s.bust('A');
  const after = s.run(apply, root);
  refused(after, fx.action('BUST', { id: 'bx1', adjustId: 'bx2', playerId: 'A' }), 'A is already out');
  refused(after, fx.action('BUST', { id: 'bx3', adjustId: 'bx4', playerId: 'ghost' }), 'unknown player');
  refused(after, fx.action('BUST', { id: 'bx5', adjustId: 'bx6', playerId: 'C' }), 'C is not in the night');
});

test('R5 players still in rank by chips, and a tie goes to whoever joined first', () => {
  const abc = seated(['A', 'B', 'C']);
  abc.s.adjust('B', 1000).adjust('C', -1000);
  const ranked = abc.s.run(apply, abc.root);
  assert.deepEqual(fx.placeOrder(derive(ranked)), ['B', 'A', 'C'], 'B 6,000, A 5,000, C 4,000');
  abc.s.adjust('B', -1000).adjust('C', 1000);
  const tied = abc.s.run(apply, ranked);
  assert.deepEqual(fx.placeOrder(derive(tied)), ['A', 'B', 'C'], 'all on 5,000: join order');
  const cab = seated(['C', 'A', 'B']);
  assert.deepEqual(fx.placeOrder(derive(cab.root)), ['C', 'A', 'B'], 'join order follows the seating, not the names');
  const places = derive(tied).rows.map((r) => r.place).sort();
  assert.deepEqual(places, [1, 2, 3], 'places are 1, 2, 3 with no gaps or repeats');
});

test('R5 the last valid event decides in or out: bust, rebuy, then undo the rebuy leaves the player out', () => {
  const { s, root } = seated(['A', 'B']);
  s.bust('A');
  const busted = s.run(apply, root);
  s.rebuy('A');
  const back = s.run(apply, busted);
  assert.equal(row(derive(back), 'A').status, 'in');
  s.voidLastEntry('A');
  const out = s.run(apply, back);
  const d = derive(out);
  assert.equal(row(d, 'A').status, 'out');
  assert.equal(row(d, 'A').chips, 0);
  assert.equal(row(d, 'A').entries, 1);
});

test('R5 undoing a bust that does not exist, or one that is already undone, is refused', () => {
  const { s, root } = seated(['A', 'B']);
  s.bust('A');
  const busted = s.run(apply, root);
  const bustId = nightOf(busted).busts[0].id;
  refused(busted, fx.action('VOID_BUST', { bustId: 'nope' }), 'unknown bust');
  s.voidBust('A');
  const back = s.run(apply, busted);
  refused(back, fx.action('VOID_BUST', { bustId }), 'bust already undone');
});

/* ================================================================== the worked examples as chip rows */

test('Example 1: chip rows, entries, paid in, status and places after the busts (R3, R5, R10)', () => {
  const { root } = example1();
  const d = derive(root);
  const ex = fx.EX1;
  assert.equal(d.entryCount, ex.entryCount);
  assert.equal(d.potCents, ex.potCents);
  assert.equal(d.expectedChips, ex.expectedChips);
  assert.equal(d.countedChips, ex.countedChips);
  assert.equal(d.gapChips, ex.gapChips);
  assert.equal(d.gapCents + 0, 0);
  assert.equal(d.rows.length, 5);
  ex.players.forEach((p) => {
    const r = row(d, p);
    assert.equal(r.entries, ex.entries[p], `${p} entries`);
    assert.equal(r.paidInCents, ex.paidInCents[p], `${p} paid in`);
    assert.equal(r.chips, ex.finalChips[p], `${p} chips`);
    assert.equal(r.status, p === 'A' ? 'in' : 'out', `${p} status`);
  });
  assert.deepEqual(fx.placeOrder(d), ex.places, 'A wins, C is second, then B, D, E in reverse bust order');
  fx.assertAllIntegers(d, 'Example 1 derive');
});

test('Example 2: nobody out, chips as counted, gap 0, order by chips (R10)', () => {
  const { root } = example2();
  const d = derive(root);
  const ex = fx.EX2;
  assert.equal(d.entryCount, 6);
  assert.equal(d.potCents, ex.potCents);
  assert.equal(d.expectedChips, ex.expectedChips);
  assert.equal(d.countedChips, ex.countedChips);
  assert.equal(d.gapChips, 0);
  ex.players.forEach((p) => {
    assert.equal(row(d, p).chips, ex.finalChips[p], `${p} chips`);
    assert.equal(row(d, p).status, 'in');
  });
  assert.equal(row(d, 'B').entries, 2);
  assert.deepEqual(fx.placeOrder(d), ['A', 'B', 'C', 'D', 'E']);
  fx.assertAllIntegers(d, 'Example 2 derive');
});

test('Example 3: E counted at 696 shows a gap of -100 chips = -0.40 EUR (R6, R10, D7)', () => {
  const { root } = example2(fx.EX3.finalChips);
  const d = derive(root);
  assert.equal(row(d, 'E').chips, 696);
  assert.equal(d.expectedChips, 30000);
  assert.equal(d.countedChips, 29900);
  assert.equal(d.gapChips, -100);
  assert.equal(d.gapCents, -40);
  assert.equal(d.potCents, 12000);
  fx.assertAllIntegers(d, 'Example 3 derive');
});

/* ================================================================== R6: close the night */

test('R6 Example 1 closes in finishing mode: status, payouts, placements and time are recorded', () => {
  const { s, root } = example1();
  s.close('finishing', fx.EX1.payoutCents);
  const closed = s.run(apply, root);
  assert.equal(closed.openNightId, null);
  const n = nightOf(closed);
  assert.equal(n.status, 'closed');
  assert.equal(n.closedAt, s.lastAt);
  assert.equal(n.close.mode, 'finishing');
  assert.deepEqual(n.close.payouts, fx.EX1.payoutCents);
  assert.deepEqual(n.close.placements, fx.EX1.places);
  assert.equal(n.close.chipOverride, null);
  assert.equal(n.close.at, s.lastAt);
  assert.equal(schema.validateRoot(closed).ok, true);
  const d = derive(closed);
  assert.equal(d.potCents, 12000);
  assert.deepEqual(fx.placeOrder(d), fx.EX1.places, 'a closed night still derives its places');
  fx.assertAllIntegers(nightOf(closed), 'closed night');
});

test('Edge: payouts 1 EUR off the pot: close is refused, the night stays open (R6)', () => {
  const { root } = example1();
  const short = Object.assign({}, fx.EX1.payoutCents, { A: 7700 });
  const over = Object.assign({}, fx.EX1.payoutCents, { A: 7900 });
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'finishing', payouts: short, override: null }), 'payouts 1.00 EUR short');
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'finishing', payouts: over, override: null }), 'payouts 1.00 EUR over');
  assert.equal(root.openNightId, NIGHT);
  assert.equal(nightOf(root).status, 'open');
});

test('R6 Example 2 closes in cash-out mode when the chips reconcile', () => {
  const { s, root } = example2();
  s.close('cashout', fx.EX2.payoutCents);
  const closed = s.run(apply, root);
  const n = nightOf(closed);
  assert.equal(n.status, 'closed');
  assert.equal(n.close.mode, 'cashout');
  assert.deepEqual(n.close.payouts, fx.EX2.payoutCents);
  assert.equal(n.close.chipOverride, null, 'no gap, so nothing to override');
  assert.equal(closed.openNightId, null);
});

test('R6 D7 Example 3: cash-out is refused while the chips are 100 short and no override is given', () => {
  const { root } = example2(fx.EX3.finalChips);
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'cashout', payouts: fx.EX3.payoutCents, override: null }), 'chip gap, no override');
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'cashout', payouts: fx.EX2.payoutCents, override: null }), 'chip gap, even with the Example 2 payouts');
  assert.equal(root.openNightId, NIGHT);
});

test('R6 Example 3 closes with the recorded override and pays out pro rata on the counted chips', () => {
  const { s, root } = example2(fx.EX3.finalChips);
  s.close('cashout', fx.EX3.payoutCents, { gapChips: -100 });
  const closed = s.run(apply, root);
  const n = nightOf(closed);
  assert.equal(n.status, 'closed');
  assert.deepEqual(n.close.payouts, fx.EX3.payoutCents);
  assert.ok(n.close.chipOverride, 'the override is recorded on the night');
  assert.equal(n.close.chipOverride.gapChips, -100);
  assert.equal(n.close.chipOverride.at, s.lastAt);
  assert.equal(n.close.mode, 'cashout');
});

test('Edge: override used, then the gap fixed: the override is cleared and nothing is recorded (R6)', () => {
  const { s, root } = example2(fx.EX3.finalChips);
  assert.equal(derive(root).gapChips, -100);
  s.setChips('E', 796); // Stan recounts E: the gap is gone
  const fixed = s.run(apply, root);
  assert.equal(derive(fixed).gapChips, 0);
  // closing with no override works, and records none
  const clean = apply(fixed, fx.action('CLOSE_NIGHT', { mode: 'cashout', payouts: fx.EX2.payoutCents, override: null }));
  assert.equal(clean.ok, true, JSON.stringify(clean.error));
  assert.equal(nightOf(clean.root).close.chipOverride, null);
  // an override left over from before is not needed any more, and is not recorded
  const stale = apply(fixed, fx.action('CLOSE_NIGHT', { mode: 'cashout', payouts: fx.EX2.payoutCents, override: { gapChips: -100 } }));
  assert.equal(stale.ok, true, JSON.stringify(stale.error));
  assert.equal(nightOf(stale.root).close.chipOverride, null);
});

test('R6 an override for a gap that is no longer the gap does not apply', () => {
  const { s, root } = example2(fx.EX3.finalChips);
  s.setChips('E', 596); // now 200 short, but the override accepted -100
  const worse = s.run(apply, root);
  assert.equal(derive(worse).gapChips, -200);
  refused(worse, fx.action('CLOSE_NIGHT', { mode: 'cashout', payouts: fx.EX3.payoutCents, override: { gapChips: -100 } }), 'stale override');
});

test('Edge: close with one player only: pot 20 EUR, winner takes all, the night closes (R6)', () => {
  const s = new fx.Script();
  s.addPlayers('A').start().seat('A');
  let root = s.run(apply, empty());
  const d = derive(root);
  assert.equal(d.rows.length, 1);
  assert.equal(row(d, 'A').place, 1);
  assert.equal(d.potCents, 2000);
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'finishing', payouts: { A: 0 }, override: null }), 'nothing paid out of a 20 EUR pot');
  s.close('finishing', { A: 2000 });
  root = s.run(apply, root);
  const n = nightOf(root);
  assert.equal(n.status, 'closed');
  assert.deepEqual(n.close.placements, ['A']);
  assert.deepEqual(n.close.payouts, { A: 2000 });
});

test('Edge: chips differ from the finishing order: finishing mode closes anyway, ignores the gap and records no override (R6)', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.setChips('A', 29900); // 100 chips short, but Example 1 is closed on finishing order
  const root = s.run(apply, empty());
  assert.equal(derive(root).gapChips, -100);
  s.close('finishing', fx.EX1.payoutCents);
  const closed = s.run(apply, root);
  assert.equal(nightOf(closed).status, 'closed');
  assert.equal(nightOf(closed).close.chipOverride, null);
  assert.deepEqual(nightOf(closed).close.payouts, fx.EX1.payoutCents);
});

test('R6 a closed night is read-only, a new night can start, and the same players can join it', () => {
  const { s, root } = example1();
  s.close('finishing', fx.EX1.payoutCents);
  const closed = s.run(apply, root);
  refused(closed, fx.action('SEAT_PLAYER', { id: 'late1', playerId: 'A' }), 'seat into a closed night');
  refused(closed, fx.action('ADJUST_CHIPS', { id: 'late2', playerId: 'A', delta: 100 }), 'chip step on a closed night');
  s.nightId = 'n2';
  s.start().seat('A', 'C');
  const second = s.run(apply, closed);
  assert.equal(second.openNightId, 'n2');
  assert.equal(nightOf(second, 'n1').status, 'closed');
  assert.equal(nightOf(second, 'n2').status, 'open');
  assert.equal(nightOf(second, 'n2').entries.length, 2);
  assert.deepEqual(nightOf(second, 'n1').close.payouts, fx.EX1.payoutCents, 'the closed night is untouched');
  assert.equal(Object.keys(second.players).length, 5, 'no second copy of A or C');
});

test('R6 CLOSE_NIGHT refuses an unknown mode, negative payouts and payouts that are not whole cents', () => {
  const { root } = example1();
  const negative = Object.assign({}, fx.EX1.payoutCents, { A: 8000, B: -200 }); // still adds to 12,000
  const fraction = Object.assign({}, fx.EX1.payoutCents, { A: 7800.5, C: 4199.5 }); // still adds to 12,000
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'chop', payouts: fx.EX1.payoutCents, override: null }), 'unknown mode');
  refused(root, fx.action('CLOSE_NIGHT', { payouts: fx.EX1.payoutCents, override: null }), 'no mode');
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'finishing', payouts: negative, override: null }), 'negative payout');
  refused(root, fx.action('CLOSE_NIGHT', { mode: 'finishing', payouts: fraction, override: null }), 'half-cent payouts');
});

/* ================================================================== R8: survives refresh, crash, closed browser */

test('R8 the whole root survives a JSON round trip unchanged, chips included, and derives the same (mid-night, cash-out, closed)', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.at(T0 + 500 * SEC).clockStart().at(T0 + 600 * SEC).clockTick();
  const midNight = s.run(apply, empty());
  const e2 = example2();
  s.close('finishing', fx.EX1.payoutCents);
  const closed = s.run(apply, midNight);
  [midNight, e2.root, closed].forEach((root, i) => {
    const copy = JSON.parse(JSON.stringify(root));
    assert.deepEqual(copy, root, `root #${i}: JSON round trip changed something (undefined, NaN or a non-JSON value?)`);
    assert.deepEqual(night.derive(copy, NIGHT, NOW), night.derive(root, NIGHT, NOW), `root #${i}: derive differs after the round trip`);
  });
});

test('R8 reload mid-level: the clock comes back paused at the last saved time, within 5 s of where it was', () => {
  const start = T0 + 10 * SEC;
  const s = new fx.Script();
  s.startDefaults().at(start).clockStart().at(start + 5 * SEC).clockTick().at(start + 10 * SEC).clockTick().at(start + 15 * SEC).clockTick();
  const root = s.run(apply, empty());
  const saved = JSON.parse(JSON.stringify(nightOf(root).clock));
  assert.equal(saved.savedAt, start + 15 * SEC, 'the last 5 s save');
  const restored = blinds.restoreClock(saved);
  assert.equal(restored.running, false);
  assert.equal(restored.levelIndex, 0);
  assert.equal(blinds.remainingMs(restored, start + 20 * SEC), 15 * MIN - 15 * SEC);
  const trueRemaining = 15 * MIN - 18 * SEC; // the browser was killed 18 s after the start
  assert.ok(Math.abs(blinds.remainingMs(restored, start + 18 * SEC) - trueRemaining) <= 5 * SEC, 'within 5 s');
});

test('R8 every action of Example 1 and Example 2 leaves a valid root with whole-number money and chips', () => {
  const run = (script, finishAs) => {
    script.close(finishAs.mode, finishAs.payouts, finishAs.override);
    let root = empty();
    script.take().forEach((a, i) => {
      const r = apply(root, a);
      assert.equal(r.ok, true, `step ${i} ${a.type}: ${JSON.stringify(r.error)}`);
      root = r.root;
      const verdict = schema.validateRoot(root);
      assert.equal(verdict.ok, true, `step ${i} ${a.type} left an invalid root: ${JSON.stringify(verdict)}`);
      fx.assertAllIntegers(root.nights, `step ${i} nights`);
    });
  };
  const a = new fx.Script();
  fx.playExample1(a);
  run(a, { mode: 'finishing', payouts: fx.EX1.payoutCents, override: null });
  const b = new fx.Script();
  fx.playExample2(b, { finalChips: fx.EX3.finalChips });
  run(b, { mode: 'cashout', payouts: fx.EX3.payoutCents, override: { gapChips: -100 } });
});

/* ================================================================== D9: erase everything */

test('D9 ERASE_ALL clears players, nights and the open night, even in the middle of a night', () => {
  const { s, root } = example1();
  assert.equal(root.openNightId, NIGHT);
  s.eraseAll();
  const erased = s.run(apply, root);
  assert.deepEqual(erased.players, {});
  assert.deepEqual(erased.nights, {});
  assert.equal(erased.openNightId, null);
  assert.equal(schema.validateRoot(erased).ok, true);
  s.nightId = 'fresh';
  s.addPlayers('A').start().seat('A');
  const again = s.run(apply, erased);
  assert.equal(again.openNightId, 'fresh', 'a new night starts cleanly after the erase');
});

/* ================================================================== R10: chip counts and chip value */

test('R10 5 players x 5,000: expected 25,000, counted 25,000, gap 0', () => {
  const { root } = seated(['A', 'B', 'C', 'D', 'E']);
  const d = derive(root);
  assert.equal(d.entryCount, 5);
  assert.equal(d.expectedChips, 25000);
  assert.equal(d.countedChips, 25000);
  assert.equal(d.gapChips, 0);
  assert.equal(d.gapCents + 0, 0);
  d.rows.forEach((r) => assert.equal(r.chips, 5000));
});

test('R10 tap +500 on A and -500 on B: gap stays 0; type 4,200 for C: the gap shows with its sign (-800 chips = -3.20 EUR)', () => {
  const { s, root } = seated(['A', 'B', 'C', 'D', 'E']);
  s.adjust('A', 500).adjust('B', -500);
  const tapped = s.run(apply, root);
  let d = derive(tapped);
  assert.equal(row(d, 'A').chips, 5500);
  assert.equal(row(d, 'B').chips, 4500);
  assert.equal(d.countedChips, 25000);
  assert.equal(d.gapChips, 0);
  s.setChips('C', 4200);
  const typed = s.run(apply, tapped);
  d = derive(typed);
  assert.equal(row(d, 'C').chips, 4200);
  assert.equal(d.countedChips, 24200);
  assert.equal(d.expectedChips, 25000);
  assert.equal(d.gapChips, -800, 'counted minus expected: negative when chips are missing');
  assert.equal(d.gapCents, -320);
  s.setChips('C', 5800); // overshoot the other way
  const over = s.run(apply, typed);
  assert.equal(derive(over).gapChips, 800);
  assert.equal(derive(over).gapCents, 320);
});

test('R10 a tap step and a typed number each become one chip line; a typed number is stored as typed minus current', () => {
  const { s, root } = seated(['A', 'B']);
  s.adjust('A', 500).setChips('A', 7000).setChips('A', 6500);
  const after = s.run(apply, root);
  const lines = nightOf(after).chipAdjusts;
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map((x) => x.delta), [500, 1500, -500], 'tap +500 (5,500), type 7,000 (+1,500), type 6,500 (-500)');
  lines.forEach((x) => {
    assert.equal(x.playerId, 'A');
    assert.equal(x.reason, 'manual');
    assert.equal(x.voidedAt, null);
    assert.equal(typeof x.id, 'string');
    assert.ok(Number.isInteger(x.at));
  });
  assert.equal(row(derive(after), 'A').chips, 6500);
  assert.equal(derive(after).gapChips, 1500, 'A is 1,500 over what was expected');
});

test('R10 chip edits can be undone: the chips and the gap come back, the voided line still shows', () => {
  const { s, root } = seated(['A', 'B', 'C']);
  s.adjust('A', 500).setChips('C', 4200);
  const edited = s.run(apply, root);
  assert.equal(derive(edited).gapChips, -800 + 500);
  const typedLineId = s.manual.C[s.manual.C.length - 1];
  s.voidLastAdjust('C');
  const undone = s.run(apply, edited);
  assert.equal(row(derive(undone), 'C').chips, 5000);
  assert.equal(derive(undone).gapChips, 500);
  const line = nightOf(undone).chipAdjusts.find((x) => x.id === typedLineId);
  assert.ok(line, 'the voided chip line is still in the list');
  assert.notEqual(line.voidedAt, null);
  refused(undone, fx.action('VOID_CHIP_ADJUST', { adjustId: typedLineId }), 'undo the same chip edit twice');
  refused(undone, fx.action('VOID_CHIP_ADJUST', { adjustId: 'nope' }), 'undo an unknown chip edit');
});

test('Edge: chip step on a busted player: busted players read 0 and cannot be edited (R10)', () => {
  const { s, root } = seated(['A', 'B', 'C']);
  s.bust('A');
  const busted = s.run(apply, root);
  assert.equal(row(derive(busted), 'A').chips, 0);
  refused(busted, fx.action('ADJUST_CHIPS', { id: 'cx1', playerId: 'A', delta: 500 }), 'tap +500 on a busted player');
  refused(busted, fx.action('ADJUST_CHIPS', { id: 'cx2', playerId: 'A', delta: -500 }), 'tap -500 on a busted player');
  refused(busted, fx.action('SET_CHIPS', { id: 'cx3', playerId: 'A', chips: 1000 }), 'type a number for a busted player');
  assert.equal(row(derive(busted), 'A').chips, 0);
});

test('Edge: typing a negative or non-numeric chip count is refused and the chips do not change (R10)', () => {
  const { root } = seated(['A', 'B']);
  [-1, -5000, 12.5, 'abc', NaN, Infinity, -Infinity, null, undefined, {}, [], true].forEach((bad) => {
    refused(root, fx.action('SET_CHIPS', { id: 'sx', playerId: 'A', chips: bad }), `typed ${String(bad)}`);
  });
  refused(root, fx.action('ADJUST_CHIPS', { id: 'sx', playerId: 'A', delta: 12.5 }), 'tap step of 12.5');
  refused(root, fx.action('ADJUST_CHIPS', { id: 'sx', playerId: 'A', delta: 'abc' }), 'tap step "abc"');
  refused(root, fx.action('ADJUST_CHIPS', { id: 'sx', playerId: 'A', delta: NaN }), 'tap step NaN');
  refused(root, fx.action('SET_CHIPS', { id: 'sx', playerId: 'ghost', chips: 100 }), 'typed for an unknown player');
  assert.equal(row(derive(root), 'A').chips, 5000);
});

test('R10 a tap step that would take a stack below 0 is refused; taking it to exactly 0 is allowed', () => {
  const { s, root } = seated(['A', 'B']);
  refused(root, fx.action('ADJUST_CHIPS', { id: 'tx1', playerId: 'A', delta: -5500 }), '-5,500 from 5,000');
  s.adjust('A', -5000);
  const zero = s.run(apply, root);
  assert.equal(row(derive(zero), 'A').chips, 0);
  assert.equal(row(derive(zero), 'A').status, 'in', 'zero chips is not a bust');
});

test('R10 reload: chips, busts and chip edits come back unchanged after a JSON round trip', () => {
  const { s, root } = seated(['A', 'B', 'C', 'D']);
  s.adjust('A', 1000).setChips('B', 3300).bust('D').rebuy('C').adjust('C', -700);
  const before = s.run(apply, root);
  const after = JSON.parse(JSON.stringify(before));
  const d1 = derive(before);
  const d2 = night.derive(after, NIGHT, NOW);
  d1.rows.forEach((r) => {
    const same = row(d2, r.playerId);
    assert.equal(same.chips, r.chips, `${r.playerId} chips`);
    assert.equal(same.status, r.status);
    assert.equal(same.place, r.place);
  });
  assert.equal(d2.gapChips, d1.gapChips);
});

/* ================================================================== property: derived chips follow the contract formulas */

test('R3 R5 R10 property: after every accepted action chips, status, places, pot and gap follow the contract formulas (400 seeded random actions)', () => {
  const rng = mulberry32(20261209);
  const players = ['A', 'B', 'C', 'D', 'E', 'F'];
  const first = new fx.Script();
  first.addPlayers(...players).start();
  let root = first.run(apply, empty());
  let t = first.t;
  const accepted = {};
  let acceptedTotal = 0;

  const pickOne = (list) => list[Math.floor(rng() * list.length)];

  function checkModel(current, label) {
    const n = nightOf(current);
    const start = n.rules.startingChips;
    const buyIn = n.rules.buyInCents;
    const valid = (x) => x.voidedAt === null;
    const entries = n.entries.filter(valid);
    const adjusts = n.chipAdjusts.filter(valid);
    const busts = n.busts.filter(valid);
    const ids = [];
    entries.forEach((e) => { if (!ids.includes(e.playerId)) ids.push(e.playerId); });
    const info = {};
    ids.forEach((id) => {
      const mine = entries.filter((e) => e.playerId === id);
      const myBusts = busts.filter((b) => b.playerId === id);
      const events = mine.map((e) => ({ at: e.at, kind: 'entry' }))
        .concat(myBusts.map((b) => ({ at: b.at, kind: 'bust' })))
        .sort((x, y) => x.at - y.at);
      info[id] = {
        entries: mine.length,
        chips: start * mine.length + adjusts.filter((x) => x.playerId === id).reduce((sum, x) => sum + x.delta, 0),
        status: events[events.length - 1].kind === 'bust' ? 'out' : 'in',
        bustAt: myBusts.length ? Math.max(...myBusts.map((b) => b.at)) : 0,
      };
    });
    const inIds = ids
      .filter((id) => info[id].status === 'in')
      .sort((x, y) => info[y].chips - info[x].chips || n.seats.indexOf(x) - n.seats.indexOf(y));
    const outIds = ids.filter((id) => info[id].status === 'out').sort((x, y) => info[y].bustAt - info[x].bustAt);
    const order = inIds.concat(outIds);

    const d = derive(current);
    fx.assertAllIntegers(d, `${label}: derive`);
    assert.equal(d.rows.length, ids.length, `${label}: one row per player with a valid entry`);
    assert.equal(d.entryCount, entries.length, `${label}: entryCount`);
    assert.equal(d.potCents, entries.length * buyIn, `${label}: pot`);
    assert.equal(d.expectedChips, entries.length * start, `${label}: expected chips`);
    let counted = 0;
    ids.forEach((id) => {
      const r = row(d, id);
      counted += info[id].chips;
      assert.equal(r.entries, info[id].entries, `${label}: ${id} entries`);
      assert.equal(r.paidInCents, info[id].entries * buyIn, `${label}: ${id} paid in`);
      assert.equal(r.chips, info[id].chips, `${label}: ${id} chips = starting chips x entries + valid chip lines`);
      assert.equal(r.status, info[id].status, `${label}: ${id} status = the last valid event`);
      assert.equal(r.place, order.indexOf(id) + 1, `${label}: ${id} place`);
      assert.ok(r.chips >= 0, `${label}: ${id} must never have negative chips (A6)`);
      if (r.status === 'out') assert.equal(r.chips, 0, `${label}: ${id} is out, busted players read 0 (A6)`);
    });
    assert.equal(d.countedChips, counted, `${label}: counted chips`);
    assert.equal(d.gapChips, counted - d.expectedChips, `${label}: gap = counted - expected`);
    assert.equal(schema.validateRoot(current).ok, true, `${label}: the root must stay valid`);
  }

  for (let step = 0; step < 400; step += 1) {
    t += 1000;
    const n = nightOf(root);
    const p = pickOne(players);
    const kind = Math.floor(rng() * 10);
    const id = `w${step}`;
    let a = null;
    switch (kind) {
      case 0:
      case 1: a = fx.action('SEAT_PLAYER', { id, playerId: p }, t); break;
      case 2: a = fx.action('REBUY', { id, playerId: p }, t); break;
      case 3: a = n.entries.length ? fx.action('VOID_ENTRY', { entryId: pickOne(n.entries).id }, t) : null; break;
      case 4: a = fx.action('BUST', { id, adjustId: `${id}a`, playerId: p }, t); break;
      case 5: a = n.busts.length ? fx.action('VOID_BUST', { bustId: pickOne(n.busts).id }, t) : null; break;
      case 6: a = fx.action('ADJUST_CHIPS', { id, playerId: p, delta: pickOne([-1000, -500, -100, 100, 500, 1000]) }, t); break;
      case 7: a = fx.action('SET_CHIPS', { id, playerId: p, chips: 100 * Math.floor(rng() * 130) }, t); break;
      default: a = n.chipAdjusts.length ? fx.action('VOID_CHIP_ADJUST', { adjustId: pickOne(n.chipAdjusts).id }, t) : null;
    }
    if (a) {
      const before = snap(root);
      const result = apply(root, a);
      if (result.ok) {
        accepted[a.type] = (accepted[a.type] || 0) + 1;
        acceptedTotal += 1;
        root = result.root;
        checkModel(root, `step ${step} ${a.type}`);
      } else {
        assert.equal(snap(root), before, `step ${step} ${a.type}: a refused action changed the root`);
      }
    }
  }
  assert.ok(acceptedTotal >= 100, `the walk should accept plenty of actions, accepted ${acceptedTotal}`);
  assert.ok(Object.keys(accepted).length >= 5, `the walk should use at least 5 kinds of action, used ${JSON.stringify(accepted)}`);
  assert.deepEqual(JSON.parse(JSON.stringify(root)), root, 'the final root is plain JSON');
});
