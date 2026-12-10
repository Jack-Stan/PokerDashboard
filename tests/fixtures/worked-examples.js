'use strict';

/*
 * tests/fixtures/worked-examples.js
 *
 * Written by EOGHAN (tester) from the project note "Poker Night Dashboard", NOT from any code.
 * Every number in EX1, EX2, EX3, SEASON_EX1_EX2, SECOND_CHECK, WHOLE_EURO and PARSE is typed from the
 * note's "Worked example", "Season check" and "More numbers for the tests". The sets marked
 * "EOGHAN-derived" are extra cases worked out by hand from the rules in the note (the note does not
 * list them); they are labelled so nobody mistakes them for the note's own numbers.
 *
 * All money is whole cents, all chips are whole chips. All test data is fake: players A to E,
 * or invented first names.
 *
 * This file requires nothing from src/. It holds numbers, plus a small Script builder that turns
 * "add player, seat, rebuy, bust ..." into the action objects of Core contract v1.
 *
 * ===========================================================================================
 * ASSUMPTIONS (EOGHAN, 2026-12-09). The note fixes the module names, the action names and the data
 * shape of a night. It does not fix payload field names, the shape of derive(), or a few rules.
 * Where it is silent these are the most natural readings. RÓISÍN: build to these, or, if one is
 * really wrong, put the question in the project note for NIAMH. Do not edit the tests to fit.
 * Every test file repeats the ones it relies on in its own header. Short ids are used below.
 *
 * Time, ids, errors
 *  T1  Every `at`, `now`, `anchorAt`, `savedAt`, `remainingMs` is an integer number of milliseconds.
 *      An action without an integer `at` is refused. Unknown action types are refused.
 *  T2  The caller supplies the id of a new record in the field `id` of the creating action:
 *      START_NIGHT.id = night id, ADD_PLAYER.id = player id, SEAT_PLAYER.id and REBUY.id = entry id,
 *      BUST.id = bust id (BUST.adjustId = id of the chip line the bust creates; optional, the core may
 *      invent its own), ADJUST_CHIPS.id and SET_CHIPS.id = chip line id.
 *      Actions that point at an existing record use playerId, entryId, bustId, adjustId.
 *  T3  A refused action returns { ok:false, error:{ code:<string>, message:<non-empty string> } }
 *      and the old root is left exactly as it was. applyAction never throws for bad input.
 *  T4  Every number anywhere in a root, a derive() result, a payout map, a net map, a line list and a
 *      season row passes Number.isInteger.
 *
 * Actions (all act on the open night unless stated)
 *  A1  No open night: every night action is refused. START_NIGHT, ADD_PLAYER, RENAME_PLAYER and
 *      ERASE_ALL do not need an open night.
 *  A2  START_NIGHT { id, rules? }. `rules` may be partial (buyInCents, startingChips, levelMs, blinds);
 *      missing parts come from root.settings.defaults (levelMs = levelMinutes x 60000). Refused while
 *      another night is open, and for non-integer or non-positive money, chips or level length, and for
 *      an empty or malformed blind table (each level needs positive integer sb and bb). A new night has
 *      empty lists and a ready clock: levelIndex 0, running false, remainingMs = levelMs.
 *  A3  ADD_PLAYER { id, name } stores the trimmed name and createdAt = at. A blank name, or a name equal
 *      (ignoring case and surrounding spaces) to an existing player's name, is refused: that is the
 *      core side of "typing an existing name offers the existing player". RENAME_PLAYER { playerId, name }
 *      follows the same rules (a change of case of the player's own name is allowed).
 *  A4  SEAT_PLAYER { id, playerId } is the first buy-in: one 'buyin' entry, playerId appended to
 *      night.seats (join order). Refused for an unknown player or one that already has a valid entry in
 *      this night. REBUY { id, playerId } adds a 'rebuy' entry; refused for a player with no valid entry
 *      in this night. Neither touches the clock.
 *  A5  VOID_ENTRY { entryId }, VOID_BUST { bustId }, VOID_CHIP_ADJUST { adjustId } set voidedAt = at on
 *      the line (the line stays in the list). Refused for unknown or already void lines. VOID_BUST also
 *      voids the chip line (reason 'bust') that the bust created.
 *  A6  No accepted action leaves a player with negative chips, or an 'out' player with chips other than
 *      0 ("busted players read 0"). A void or a tap step that would is refused.
 *  A7  BUST { id, adjustId?, playerId } adds a bust line and a chip line { reason:'bust',
 *      delta: -(current chips) }. Refused for a player who is not currently 'in'.
 *  A8  ADJUST_CHIPS { id, playerId, delta } (non-zero integer) and SET_CHIPS { id, playerId, chips }
 *      (integer >= 0) each add one chip line with reason 'manual'; SET_CHIPS stores
 *      delta = chips - current. Both are refused for a player who is not in the night or is 'out'.
 *  A9  CLOCK_START / CLOCK_RESUME set running true. CLOCK_NEXT and CLOCK_PREV change the level, restart
 *      the countdown and keep the running flag. CLOCK_TICK runs catch-up at `at` and stamps
 *      clock.savedAt = at. EDIT_BLINDS { blinds } replaces night.rules.blinds, leaves running and the time
 *      left alone, and clamps levelIndex to the last level of the new table. A malformed table is refused.
 *  A10 CLOSE_NIGHT { mode, payouts, override } runs checkClose; if it passes: status 'closed',
 *      closedAt = at, root.openNightId = null and night.close = { mode, payouts, placements (every
 *      player of the night in place order), chipOverride, at }. `override` is null or { gapChips }
 *      ("I accept this gap"); chipOverride is { gapChips, at } only when an override was needed
 *      (cash-out mode with a non-zero gap), else null. If checkClose blocks, the action is refused.
 *  A11 ERASE_ALL clears players, nights and openNightId (a clean first-night state).
 *
 * derive(root, nightId, now)
 *  D1  Returns { potCents, entryCount, expectedChips, countedChips, gapChips, gapCents,
 *      rows:[{ playerId, entries, paidInCents, status:'in'|'out', chips, place }],
 *      clock:{ levelIndex, running, remainingMs, blinds:{sb,bb}, next:{sb,bb}|null }, warnings:[] }.
 *      Rows exist for players with at least one valid entry, in any order; place is 1-based and unique.
 *      gap = counted - expected. gapCents is display only; the tests only check it where it is exact.
 *      remainingMs and levelIndex in `clock` are as of `now` (running clocks count down).
 *
 * payouts.js, settle.js, season.js, lock.js, blinds.js, money.js, schema.js
 *  P1  structureFor(playerCount) -> array of integer percentages in place order.
 *  P2  proposeFinishing(derived) and proposeCashOut(derived) -> { payouts:{ playerId: cents }, ... }.
 *      The payouts map is complete: one integer entry for every player in the night, zeros included.
 *      proposeCashOut also reports { leftoverCents, leftoverTo } for the rounding rule shown on screen.
 *  P3  reconcileChips(derived) -> { expectedChips, countedChips, gapChips, gapCents }.
 *  P4  checkClose(derived, mode, payouts, override) -> { canClose:boolean, blockers:[string | {message}] }.
 *      Blocker texts contain the note's wording: "1.00 EUR short" and "100 chips short (0.40 EUR)"
 *      (and "over" when the amount or the chips are too high).
 *  P5  `override` is null or { gapChips }: it covers exactly that gap, so if the gap is no longer the one
 *      that was accepted it does not apply. It never excuses payouts that do not add up to the pot.
 *  S1  nets(derived, payouts) -> { playerId: payout - paid in } (complete map).
 *      lines(netsMap) -> [{ from, to, cents }], from a debtor to a creditor, cents a positive integer.
 *  Q1  season.table(root) -> rows { playerId, nights, entries, paidInCents, wonCents, netCents, wins },
 *      closed nights only, sorted by netCents desc, then wins desc. Only players with a closed night appear.
 *  L1  lock.decide(record, tabId, now) -> 'free' | 'mine' | 'foreign'. A record is { tabId, at }.
 *      Fresh means about a second old or less, stale means an hour old or more (the boundary between
 *      is not tested). Garbage or missing records are 'free'.
 *  C1  Clock functions: remainingMs(clock, now), startClock(clock, at), pauseClock(clock, at),
 *      resumeClock(clock, at), nextLevel(clock, rules, at), prevLevel(clock, rules, at),
 *      catchUp(clock, rules, now), restoreClock(clock). `rules` is { levelMs, blinds }.
 *      remainingMs counts down from the clock's remainingMs at anchorAt while running; a paused clock
 *      does not count down; it never returns below 0. When time runs out the next level starts with a
 *      full countdown (at exactly 0 remaining the level is over). defaultBlinds may be a function or a
 *      plain array.
 *  M1  formatEuro(cents) shows two decimals, optional minus, nothing else is asserted about decoration.
 *      formatChips(n) groups thousands with commas: 5,000. parseEuro trims spaces.
 *  G1  schema.validateRoot(x) -> { ok:boolean, ... } and never throws. schema.migrate(x) -> { ok:true,
 *      root } or { ok:false, error }, never throws; it refuses unknown schema versions.
 * ===========================================================================================
 */

