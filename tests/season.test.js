'use strict';

/*
 * season.test.js: src/core/season.js (table).
 *
 * Assumptions (Q1 in tests/fixtures/worked-examples.js):
 *  - season.table(root) returns an array of rows { playerId, nights, entries, paidInCents, wonCents,
 *    netCents, wins }. Extra fields (a name, say) are allowed and ignored here.
 *  - Closed nights only. Only players who played a closed night (at least one valid entry in it) appear.
 *  - Sorted by netCents descending, then wins descending. Rows that tie on both have no fixed order.
 *  - "Won" is the payout recorded on the closed night; "entries" counts valid entries only; a win is the
 *    highest payout of a night, and a chop counts as a win for each player on the top payout.
 *  - Even a one-player night is a win for that player (the rule as written: the highest payout of the night).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const season = require('../src/core/season.js');
const night = require('../src/core/night.js');
const schema = require('../src/core/schema.js');
const fx = require('./fixtures/worked-examples.js');

const apply = night.applyAction;
const empty = () => schema.emptyRoot();
const snap = (x) => JSON.stringify(x);
const FIELDS = ['playerId', 'nights', 'entries', 'paidInCents', 'wonCents', 'netCents', 'wins'];
const rowsOf = (root) => season.table(root).map((r) => fx.pick(r, FIELDS));
const byPlayer = (rows) => rows.slice().sort((a, b) => a.playerId.localeCompare(b.playerId));
const sum = (rows, field) => rows.reduce((total, r) => total + r[field], 0);

/** Example 1 closed (finishing order), then Example 2 closed (cash-out): the note's "Season check". */
function examples1And2() {
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  s.nightId = 'n2';
  fx.playExample2(s, { newPlayers: false });
  s.close('cashout', fx.EX2.payoutCents);
  return { s, root: s.run(apply, empty()) };
}

test('Contract: season.js exports table', () => {
  assert.equal(typeof season.table, 'function');
});

test('R9 the note\'s season check: Examples 1 and 2 closed in that order give the table of nights, entries, paid in, won, net and wins', () => {
  const { root } = examples1And2();
  const rows = rowsOf(root);
  assert.deepEqual(rows, fx.SEASON_EX1_EX2.map((r) => Object.assign({}, r)));
  assert.equal(sum(rows, 'netCents'), 0, 'nets add up to 0');
  assert.equal(sum(rows, 'paidInCents'), 2 * fx.EX1.potCents, 'two nights of 120 EUR were paid in');
  assert.equal(sum(rows, 'wonCents'), 2 * fx.EX1.potCents, 'and paid out');
  fx.assertAllIntegers(season.table(root), 'season rows');
});

test('R9 a night in progress does not change the table, however much happens in it', () => {
  const { s, root } = examples1And2();
  const before = rowsOf(root);
  s.nightId = 'n3';
  s.start().seat('A', 'B', 'C', 'D').rebuy('A').bust('D').bust('C').adjust('A', 500).adjust('B', -500);
  const open = s.run(apply, root);
  assert.equal(open.openNightId, 'n3');
  assert.deepEqual(rowsOf(open), before, 'the open night is not counted');
  s.setChips('B', 12000);
  assert.deepEqual(rowsOf(s.run(apply, open)), before, 'still not counted after more edits');
});

test('R9 the table grows when that night closes (Example 1 alone, with Example 2 still open)', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  s.nightId = 'n2';
  fx.playExample2(s, { newPlayers: false });
  const root = s.run(apply, empty());
  const rows = rowsOf(root);
  const expected = [
    { playerId: 'A', nights: 1, entries: 1, paidInCents: 2000, wonCents: 7800, netCents: 5800, wins: 1 },
    { playerId: 'B', nights: 1, entries: 2, paidInCents: 4000, wonCents: 0, netCents: -4000, wins: 0 },
    { playerId: 'C', nights: 1, entries: 1, paidInCents: 2000, wonCents: 4200, netCents: 2200, wins: 0 },
    { playerId: 'D', nights: 1, entries: 1, paidInCents: 2000, wonCents: 0, netCents: -2000, wins: 0 },
    { playerId: 'E', nights: 1, entries: 1, paidInCents: 2000, wonCents: 0, netCents: -2000, wins: 0 },
  ];
  assert.deepEqual(byPlayer(rows), expected);
  const nets = rows.map((r) => r.netCents);
  assert.deepEqual(nets, nets.slice().sort((a, b) => b - a), 'sorted by net, best first');
  assert.equal(rows[0].playerId, 'A');
  assert.equal(rows[1].playerId, 'C');
  assert.equal(rows[4].playerId, 'B');
});