const assert = require('node:assert/strict');

/* ---------------------------------------------------------------- time */
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const T0 = 1000000000000; // a fixed fake epoch. Tests never read a real clock.
const NOW = T0 + 6 * HOUR; // a generic "now" for derive() when the clock does not matter
const LATER = T0 + 1000 * HOUR; // later than any scripted action

/* ---------------------------------------------------------------- setup (R1, Q3, Amendment) */
const BUY_IN_CENTS = 2000; // 20 EUR
const STARTING_CHIPS = 5000;
const LEVEL_MS = 15 * MIN;
const CENTS_PER_1000_CHIPS = 400; // 1,000 chips = 4.00 EUR

const DEFAULT_BLINDS = [
  { sb: 25, bb: 50 },
  { sb: 50, bb: 100 },
  { sb: 75, bb: 150 },
  { sb: 100, bb: 200 },
  { sb: 150, bb: 300 },
  { sb: 200, bb: 400 },
  { sb: 300, bb: 600 },
  { sb: 400, bb: 800 },
  { sb: 500, bb: 1000 },
  { sb: 750, bb: 1500 },
  { sb: 1000, bb: 2000 },
  { sb: 1500, bb: 3000 },
];

/* ---------------------------------------------------------------- helpers */
function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.keys(o).forEach((k) => deepFreeze(o[k]));
  }
  return o;
}

/** A complete night.rules object (defaults from the note) with optional overrides. */
function rules(over) {
  return Object.assign(
    {
      buyInCents: BUY_IN_CENTS,
      startingChips: STARTING_CHIPS,
      levelMs: LEVEL_MS,
      blinds: clone(DEFAULT_BLINDS),
    },
    clone(over || {})
  );
}

/** A bare action object. Not cloned on purpose: refusal tests pass NaN, undefined and text. */
function action(type, fields, at) {
  return Object.assign({ type, at: at === undefined ? LATER : at }, fields || {});
}

/** T4: every number leaf must be an integer. */
function assertAllIntegers(value, label, path) {
  const here = path || label || 'value';
  if (typeof value === 'number') {
    assert.ok(Number.isInteger(value), `${here} must be an integer, got ${value}`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => assertAllIntegers(v, label, `${here}[${i}]`));
  } else if (value && typeof value === 'object') {
    Object.keys(value).forEach((k) => assertAllIntegers(value[k], label, `${here}.${k}`));
  }
}

/** Pulls the "20.00" part out of whatever formatEuro returned (M1). */
function euroNumber(text) {
  const m = /(\d[\d,]*\.\d{2})(?!\d)/.exec(String(text));
  return m ? m[1] : null;
}

function blockerText(b) {
  return typeof b === 'string' ? b : String((b && b.message) || '');
}

function blockerTexts(result) {
  return result.blockers.map(blockerText).join(' | ');
}

function pick(obj, fields) {
  const out = {};
  fields.forEach((f) => {
    out[f] = obj[f];
  });
  return out;
}

function row(derived, playerId) {
  const found = derived.rows.find((r) => r.playerId === playerId);
  assert.ok(found, `derive() has no row for player ${playerId}`);
  return found;
}

function placeOrder(derived) {
  return derived.rows
    .slice()
    .sort((a, b) => a.place - b.place)
    .map((r) => r.playerId);
}

/** Applies actions one by one; every one must be accepted. */
function play(applyAction, root, actions) {
  let current = root;
  actions.forEach((a, i) => {
    const result = applyAction(current, a);
    assert.ok(result && result.ok === true, `scripted action #${i} ${a.type} was refused: ${JSON.stringify(result && result.error)}`);
    current = result.root;
  });
  return current;
}

/* ---------------------------------------------------------------- the Script builder */
/**
 * Builds action lists. Each action gets the current script time, then the clock moves on by `step`
 * (1 s). Use .at(t) to jump to an exact time and .wait(ms) to skip ahead. Ids are generated.
 * .run(applyAction, root) plays the queued actions (all must be accepted) and returns the new root.
 */