test('R9 sorted by net, ties broken by wins: A and B both +40.00, A has 2 wins to B\'s 1, and B was added first', () => {
  const s = new fx.Script();
  s.addPlayers(...fx.SEASON_TIE.addOrder);
  fx.SEASON_TIE.nights.forEach((n, i) => {
    s.nightId = `n${i + 1}`;
    s.start().seat(...n.players);
    s.close('finishing', n.payouts);
  });
  const root = s.run(apply, empty());
  assert.deepEqual(rowsOf(root), fx.SEASON_TIE.rows.map((r) => Object.assign({}, r)));
});

test('R9 a win is the highest payout of a night, and a chop counts as a win for each player on it', () => {
  const chop = new fx.Script();
  chop.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C').close('finishing', { A: 3000, B: 3000, C: 0 });
  const rowsChop = byPlayer(rowsOf(chop.run(apply, empty())));
  assert.deepEqual(rowsChop.map((r) => [r.playerId, r.wins, r.netCents]), [['A', 1, 1000], ['B', 1, 1000], ['C', 0, -2000]]);
  const plain = new fx.Script();
  plain.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C').close('finishing', { A: 4000, B: 2000, C: 0 });
  const rowsPlain = byPlayer(rowsOf(plain.run(apply, empty())));
  assert.deepEqual(rowsPlain.map((r) => [r.playerId, r.wins, r.netCents]), [['A', 1, 2000], ['B', 0, 0], ['C', 0, -2000]]);
});

test('R9 only valid entries count: an undone rebuy is not an entry, and a player with no valid entry did not play', () => {
  const s = new fx.Script();
  s.addPlayers('A', 'B', 'C').start().seat('A', 'B', 'C').rebuy('A').voidLastEntry('A').voidLastEntry('C');
  s.close('finishing', { A: 4000, B: 0 });
  const rows = byPlayer(rowsOf(s.run(apply, empty())));
  assert.deepEqual(rows, [
    { playerId: 'A', nights: 1, entries: 1, paidInCents: 2000, wonCents: 4000, netCents: 2000, wins: 1 },
    { playerId: 'B', nights: 1, entries: 1, paidInCents: 2000, wonCents: 0, netCents: -2000, wins: 0 },
  ]);
});

test('Edge: close with one player only: one night, 20 EUR in, 20 EUR out, net 0, one win (R9)', () => {
  const s = new fx.Script();
  s.addPlayers('A').start().seat('A').close('finishing', { A: 2000 });
  const rows = rowsOf(s.run(apply, empty()));
  assert.deepEqual(rows, [{ playerId: 'A', nights: 1, entries: 1, paidInCents: 2000, wonCents: 2000, netCents: 0, wins: 1 }]);
});

test('R9 a night closed with the chip override counts like any other (Examples 1 and 3)', () => {
  const s = new fx.Script();
  fx.playExample1(s);
  s.close('finishing', fx.EX1.payoutCents);
  s.nightId = 'n2';
  fx.playExample2(s, { newPlayers: false, finalChips: fx.EX3.finalChips });
  s.close('cashout', fx.EX3.payoutCents, { gapChips: -100 });
  const rows = rowsOf(s.run(apply, empty()));
  assert.deepEqual(rows, fx.SEASON_EX1_EX3.map((r) => Object.assign({}, r)));
  assert.equal(sum(rows, 'netCents'), 0);
});

test('R9 D9 an empty root has an empty table, and so does the root after ERASE_ALL', () => {
  assert.deepEqual(season.table(empty()), []);
  const { s, root } = examples1And2();
  assert.equal(season.table(root).length, 5);
  s.eraseAll();
  const erased = s.run(apply, root);
  assert.deepEqual(season.table(erased), [], 'the season shows no nights and no players');
});

test('R9 table is deterministic, lists each player once, keeps whole numbers and leaves the root alone', () => {
  const { root } = examples1And2();
  const before = snap(root);
  const a = season.table(root);
  const b = season.table(root);
  assert.deepEqual(a, b);
  assert.equal(snap(root), before);
  assert.equal(new Set(a.map((r) => r.playerId)).size, a.length, 'one row per player');
  fx.assertAllIntegers(a, 'season rows');
});