class Script {
  constructor(opts) {
    const o = opts || {};
    this.t = o.start === undefined ? T0 : o.start;
    this.step = o.step === undefined ? SEC : o.step;
    this.nightId = o.nightId || 'n1';
    this.queue = [];
    this.seq = 0;
    this.entries = {}; // playerId -> [entry ids, oldest first]
    this.busts = {}; // playerId -> [bust ids]
    this.manual = {}; // playerId -> [manual chip line ids]
    this.lastAt = null;
  }

  _id(prefix) {
    this.seq += 1;
    return `${prefix}${this.seq}`;
  }

  _push(type, fields) {
    const a = Object.assign({ type, at: this.t }, fields || {});
    this.queue.push(a);
    this.lastAt = a.at;
    this.t = a.at + this.step;
    return this;
  }

  at(t) {
    this.t = t;
    return this;
  }

  wait(ms) {
    this.t += ms;
    return this;
  }

  addPlayer(id, name) {
    return this._push('ADD_PLAYER', { id, name: name === undefined ? id : name });
  }

  addPlayers(...ids) {
    ids.forEach((id) => this.addPlayer(id));
    return this;
  }

  start(over) {
    return this._push('START_NIGHT', { id: this.nightId, rules: rules(over) });
  }

  startDefaults() {
    return this._push('START_NIGHT', { id: this.nightId });
  }

  seat(...playerIds) {
    playerIds.forEach((playerId) => {
      const id = this._id('e');
      (this.entries[playerId] = this.entries[playerId] || []).push(id);
      this._push('SEAT_PLAYER', { id, playerId });
    });
    return this;
  }

  rebuy(playerId) {
    const id = this._id('e');
    (this.entries[playerId] = this.entries[playerId] || []).push(id);
    return this._push('REBUY', { id, playerId });
  }

  voidEntry(entryId) {
    return this._push('VOID_ENTRY', { entryId });
  }

  voidLastEntry(playerId) {
    return this.voidEntry(this.entries[playerId].pop());
  }

  bust(playerId) {
    const id = this._id('b');
    const adjustId = this._id('a');
    (this.busts[playerId] = this.busts[playerId] || []).push(id);
    return this._push('BUST', { id, adjustId, playerId });
  }

  voidBust(playerId) {
    return this._push('VOID_BUST', { bustId: this.busts[playerId].pop() });
  }

  adjust(playerId, delta) {
    const id = this._id('a');
    (this.manual[playerId] = this.manual[playerId] || []).push(id);
    return this._push('ADJUST_CHIPS', { id, playerId, delta });
  }

  setChips(playerId, chips) {
    const id = this._id('a');
    (this.manual[playerId] = this.manual[playerId] || []).push(id);
    return this._push('SET_CHIPS', { id, playerId, chips });
  }

  voidAdjust(adjustId) {
    return this._push('VOID_CHIP_ADJUST', { adjustId });
  }

  voidLastAdjust(playerId) {
    return this.voidAdjust(this.manual[playerId].pop());
  }

  clockStart() {
    return this._push('CLOCK_START');
  }

  clockPause() {
    return this._push('CLOCK_PAUSE');
  }

  clockResume() {
    return this._push('CLOCK_RESUME');
  }

  clockNext() {
    return this._push('CLOCK_NEXT');
  }

  clockPrev() {
    return this._push('CLOCK_PREV');
  }

  clockTick() {
    return this._push('CLOCK_TICK');
  }

  editBlinds(blinds) {
    return this._push('EDIT_BLINDS', { blinds: clone(blinds) });
  }

  close(mode, payouts, override) {
    return this._push('CLOSE_NIGHT', {
      mode,
      payouts: clone(payouts),
      override: override ? clone(override) : null,
    });
  }

  eraseAll() {
    return this._push('ERASE_ALL');
  }

  take() {
    const out = this.queue;
    this.queue = [];
    return out;
  }

  run(applyAction, root) {
    return play(applyAction, root, this.take());
  }
}

/* ---------------------------------------------------------------- Example 1 (note): finishing order */
/*
 * Five players A to E, 20 EUR buy-in, 5,000 starting chips, B rebuys once while still in:
 * 6 entries, pot 120 EUR, 30,000 chips in play. Five players falls in the 4 to 6 band: 65 / 35.
 * Bust order E, D, B, C; A is left holding every chip. A wins, C is second.
 */
const EX1 = deepFreeze({
  players: ['A', 'B', 'C', 'D', 'E'],
  entries: { A: 1, B: 2, C: 1, D: 1, E: 1 },
  entryCount: 6,
  potCents: 12000,
  expectedChips: 30000,
  countedChips: 30000,
  gapChips: 0,
  bustOrder: ['E', 'D', 'B', 'C'],
  finalChips: { A: 30000, B: 0, C: 0, D: 0, E: 0 },
  places: ['A', 'C', 'B', 'D', 'E'],
  paidInCents: { A: 2000, B: 4000, C: 2000, D: 2000, E: 2000 },
  payoutCents: { A: 7800, B: 0, C: 4200, D: 0, E: 0 },
  netCents: { A: 5800, B: -4000, C: 2200, D: -2000, E: -2000 },
  // "Valid settle-up, four lines (the minimum): B pays A 40, D pays A 18, D pays C 2, E pays C 20."
  noteLines: [
    { from: 'B', to: 'A', cents: 4000 },
    { from: 'D', to: 'A', cents: 1800 },
    { from: 'D', to: 'C', cents: 200 },
    { from: 'E', to: 'C', cents: 2000 },
  ],
  lineCount: 4,
  totalMovedCents: 8000,
});

/* ---------------------------------------------------------------- Example 2 (note): cash-out, chips reconcile */
/*
 * Same five players, same 6 entries (pot 12,000 cents, expected chips 30,000), everyone still holding
 * chips. Final chips A 14,203, B 9,601, C 3,150, D 2,250, E 796. Counted 30,000, gap 0.
 * Floors add to 11,999; the 1 leftover cent goes to A, the chip leader.
 */
const EX2 = deepFreeze({
  players: ['A', 'B', 'C', 'D', 'E'],
  potCents: 12000,
  expectedChips: 30000,
  countedChips: 30000,
  gapChips: 0,
  finalChips: { A: 14203, B: 9601, C: 3150, D: 2250, E: 796 },
  floorCents: { A: 5681, B: 3840, C: 1260, D: 900, E: 318 },
  floorSumCents: 11999,
  leftoverCents: 1,
  leftoverTo: 'A',
  payoutCents: { A: 5682, B: 3840, C: 1260, D: 900, E: 318 },
  netCents: { A: 3682, B: -160, C: -740, D: -1100, E: -1682 },
  // One creditor, so the only minimum is four lines: B pays A 1.60, C pays A 7.40, D pays A 11.00, E pays A 16.82.
  noteLines: [
    { from: 'B', to: 'A', cents: 160 },
    { from: 'C', to: 'A', cents: 740 },
    { from: 'D', to: 'A', cents: 1100 },
    { from: 'E', to: 'A', cents: 1682 },
  ],
  lineCount: 4,
  totalMovedCents: 3682,
});

/* ---------------------------------------------------------------- Example 3 (note): cash-out with a chip gap */
/*
 * As Example 2 but E is counted at 696 (100 short). Counted 29,900, expected 30,000, gap -100 chips
 * = -0.40 EUR. Close is blocked. With the override: floor(chips x 12,000 / 29,900), leftover to the leader.
 */
const EX3 = deepFreeze({
  players: ['A', 'B', 'C', 'D', 'E'],
  potCents: 12000,
  expectedChips: 30000,
  countedChips: 29900,
  gapChips: -100,
  gapCents: -40,
  finalChips: { A: 14203, B: 9601, C: 3150, D: 2250, E: 696 },
  floorCents: { A: 5700, B: 3853, C: 1264, D: 903, E: 279 },
  floorSumCents: 11999,
  leftoverCents: 1,
  leftoverTo: 'A',
  payoutCents: { A: 5701, B: 3853, C: 1264, D: 903, E: 279 },
  netCents: { A: 3701, B: -147, C: -736, D: -1097, E: -1721 },
  blockedText: '100 chips short (0.40 EUR)',
  // nets add to 0 and there is one creditor: four lines, all to A
  lines: [
    { from: 'B', to: 'A', cents: 147 },
    { from: 'C', to: 'A', cents: 736 },
    { from: 'D', to: 'A', cents: 1097 },
    { from: 'E', to: 'A', cents: 1721 },
  ],
  totalMovedCents: 3701,
});

/* ---------------------------------------------------------------- Season check (note), Examples 1 then 2 */
const SEASON_EX1_EX2 = deepFreeze([
  { playerId: 'A', nights: 2, entries: 2, paidInCents: 4000, wonCents: 13482, netCents: 9482, wins: 2 },
  { playerId: 'C', nights: 2, entries: 2, paidInCents: 4000, wonCents: 5460, netCents: 1460, wins: 0 },
  { playerId: 'D', nights: 2, entries: 2, paidInCents: 4000, wonCents: 900, netCents: -3100, wins: 0 },
  { playerId: 'E', nights: 2, entries: 2, paidInCents: 4000, wonCents: 318, netCents: -3682, wins: 0 },
  { playerId: 'B', nights: 2, entries: 4, paidInCents: 8000, wonCents: 3840, netCents: -4160, wins: 0 },
]);

/* ---------------------------------------------------------------- "More numbers for the tests" (note) */
const SECOND_CHECK = deepFreeze({
  // three players, 20 EUR each, pot 60, winner takes all; the winner holds 15,000 chips, the others 0
  players: ['A', 'B', 'C'],
  potCents: 6000,
  payoutCents: { A: 6000, B: 0, C: 0 },
  netCents: { A: 4000, B: -2000, C: -2000 },
  lines: [
    { from: 'B', to: 'A', cents: 2000 },
    { from: 'C', to: 'A', cents: 2000 },
  ],
  winnerChips: 15000,
});

const WHOLE_EURO = deepFreeze({
  // five players at 15 EUR, pot 75: 65% = 48.75 and 35% = 26.25, floored 48 and 26, 1 EUR to first: 49 / 26
  players: ['A', 'B', 'C', 'D', 'E'],
  buyInCents: 1500,
  potCents: 7500,
  payoutCents: { A: 4900, B: 2600, C: 0, D: 0, E: 0 },
});

const PARSE = deepFreeze({
  accepted: [
    ['20', 2000],
    ['20.5', 2050],
    ['20,50', 2050],
  ],
  refused: ['20.555', '-5', 'abc'],
});

/* ---------------------------------------------------------------- EOGHAN-derived (NOT in the note) */
/* Worked out by hand from the rules in Q4 and the Amendment. Each is checked again by the property tests. */

// Q4 top-three band with a remainder: 7 players at 17 EUR, pot 119.00.
// 50% = 59.50 -> 59, 30% = 35.70 -> 35, 20% = 23.80 -> 23; 11,700 paid out, 200 cents left over go to first.
const SEVEN_PLAYERS = deepFreeze({
  players: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
  buyInCents: 1700,
  potCents: 11900,
  payoutCents: { A: 6100, B: 3500, C: 2300, D: 0, E: 0, F: 0, G: 0 },
});

// Two leftover cents. 4 players, pot 8,000, counted 20,000 = expected, so every chip is worth 0.4 cent.
// 5001 -> 2000.4, 5002 -> 2000.8, 5003 -> 2001.2, 4994 -> 1997.6. Floors 2000+2000+2001+1997 = 7998.
// Leftover 2 goes to the chip leader C.
const LEFTOVER_TWO = deepFreeze({
  players: ['A', 'B', 'C', 'D'],
  finalChips: { A: 5001, B: 5002, C: 5003, D: 4994 },
  floorCents: { A: 2000, B: 2000, C: 2001, D: 1997 },
  leftoverCents: 2,
  leftoverTo: 'C',
  payoutCents: { A: 2000, B: 2000, C: 2003, D: 1997 },
});

// Tie for the cent. 3 players, pot 6,000, counted 15,000. A and B both hold 5001 (leaders), C 4998.
// 5001 -> 2000.4 -> 2000, 4998 -> 1999.2 -> 1999; floors 5999, 1 cent left. The earlier joiner of A and B gets it.
const TIE_FOR_CENT = deepFreeze({
  players: ['A', 'B', 'C'],
  finalChips: { A: 5001, B: 5001, C: 4998 },
  payoutIfAJoinedFirst: { A: 2001, B: 2000, C: 1999 },
  payoutIfBJoinedFirst: { A: 2000, B: 2001, C: 1999 },
});

// Reconciled chips, every stack a multiple of 5 so chips x chip value is whole cents (0.4 cent per chip).
// Example-2 style night (5 players, 6 entries, pot 12,000, 30,000 chips).
const CHIP_VALUE_EXACT = deepFreeze({
  finalChips: { A: 12500, B: 8000, C: 6000, D: 3500, E: 0 },
  payoutCents: { A: 5000, B: 3200, C: 2400, D: 1400, E: 0 },
});

// Examples 1 then 3 closed (override night counts like any other). Worked out from EX1 and EX3.
const SEASON_EX1_EX3 = deepFreeze([
  { playerId: 'A', nights: 2, entries: 2, paidInCents: 4000, wonCents: 13501, netCents: 9501, wins: 2 },
  { playerId: 'C', nights: 2, entries: 2, paidInCents: 4000, wonCents: 5464, netCents: 1464, wins: 0 },
  { playerId: 'D', nights: 2, entries: 2, paidInCents: 4000, wonCents: 903, netCents: -3097, wins: 0 },
  { playerId: 'E', nights: 2, entries: 2, paidInCents: 4000, wonCents: 279, netCents: -3721, wins: 0 },
  { playerId: 'B', nights: 2, entries: 4, paidInCents: 8000, wonCents: 3853, netCents: -4147, wins: 0 },
]);

// Net tie broken by wins. Players are added B, A, C, D (so creation order cannot explain the result).
//  N1: A and C, pot 4000, A takes 4000. N2: the same. N3: B, C, D, pot 6000, B takes 6000.
//  A: +4000 (2 wins), B: +4000 (1 win), D: -2000, C: -6000.
const SEASON_TIE = deepFreeze({
  addOrder: ['B', 'A', 'C', 'D'],
  nights: [
    { players: ['A', 'C'], payouts: { A: 4000, C: 0 } },
    { players: ['A', 'C'], payouts: { A: 4000, C: 0 } },
    { players: ['B', 'C', 'D'], payouts: { B: 6000, C: 0, D: 0 } },
  ],
  rows: [
    { playerId: 'A', nights: 2, entries: 2, paidInCents: 4000, wonCents: 8000, netCents: 4000, wins: 2 },
    { playerId: 'B', nights: 1, entries: 1, paidInCents: 2000, wonCents: 6000, netCents: 4000, wins: 1 },
    { playerId: 'D', nights: 1, entries: 1, paidInCents: 2000, wonCents: 0, netCents: -2000, wins: 0 },
    { playerId: 'C', nights: 3, entries: 3, paidInCents: 6000, wonCents: 0, netCents: -6000, wins: 0 },
  ],
});

/* ---------------------------------------------------------------- scripted scenarios */
/** Example 1 up to (not including) the close: chips set so A holds all 30,000. */
function playExample1(s, opts) {
  const o = Object.assign({ newPlayers: true }, opts);
  if (o.newPlayers) s.addPlayers(...EX1.players);
  s.start();
  s.seat(...EX1.players);
  s.rebuy('B');
  EX1.bustOrder.forEach((p) => s.bust(p));
  s.setChips('A', EX1.finalChips.A);
  return s;
}

/** Example 2 (or 3, or any final chips) up to the close: nobody busts, chips typed in. */
function playExample2(s, opts) {
  const o = Object.assign({ newPlayers: true, finalChips: EX2.finalChips }, opts);
  if (o.newPlayers) s.addPlayers(...EX2.players);
  s.start();
  s.seat(...EX2.players);
  s.rebuy('B');
  Object.keys(o.finalChips).forEach((p) => s.setChips(p, o.finalChips[p]));
  return s;
}

module.exports = {
  SEC,
  MIN,
  HOUR,
  T0,
  NOW,
  LATER,
  BUY_IN_CENTS,
  STARTING_CHIPS,
  LEVEL_MS,
  CENTS_PER_1000_CHIPS,
  DEFAULT_BLINDS,
  EX1,
  EX2,
  EX3,
  SEASON_EX1_EX2,
  SECOND_CHECK,
  WHOLE_EURO,
  PARSE,
  SEVEN_PLAYERS,
  LEFTOVER_TWO,
  TIE_FOR_CENT,
  CHIP_VALUE_EXACT,
  SEASON_EX1_EX3,
  SEASON_TIE,
  clone,
  deepFreeze,
  rules,
  action,
  assertAllIntegers,
  euroNumber,
  blockerText,
  blockerTexts,
  pick,
  row,
  placeOrder,
  play,
  Script,
  playExample1,
  playExample2,
};
