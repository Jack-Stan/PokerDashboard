/*
 * night.js - every change to the saved state goes through applyAction; every number a screen shows comes
 * from derive. The UI computes nothing.
 *
 *   applyAction(root, action) -> { ok:true, root } | { ok:false, error:{ code, message } }
 *     Never mutates `root`, never throws. A refusal leaves everything as it was. Each accepted action
 *     bumps root.rev by one. Every action carries a whole-number `at` (ms); new records take their id from
 *     the action's `id` field. Actions on a night act on the open night.
 *   derive(root, nightId, now) -> everything the screens need (see the end of this file), or null if the
 *     night does not exist. `now` only matters for the clock of an open night.
 *
 * Actions: START_NIGHT ADD_PLAYER RENAME_PLAYER SEAT_PLAYER REBUY VOID_ENTRY BUST VOID_BUST ADJUST_CHIPS
 * SET_CHIPS VOID_CHIP_ADJUST CLOCK_START CLOCK_PAUSE CLOCK_RESUME CLOCK_NEXT CLOCK_PREV CLOCK_TICK EDIT_BLINDS,
 * CLOCK_RESTORE (an addition: the shell dispatches it once after a reload so the clock comes back paused at its
 * last saved time), and, from step B2b, CLOSE_NIGHT and ERASE_ALL, and, from step S3, REOPEN_NIGHT.
 *
 *   CLOSE_NIGHT { mode:'finishing'|'cashout', payouts:{playerId:cents}, override:null|{gapChips} }
 *     Runs payouts.checkClose on derive(); a blocked close is refused with code CLOSE_BLOCKED and the blockers'
 *     texts in the message, and nothing changes. When it passes the night is 'closed': closedAt = at, the clock is
 *     paused, root.openNightId = null and night.close = { mode, payouts (one entry per player of the night, a
 *     player missing from the action is stored as 0), placements (every player in place order), chipOverride
 *     ({ gapChips, at } only when cash-out mode really needed the override, else null), at }.
 *   ERASE_ALL  Needs no open night. Clears players, nights and openNightId, keeps the settings, and rev keeps
 *     counting up (the shell's stale-save check relies on rev never going back). The typed confirmation is the
 *     shell's job.
 *   REOPEN_NIGHT { nightId? }   (S3) Takes a closed night back to open, so a wrong chip count or payout mode can
 *     be fixed and the night closed again. Needs no open night; works on the night closed most recently (latest
 *     closedAt; a tie goes to the one created later, then the larger id) THAT HAD PLAYERS: a closed night with no
 *     valid entry (a night started by mistake and closed to get out of it) stays recorded but is skipped here, in
 *     closedNightIds / lastNightId and so in Last Night and the Season night count. If `nightId` is sent it must
 *     be that night, so a stale screen can never reopen a different one (NOT_LATEST_CLOSED). Refusals, all with
 *     the root unchanged: NO_CLOSED_NIGHT (nothing to reopen), NOT_LATEST_CLOSED, EMPTY_NIGHT (the nightId names a
 *     closed night that had nobody in it), NIGHT_OPEN (another night is in progress and has something in it). A
 *     night in progress with nothing in it (no valid entry, bust or chip change, and never reopened itself) is
 *     thrown away and the reopen goes ahead.
 *     Effect: status 'open', closedAt null, close null, root.openNightId = this night, the clock PAUSED at the time
 *     it had when the night closed (never running after a reopen). Entries, busts, chip lines and seats are
 *     untouched, so undo and voiding work again. The old close record is kept on the night as the audit trail:
 *     night.reopens = [ { at, previousClose }, ... ] (oldest first). The night is not in the season while it is
 *     open; closing it again counts it exactly like a fresh close. Asking again while it is open is refused.
 *     The saved root stays schema 1: `reopens` is optional, so older saves and backups load unchanged.
 *   reopenStatus(root) and derive(...).canReopen tell a screen, ahead of time, whether the button works.
 *   closedNightIds(root) and lastNightId(root) are the one answer to "which closed nights are there, newest first"
 *   and "which is Last Night": screens use them instead of sorting the nights themselves.
 *
 * Chips are derived: chips(player) = starting chips x valid entries + sum of the player's valid chip lines.
 * A tap step is a chip line; a typed number is a chip line of (typed minus current); a bust is a chip line of
 * minus the current chips, tagged 'bust'. Undo is always "void one line". gap = counted - expected = the
 * sum of all valid chip lines.
 *
 * The rules every accepted action must leave true (A6), checked after every change to the ledger:
 *   - nobody has negative chips (or more than LIMITS.maxChips);
 *   - a player who is out has exactly 0 chips;
 *   - a player with no valid entry has 0 chips (nothing left over from an undone buy-in).
 * So an undo that would break one of them (undoing a rebuy after the bust took its chips, say) is refused
 * with a message saying what to undo first.
 */
(function (global, factory) {
  'use strict';

  /* DEPENDENCIES (the one place this file names its siblings). */
  var isNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof require === 'function';
  var PN = global.PN || {};
  var deps = isNode
    ? [require('./money.js'), require('./blinds.js'), require('./schema.js'), require('./payouts.js')]
    : [PN.money, PN.blinds, PN.schema, PN.payouts];
  var names = ['money.js', 'blinds.js', 'schema.js', 'payouts.js'];
  for (var i = 0; i < deps.length; i += 1) {
    if (!deps[i]) throw new Error('night.js needs ' + names[i] + ' loaded before it');
  }
  var api = factory.apply(null, deps);

  if (isNode) {
    module.exports = api;
  } else {
    global.PN = global.PN || {};
    global.PN.night = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (money, blinds, schema, payouts) {
  'use strict';

  var isObj = schema.isObj;
  var isInt = schema.isInt;
  var isId = schema.isId;
  var own = schema.own;
  var LIMITS = schema.LIMITS;

  function err(code, message) {
    return { code: code, message: message };
  }

  function chipsText(n) {
    return money.formatChips(n);
  }

  /* ================================================================== reading a night */

  function openNightOf(root) {
    if (typeof root.openNightId !== 'string' || !isObj(root.nights) || !own(root.nights, root.openNightId)) return null;
    var n = root.nights[root.openNightId];
    return isObj(n) && n.status === 'open' ? n : null;
  }

  function nameOf(root, playerId) {
    return isObj(root.players) && own(root.players, playerId) && isObj(root.players[playerId]) ? root.players[playerId].name : String(playerId);
  }

  /**
   * One pass over a night's valid lines. Returns { <playerId>: state } with
   *   entries, rebuys, chips, status ('in' | 'out' | 'none'), bustAt, bustIdx (the latest valid bust).
   * The last valid event, entry or bust, decides in or out; on the same millisecond an entry comes before a
   * bust. A player with no valid entry has status 'none'.
   */
  function playerStates(night) {
    var start = night.rules.startingChips;
    var states = Object.create(null);
    var get = function (id) {
      if (!states[id]) states[id] = { playerId: id, entries: 0, rebuys: 0, adjust: 0, events: [], bustAt: -1, bustIdx: -1 };
      return states[id];
    };
    night.entries.forEach(function (e, idx) {
      if (e.voidedAt !== null) return;
      var s = get(e.playerId);
      s.entries += 1;
      if (e.kind === 'rebuy') s.rebuys += 1;
      s.events.push({ at: e.at, rank: 0, idx: idx });
    });
    night.busts.forEach(function (b, idx) {
      if (b.voidedAt !== null) return;
      var s = get(b.playerId);
      s.events.push({ at: b.at, rank: 1, idx: idx });
      if (b.at > s.bustAt || (b.at === s.bustAt && idx > s.bustIdx)) {
        s.bustAt = b.at;
        s.bustIdx = idx;
      }
    });
    night.chipAdjusts.forEach(function (x) {
      if (x.voidedAt !== null) return;
      get(x.playerId).adjust += x.delta;
    });
    Object.keys(states).forEach(function (id) {
      var s = states[id];
      s.chips = start * s.entries + s.adjust;
      s.events.sort(function (p, q) {
        return p.at - q.at || p.rank - q.rank || p.idx - q.idx;
      });
      if (s.entries === 0) s.status = 'none';
      else s.status = s.events[s.events.length - 1].rank === 1 ? 'out' : 'in';
    });
    return states;
  }

  function stateOf(states, playerId) {
    return own(states, playerId) ? states[playerId] : null;
  }

  /** The rules of A6. Returns an error value, or null when the night is consistent. */
  function checkInvariants(root, night) {
    var states = playerStates(night);
    var ids = Object.keys(states);
    for (var i = 0; i < ids.length; i += 1) {
      var s = states[ids[i]];
      var who = nameOf(root, s.playerId);
      if (s.chips < 0) {
        return err('NEGATIVE_CHIPS', who + ' would be left with ' + chipsText(s.chips) + ' chips, which is below zero. Undo the later bust or chip change first.');
      }
      if (s.chips > LIMITS.maxChips) {
        return err('TOO_MANY_CHIPS', who + ' would hold ' + chipsText(s.chips) + ' chips, more than the app accepts.');
      }
      if (s.entries === 0 && s.chips !== 0) {
        return err('CHIPS_WITHOUT_ENTRY', who + ' would have ' + chipsText(s.chips) + ' chips without a buy-in. Undo their chip changes first.');
      }
      if (s.status === 'out' && s.chips !== 0) {
        return err('CHIPS_ON_BUSTED', who + ' is out, so must have 0 chips, but this would leave ' + chipsText(s.chips) + '. Undo the bust first.');
      }
    }
    return null;
  }

  /** After a seat, rebuy or bust: the player must really end up in (or out), or the times are in the wrong order. */
  function expectStatus(night, playerId, wanted) {
    var s = stateOf(playerStates(night), playerId);
    if (!s || s.status !== wanted) {
      return err('TIME_ORDER', 'That would be dated before the player\'s latest buy-in or bust, so it would not change their status.');
    }
    return null;
  }

  function findLine(list, id) {
    if (typeof id !== 'string') return null;
    for (var i = 0; i < list.length; i += 1) if (list[i].id === id) return list[i];
    return null;
  }

  function idTaken(list, id) {
    return findLine(list, id) !== null;
  }

  /* ================================================================== players */

  /*
   * THE NAME RULE. Two names are the same player when their nameKey is the same; the screens use these two
   * functions (PN.night.cleanName, PN.night.nameKey) so a name is judged the same way everywhere.
   *
   * cleanName(text) is what gets stored and shown:
   *   1. Unicode NFC (an e plus a combining diaeresis becomes the single letter e-diaeresis).
   *   2. Invisible characters are removed: every Unicode format character (zero-width space, soft hyphen,
   *      byte order mark, word joiner, left-to-right and right-to-left marks, language tags, ...) and a few
   *      blank-looking fillers (combining grapheme joiner, Hangul and Khmer fillers, Mongolian free variation
   *      selectors, braille blank). The two joiners (U+200C, U+200D) are kept for display because some scripts
   *      and emoji need them.
   *   3. Every run of whitespace (space, tab, line break, no-break space, ideographic space, ...) becomes one
   *      space; any other control character is removed; the ends are trimmed. NFC again, because removing an
   *      invisible character can put a letter and its accent together.
   * nameKey(text) is cleanName with the two joiners and the variation selectors also dropped, then case-folded
   * the locale-independent way (toUpperCase then toLowerCase, so "STRASSE" equals "Straße" and a final sigma
   * equals a middle one), then NFC. Not text, or nothing visible left, gives ''.
   */
  var INVISIBLE = /[\p{Cf}͏ᅟᅠ឴឵᠋-᠍⠀ㅤﾠ]/gu;
  var KEY_ONLY_INVISIBLE = /[‌‍︀-️\u{E0100}-\u{E01EF}]/gu;

  function cleanName(value) {
    if (typeof value !== 'string') return '';
    var s = value.normalize('NFC');
    s = s.replace(INVISIBLE, function (ch) {
      return ch === '‌' || ch === '‍' ? ch : '';
    });
    s = s.replace(/\s+/g, ' ');
    s = s.replace(/\p{Cc}/gu, '');
    s = s.replace(/ {2,}/g, ' ').trim();
    return s.normalize('NFC');
  }

  function nameKey(value) {
    var s = cleanName(value).replace(KEY_ONLY_INVISIBLE, '');
    s = s.replace(/ {2,}/g, ' ').trim();
    return s.toUpperCase().toLowerCase().normalize('NFC');
  }

  /** The existing player (not `exceptPlayerId`) whose name has this key, or null. Checks every stored name by its key. */
  function playerWithKey(root, key, exceptPlayerId) {
    var ids = Object.keys(root.players);
    for (var i = 0; i < ids.length; i += 1) {
      var p = root.players[ids[i]];
      if (ids[i] !== exceptPlayerId && isObj(p) && nameKey(p.name) === key) return p;
    }
    return null;
  }

  function checkName(root, value, exceptPlayerId) {
    var key = nameKey(value);
    if (key === '') return { error: err('BAD_NAME', 'A player needs a name.') };
    var name = cleanName(value);
    if (name.length > LIMITS.maxNameLength) return { error: err('NAME_TOO_LONG', 'Names can be up to ' + LIMITS.maxNameLength + ' letters.') };
    var same = playerWithKey(root, key, exceptPlayerId);
    if (same) return { error: err('NAME_TAKEN', 'There is already a player called ' + String(same.name) + '. Pick that player instead.') };
    return { name: name };
  }

  function addPlayer(root, a) {
    if (!isId(a.id)) return err('BAD_ID', 'The new player needs an id.');
    if (own(root.players, a.id)) return err('DUPLICATE_ID', 'That player id is already used.');
    var checked = checkName(root, a.name, null);
    if (checked.error) return checked.error;
    root.players[a.id] = { id: a.id, name: checked.name, createdAt: a.at };
    return null;
  }

  function renamePlayer(root, a) {
    if (typeof a.playerId !== 'string' || !own(root.players, a.playerId)) return err('UNKNOWN_PLAYER', 'There is no such player.');
    var checked = checkName(root, a.name, a.playerId);
    if (checked.error) return checked.error;
    root.players[a.playerId].name = checked.name;
    return null;
  }

  /* ================================================================== starting a night */

  function startNight(root, a) {
    if (root.openNightId !== null) return err('NIGHT_OPEN', 'A night is already in progress. Close it first.');
    if (!isId(a.id)) return err('BAD_ID', 'The night needs an id.');
    if (own(root.nights, a.id)) return err('DUPLICATE_ID', 'That night id is already used.');
    var given = a.rules === undefined ? {} : a.rules;
    if (!isObj(given)) return err('BAD_RULES', 'The night rules are not readable.');
    var d = isObj(root.settings) && isObj(root.settings.defaults) ? root.settings.defaults : {};
    var checked = schema.normalizeRules({
      buyInCents: given.buyInCents !== undefined ? given.buyInCents : d.buyInCents,
      startingChips: given.startingChips !== undefined ? given.startingChips : d.startingChips,
      levelMs: given.levelMs !== undefined ? given.levelMs : isInt(d.levelMinutes) ? d.levelMinutes * 60000 : undefined,
      blinds: given.blinds !== undefined ? given.blinds : d.blinds,
    });
    if (!checked.ok) return err('BAD_RULES', checked.message);
    var order = schema.blindOrderProblem(checked.rules.blinds);
    if (order) return err('BAD_RULES', order);
    root.nights[a.id] = {
      id: a.id,
      status: 'open',
      createdAt: a.at,
      closedAt: null,
      rules: checked.rules,
      seats: [],
      entries: [],
      busts: [],
      chipAdjusts: [],
      clock: { levelIndex: 0, running: false, remainingMs: checked.rules.levelMs, anchorAt: a.at, savedAt: a.at },
      close: null,
    };
    root.openNightId = a.id;
    return null;
  }

  /* ================================================================== entries, busts and chips */

  function knownPlayer(root, playerId) {
    return typeof playerId === 'string' && own(root.players, playerId);
  }

  function seatPlayer(root, night, a) {
    if (!knownPlayer(root, a.playerId)) return err('UNKNOWN_PLAYER', 'There is no such player.');
    if (!isId(a.id)) return err('BAD_ID', 'The buy-in needs an id.');
    if (idTaken(night.entries, a.id)) return err('DUPLICATE_ID', 'That entry id is already used.');
    var s = stateOf(playerStates(night), a.playerId);
    if (s && s.entries > 0) return err('ALREADY_IN_NIGHT', nameOf(root, a.playerId) + ' is already in tonight. Use a rebuy for another entry.');
    night.entries.push({ id: a.id, playerId: a.playerId, kind: 'buyin', at: a.at, voidedAt: null });
    night.seats = night.seats.filter(function (id) {
      return id !== a.playerId;
    });
    night.seats.push(a.playerId); // join order: someone who left and came back joins again at the end
    return checkInvariants(root, night) || expectStatus(night, a.playerId, 'in');
  }

  function rebuy(root, night, a) {
    if (!knownPlayer(root, a.playerId)) return err('UNKNOWN_PLAYER', 'There is no such player.');
    if (!isId(a.id)) return err('BAD_ID', 'The rebuy needs an id.');
    if (idTaken(night.entries, a.id)) return err('DUPLICATE_ID', 'That entry id is already used.');
    var s = stateOf(playerStates(night), a.playerId);
    if (!s || s.entries === 0) return err('NOT_IN_NIGHT', nameOf(root, a.playerId) + ' has no buy-in tonight. Seat them first.');
    night.entries.push({ id: a.id, playerId: a.playerId, kind: 'rebuy', at: a.at, voidedAt: null });
    return checkInvariants(root, night) || expectStatus(night, a.playerId, 'in');
  }

  function voidEntry(root, night, a) {
    var line = findLine(night.entries, a.entryId);
    if (!line) return err('UNKNOWN_LINE', 'There is no such entry.');
    if (line.voidedAt !== null) return err('ALREADY_VOID', 'That entry is already undone.');
    line.voidedAt = a.at;
    return checkInvariants(root, night);
  }

  function bust(root, night, a) {
    if (!knownPlayer(root, a.playerId)) return err('UNKNOWN_PLAYER', 'There is no such player.');
    var s = stateOf(playerStates(night), a.playerId);
    if (!s || s.entries === 0) return err('NOT_IN_NIGHT', nameOf(root, a.playerId) + ' is not in tonight.');
    if (s.status !== 'in') return err('ALREADY_OUT', nameOf(root, a.playerId) + ' is already out.');
    var adjustId = a.adjustId === undefined ? a.id + '~chips' : a.adjustId;
    if (!isId(a.id) || !isId(adjustId)) return err('BAD_ID', 'The bust needs an id.');
    if (idTaken(night.busts, a.id) || idTaken(night.chipAdjusts, adjustId)) return err('DUPLICATE_ID', 'That bust id is already used.');
    night.busts.push({ id: a.id, playerId: a.playerId, adjustId: adjustId, at: a.at, voidedAt: null });
    night.chipAdjusts.push({ id: adjustId, playerId: a.playerId, delta: -s.chips, at: a.at, reason: 'bust', voidedAt: null });
    return checkInvariants(root, night) || expectStatus(night, a.playerId, 'out');
  }

  function voidBust(root, night, a) {
    var line = findLine(night.busts, a.bustId);
    if (!line) return err('UNKNOWN_LINE', 'There is no such bust.');
    if (line.voidedAt !== null) return err('ALREADY_VOID', 'That bust is already undone.');
    line.voidedAt = a.at;
    var chipLine = findLine(night.chipAdjusts, line.adjustId);
    if (chipLine && chipLine.reason === 'bust' && chipLine.voidedAt === null) chipLine.voidedAt = a.at; // the chips come back
    return checkInvariants(root, night);
  }

  /** A chip edit needs a player who is in the night and still in. */
  function editablePlayer(root, night, playerId) {
    if (!knownPlayer(root, playerId)) return { error: err('UNKNOWN_PLAYER', 'There is no such player.') };
    var s = stateOf(playerStates(night), playerId);
    if (!s || s.entries === 0) return { error: err('NOT_IN_NIGHT', nameOf(root, playerId) + ' is not in tonight.') };
    if (s.status !== 'in') return { error: err('PLAYER_OUT', nameOf(root, playerId) + ' is out, so their chips stay at 0. Undo the bust to edit them.') };
    return { state: s };
  }

  function adjustChips(root, night, a) {
    if (!isInt(a.delta) || a.delta === 0 || Math.abs(a.delta) > LIMITS.maxChips) return err('BAD_NUMBER', 'A chip step must be a whole number of chips, not 0.');
    if (!isId(a.id)) return err('BAD_ID', 'The chip change needs an id.');
    if (idTaken(night.chipAdjusts, a.id)) return err('DUPLICATE_ID', 'That chip change id is already used.');
    var who = editablePlayer(root, night, a.playerId);
    if (who.error) return who.error;
    night.chipAdjusts.push({ id: a.id, playerId: a.playerId, delta: a.delta, at: a.at, reason: 'manual', voidedAt: null });
    return checkInvariants(root, night);
  }

  function setChips(root, night, a) {
    if (!isInt(a.chips) || a.chips < 0 || a.chips > LIMITS.maxChips) return err('BAD_NUMBER', 'Chips must be a whole number, 0 or more.');
    if (!isId(a.id)) return err('BAD_ID', 'The chip change needs an id.');
    if (idTaken(night.chipAdjusts, a.id)) return err('DUPLICATE_ID', 'That chip change id is already used.');
    var who = editablePlayer(root, night, a.playerId);
    if (who.error) return who.error;
    var delta = a.chips - who.state.chips;
    if (delta === 0) return err('NO_CHANGE', nameOf(root, a.playerId) + ' already has ' + chipsText(a.chips) + ' chips.');
    night.chipAdjusts.push({ id: a.id, playerId: a.playerId, delta: delta, at: a.at, reason: 'manual', voidedAt: null });
    return checkInvariants(root, night);
  }

  function voidChipAdjust(root, night, a) {
    var line = findLine(night.chipAdjusts, a.adjustId);
    if (!line) return err('UNKNOWN_LINE', 'There is no such chip change.');
    if (line.voidedAt !== null) return err('ALREADY_VOID', 'That chip change is already undone.');
    if (line.reason === 'bust') return err('BUST_LINE', 'That chip change belongs to a bust. Undo the bust instead.');
    line.voidedAt = a.at;
    return checkInvariants(root, night);
  }

  /* ================================================================== the clock */

  /** The clock as it really is at `at`: a running clock that outlived its level jumps to the right one first. */
  function liveClock(night, at) {
    return blinds.catchUp(night.clock, night.rules, at);
  }

  function clockAction(change) {
    return function (root, night, a) {
      var next = change(liveClock(night, a.at), night.rules, a.at);
      next.savedAt = a.at;
      night.clock = next;
      return null;
    };
  }

  var clockStart = clockAction(function (clock, rules, at) {
    return blinds.startClock(clock, at);
  });
  var clockPause = clockAction(function (clock, rules, at) {
    return blinds.pauseClock(clock, at);
  });
  var clockResume = clockAction(function (clock, rules, at) {
    return blinds.resumeClock(clock, at);
  });
  var clockNext = clockAction(function (clock, rules, at) {
    return blinds.nextLevel(clock, rules, at);
  });
  var clockPrev = clockAction(function (clock, rules, at) {
    return blinds.prevLevel(clock, rules, at);
  });
  var clockTick = clockAction(function (clock) {
    return clock; // catch-up already happened; a tick is also a save, which clockAction stamps
  });

  /**
   * Run once by the shell right after a reload (R8): the clock comes back PAUSED, same level, at the time left
   * as of its last save. No catch-up on purpose: the time the browser was closed is not spent. This is an
   * addition to the contract, so the shell never has to patch a root by hand.
   */
  function clockRestore(root, night, a) {
    var restored = blinds.restoreClock(night.clock);
    restored.anchorAt = a.at;
    restored.savedAt = a.at;
    night.clock = restored;
    return null;
  }

  function editBlinds(root, night, a) {
    var table = schema.cleanBlinds(a.blinds);
    if (!table) return err('BAD_BLINDS', 'The blind table needs at least one level, each with whole numbers above 0 for both blinds.');
    var order = schema.blindOrderProblem(table);
    if (order) return err('BAD_BLINDS', order);
    var clock = liveClock(night, a.at); // catch up on the old table first: that is what the elapsed time was spent on
    night.rules.blinds = table;
    clock.levelIndex = Math.min(clock.levelIndex, table.length - 1);
    clock.savedAt = a.at;
    night.clock = clock;
    return null;
  }

  /* ================================================================== closing the night, erasing everything */

  function closeNight(root, night, a) {
    var d = derive(root, night.id, a.at);
    var verdict = payouts.checkClose(d, a.mode, a.payouts, a.override === undefined ? null : a.override);
    if (!verdict.canClose) {
      var reasons = verdict.blockers.map(function (b) {
        return b.message;
      });
      return err('CLOSE_BLOCKED', 'The night cannot be closed yet. ' + reasons.join(' '));
    }
    var given = a.payouts; // checkClose has made sure this is a map of whole cents for players of this night
    var placements = [];
    var complete = {};
    d.rows.forEach(function (r) {
      placements.push(r.playerId);
      complete[r.playerId] = own(given, r.playerId) ? given[r.playerId] : 0;
    });
    var stopped = blinds.pauseClock(liveClock(night, a.at), a.at); // a closed night's clock stands still
    night.clock = stopped;
    night.status = 'closed';
    night.closedAt = a.at;
    night.close = {
      mode: a.mode,
      payouts: complete,
      placements: placements,
      chipOverride: verdict.overrideApplies ? { gapChips: verdict.gapChips, at: a.at } : null,
      at: a.at,
    };
    root.openNightId = null;
    return null;
  }

  function eraseAll(root) {
    root.players = {};
    root.nights = {};
    root.openNightId = null;
    return null;
  }

  /* ================================================================== reopening the last closed night (S3) */

  function hasValidLine(list) {
    return Array.isArray(list) && list.some(function (line) {
      return isObj(line) && line.voidedAt === null;
    });
  }

  /**
   * THE REAL-NIGHT RULE. A closed night with no valid (not undone) entry is an "empty night": somebody pressed
   * Start a Night and then Close it with nobody in it (the way out of a night started by mistake). It stays
   * recorded, but it is never "the latest closed night": it cannot be reopened, it is not what Last Night shows,
   * and it is not a night of the season. Everything below that looks for a closed night skips it.
   */
  function isRealClosedNight(night) {
    return isObj(night) && night.status === 'closed' && isInt(night.closedAt) && hasValidLine(night.entries);
  }

  /**
   * The closed nights that have players, most recent first: the latest closedAt; a tie goes to the night created
   * later, then to the larger id, so the answer never depends on key order. [{ key, night }].
   */
  function realClosedNights(root) {
    if (!isObj(root) || !isObj(root.nights)) return [];
    return Object.keys(root.nights)
      .filter(function (key) {
        return isRealClosedNight(root.nights[key]);
      })
      .map(function (key) {
        return { key: key, night: root.nights[key] };
      })
      .sort(function (p, q) {
        return q.night.closedAt - p.night.closedAt || q.night.createdAt - p.night.createdAt || (p.key < q.key ? 1 : p.key > q.key ? -1 : 0);
      });
  }

  /** The closed night REOPEN_NIGHT acts on: the first of realClosedNights, or null. */
  function lastClosedNight(root) {
    var all = realClosedNights(root);
    return all.length ? all[0] : null;
  }

  /** Ids of the closed nights that have players, most recent first (the Season night count and the Last Night list). */
  function closedNightIds(root) {
    return realClosedNights(root).map(function (x) {
      return x.key;
    });
  }

  /** The id of the night "Last Night" means: the most recent closed night that has players, or null. */
  function lastNightId(root) {
    var last = lastClosedNight(root);
    return last ? last.key : null;
  }

  /**
   * A night in progress that nothing has happened in: no valid entry, no valid bust, no valid chip change
   * (undone lines do not count), and it has never been reopened (a night with history is never thrown away).
   */
  function isEmptyNight(night) {
    if (Array.isArray(night.reopens) && night.reopens.length > 0) return false;
    return !hasValidLine(night.entries) && !hasValidLine(night.busts) && !hasValidLine(night.chipAdjusts);
  }

  function playersInNight(night) {
    var count = 0;
    var states = playerStates(night);
    Object.keys(states).forEach(function (id) {
      if (states[id].entries > 0) count += 1;
    });
    return count;
  }

  /**
   * Can the night closed most recently be reopened right now? Used by REOPEN_NIGHT itself and by the screens
   * (so the button and the action can never disagree).
   *   { canReopenLast, nightId (the night it would reopen, or null), code (null when it can), message ('' when
   *     it can), discardsNightId (an empty night in progress that the reopen would throw away, or null) }
   */
  function reopenStatus(root) {
    if (!isObj(root) || !isObj(root.nights)) {
      return { canReopenLast: false, nightId: null, code: 'NO_CLOSED_NIGHT', message: 'There is no closed night to reopen.', discardsNightId: null };
    }
    var last = lastClosedNight(root);
    if (!last) return { canReopenLast: false, nightId: null, code: 'NO_CLOSED_NIGHT', message: 'There is no closed night to reopen.', discardsNightId: null };
    var open = openNightOf(root);
    if (open && !isEmptyNight(open)) {
      var n = playersInNight(open);
      return {
        canReopenLast: false,
        nightId: last.key,
        code: 'NIGHT_OPEN',
        message:
          'Another night is in progress' + (n > 0 ? ' (' + n + (n === 1 ? ' player' : ' players') + ' in it)' : '') +
          ', so the last closed night cannot be reopened. Close that night first, or undo everything in it so it is empty.',
        discardsNightId: null,
      };
    }
    return { canReopenLast: true, nightId: last.key, code: null, message: '', discardsNightId: open ? open.id : null };
  }

  var NOT_LATEST_TEXT = 'Only the night that was closed most recently can be reopened.';
  var EMPTY_NIGHT_TEXT = 'Nobody played in this night, so there is nothing to reopen.';

  /** A night that is closed but had nobody in it (see THE REAL-NIGHT RULE). */
  function isEmptyClosed(night) {
    return isObj(night) && night.status === 'closed' && !hasValidLine(night.entries);
  }

  function reopenNight(root, a) {
    if (typeof a.nightId === 'string' && own(root.nights, a.nightId) && isEmptyClosed(root.nights[a.nightId])) return err('EMPTY_NIGHT', EMPTY_NIGHT_TEXT);
    var status = reopenStatus(root);
    if (status.code === 'NO_CLOSED_NIGHT') return err('NO_CLOSED_NIGHT', status.message);
    if (a.nightId !== undefined && a.nightId !== status.nightId) return err('NOT_LATEST_CLOSED', NOT_LATEST_TEXT);
    if (!status.canReopenLast) return err(status.code, status.message);
    if (status.discardsNightId !== null) delete root.nights[status.discardsNightId]; // an empty night nobody used
    var night = root.nights[status.nightId];
    var shut = night.closedAt; // the moment it closed: what the clock showed then is what comes back
    var paused = blinds.pauseClock(liveClock(night, shut), shut);
    paused.anchorAt = a.at;
    paused.savedAt = a.at;
    night.clock = paused;
    if (!Array.isArray(night.reopens)) night.reopens = [];
    night.reopens.push({ at: a.at, previousClose: schema.clone(night.close) });
    night.status = 'open';
    night.closedAt = null;
    night.close = null;
    root.openNightId = status.nightId;
    return null;
  }

  /* ================================================================== applyAction */

  function onOpenNight(fn) {
    return function (root, a) {
      var night = openNightOf(root);
      if (!night) return err('NO_OPEN_NIGHT', 'There is no night in progress.');
      return fn(root, night, a);
    };
  }

  var HANDLERS = {
    START_NIGHT: startNight,
    ADD_PLAYER: addPlayer,
    RENAME_PLAYER: renamePlayer,
    SEAT_PLAYER: onOpenNight(seatPlayer),
    REBUY: onOpenNight(rebuy),
    VOID_ENTRY: onOpenNight(voidEntry),
    BUST: onOpenNight(bust),
    VOID_BUST: onOpenNight(voidBust),
    ADJUST_CHIPS: onOpenNight(adjustChips),
    SET_CHIPS: onOpenNight(setChips),
    VOID_CHIP_ADJUST: onOpenNight(voidChipAdjust),
    CLOCK_START: onOpenNight(clockStart),
    CLOCK_PAUSE: onOpenNight(clockPause),
    CLOCK_RESUME: onOpenNight(clockResume),
    CLOCK_NEXT: onOpenNight(clockNext),
    CLOCK_PREV: onOpenNight(clockPrev),
    CLOCK_TICK: onOpenNight(clockTick),
    CLOCK_RESTORE: onOpenNight(clockRestore),
    EDIT_BLINDS: onOpenNight(editBlinds),
    CLOSE_NIGHT: onOpenNight(closeNight),
    ERASE_ALL: eraseAll,
    REOPEN_NIGHT: reopenNight,
  };

  function refuse(code, message) {
    return { ok: false, error: { code: code, message: message } };
  }

  function applyAction(root, action) {
    try {
      if (!isObj(root) || !isObj(root.players) || !isObj(root.nights)) return refuse('BAD_ROOT', 'There is no readable saved state to change.');
      if (!isObj(action) || typeof action.type !== 'string') return refuse('BAD_ACTION', 'That is not an action.');
      if (!isInt(action.at) || action.at < 0) return refuse('BAD_TIME', 'The action has no valid time.');
      if (!own(HANDLERS, action.type)) return refuse('UNKNOWN_ACTION', 'Unknown action: ' + action.type + '.');
      var draft = schema.clone(root); // all changes happen on the copy; a refusal throws it away
      var problem = HANDLERS[action.type](draft, action);
      if (problem) return { ok: false, error: problem };
      draft.rev = (isInt(root.rev) ? root.rev : 0) + 1;
      return { ok: true, root: draft };
    } catch (e) {
      return refuse('INTERNAL', 'Something unexpected went wrong (' + (e && e.message) + '). Nothing was changed.');
    }
  }

  /* ================================================================== derive */

  function initialsOf(name) {
    var words = String(name).trim().split(/\s+/).filter(function (w) {
      return w !== '';
    });
    if (words.length === 0) return '?';
    var chars = function (w) {
      return Array.from(w);
    };
    if (words.length === 1) {
      var c = chars(words[0]);
      return (c[0] + (c[1] || '')).toUpperCase();
    }
    return (chars(words[0])[0] + chars(words[words.length - 1])[0]).toUpperCase();
  }

  function copyBlind(level) {
    return { sb: level.sb, bb: level.bb };
  }

  function clockView(night, now) {
    var rules = night.rules;
    var last = rules.blinds.length - 1;
    var at;
    var live;
    var running;
    if (night.status === 'closed' && isInt(night.closedAt)) {
      at = night.closedAt; // a closed night's clock stands still
      live = liveClock(night, at);
      running = false;
    } else {
      at = isInt(now) ? now : night.clock.savedAt;
      live = liveClock(night, at);
      running = live.running;
    }
    var index = Math.min(Math.max(live.levelIndex, 0), last);
    return {
      levelIndex: index,
      levelNumber: index + 1,
      levelCount: rules.blinds.length,
      running: running,
      remainingMs: blinds.remainingMs(live, at),
      levelMs: rules.levelMs,
      blinds: copyBlind(rules.blinds[index]),
      next: index < last ? copyBlind(rules.blinds[index + 1]) : null,
    };
  }

  function ledgerOf(root, night) {
    var rules = night.rules;
    var bustChips = Object.create(null);
    night.chipAdjusts.forEach(function (x) {
      if (x.reason === 'bust') bustChips[x.id] = x.delta;
    });
    var lines = [];
    night.entries.forEach(function (e, idx) {
      lines.push({ id: e.id, type: e.kind, playerId: e.playerId, name: nameOf(root, e.playerId), at: e.at, voided: e.voidedAt !== null, voidedAt: e.voidedAt, cents: rules.buyInCents, chips: rules.startingChips, order: 0, idx: idx });
    });
    night.busts.forEach(function (b, idx) {
      lines.push({ id: b.id, type: 'bust', playerId: b.playerId, name: nameOf(root, b.playerId), at: b.at, voided: b.voidedAt !== null, voidedAt: b.voidedAt, cents: 0, chips: own(bustChips, b.adjustId) ? bustChips[b.adjustId] : 0, order: 1, idx: idx });
    });
    night.chipAdjusts.forEach(function (x, idx) {
      if (x.reason === 'bust') return; // shown as part of its bust line
      lines.push({ id: x.id, type: 'chips', playerId: x.playerId, name: nameOf(root, x.playerId), at: x.at, voided: x.voidedAt !== null, voidedAt: x.voidedAt, cents: 0, chips: x.delta, order: 2, idx: idx });
    });
    lines.sort(function (p, q) {
      return p.at - q.at || p.order - q.order || p.idx - q.idx;
    });
    return lines.map(function (l) {
      delete l.order;
      delete l.idx;
      return l;
    });
  }

  /**
   * Everything a screen shows. One row per player with a valid entry, in place order (row 1 is first place):
   *   playerId, name, initials, joinIndex, entries, rebuys, paidInCents, status ('in'|'out'), chips, place.
   * Places: players still in by chips, highest first (a tie goes to whoever joined first), then the busted
   * by bust time, the latest bust first.
   * Totals: potCents, entryCount, expectedChips, countedChips, gapChips (counted minus expected), gapCents
   * (display only), inCount, outCount, playerCount. clock: the clock as of `now` with blinds now and next.
   * ledger: every entry, bust and chip change in time order, undone ones included (voided:true).
   * Reopening (S3): canReopen (true when REOPEN_NIGHT would reopen THIS night right now), reopenBlocked (null when
   * it can, else { code, message } with NOT_CLOSED, NOT_LATEST_CLOSED or NIGHT_OPEN), reopenDiscardsNightId (the
   * empty night in progress that the reopen would throw away, else null), reopenCount and reopens (what this night
   * was closed with before each reopen, oldest first: [{ at, previousClose:{ mode, at, payouts, placements,
   * chipOverride } }]). An open night with reopenCount above 0 is a night that is out of the season until it is
   * closed again.
   */
  function derive(root, nightId, now) {
    if (!isObj(root) || !isObj(root.nights) || !own(root.nights, nightId)) return null;
    var night = root.nights[nightId];
    var rules = night.rules;
    var states = playerStates(night);

    var rows = Object.keys(states)
      .map(function (id) {
        return states[id];
      })
      .filter(function (s) {
        return s.entries > 0;
      })
      .map(function (s) {
        var seat = night.seats.indexOf(s.playerId);
        var name = nameOf(root, s.playerId);
        return {
          playerId: s.playerId,
          name: name,
          initials: initialsOf(name),
          joinIndex: seat === -1 ? night.seats.length : seat,
          entries: s.entries,
          rebuys: s.rebuys,
          paidInCents: s.entries * rules.buyInCents,
          status: s.status,
          chips: s.chips,
          place: 0,
          _bustAt: s.bustAt,
          _bustIdx: s.bustIdx,
        };
      });
    var playersIn = rows
      .filter(function (r) {
        return r.status === 'in';
      })
      .sort(function (p, q) {
        return q.chips - p.chips || p.joinIndex - q.joinIndex;
      });
    var playersOut = rows
      .filter(function (r) {
        return r.status === 'out';
      })
      .sort(function (p, q) {
        return q._bustAt - p._bustAt || q._bustIdx - p._bustIdx;
      });
    var ordered = playersIn.concat(playersOut).map(function (r, i) {
      r.place = i + 1;
      delete r._bustAt;
      delete r._bustIdx;
      return r;
    });

    var entryCount = 0;
    night.entries.forEach(function (e) {
      if (e.voidedAt === null) entryCount += 1;
    });
    var expectedChips = entryCount * rules.startingChips;
    var countedChips = ordered.reduce(function (sum, r) {
      return sum + r.chips;
    }, 0);
    var gapChips = countedChips - expectedChips;
    var gapCents = payouts.chipsToCents(gapChips, rules); // display only, never feeds a payout
    var warnings = [];
    if (gapChips !== 0) {
      warnings.push({
        code: 'CHIP_GAP',
        message: chipsText(Math.abs(gapChips)) + ' chips ' + (gapChips < 0 ? 'short' : 'over') + ' (' + money.formatEuro(Math.abs(gapCents)) + ')',
      });
    }

    var reopen = reopenView(root, night);

    return {
      nightId: night.id,
      status: night.status,
      createdAt: night.createdAt,
      closedAt: night.closedAt,
      rules: { buyInCents: rules.buyInCents, startingChips: rules.startingChips, levelMs: rules.levelMs },
      chipValueText: chipsText(rules.startingChips) + ' chips = ' + money.formatEuro(rules.buyInCents),
      potCents: entryCount * rules.buyInCents,
      entryCount: entryCount,
      expectedChips: expectedChips,
      countedChips: countedChips,
      gapChips: gapChips,
      gapCents: gapCents,
      playerCount: ordered.length,
      inCount: playersIn.length,
      outCount: playersOut.length,
      rows: ordered,
      clock: clockView(night, now),
      ledger: ledgerOf(root, night),
      warnings: warnings,
      canReopen: reopen.canReopen,
      reopenBlocked: reopen.blocked,
      reopenDiscardsNightId: reopen.discardsNightId,
      reopenCount: reopen.history.length,
      reopens: reopen.history,
    };
  }

  /** The S3 fields of derive: can THIS night be reopened now, why not, and what it has been through already. */
  function reopenView(root, night) {
    var history = (Array.isArray(night.reopens) ? night.reopens : []).filter(isObj).map(function (r) {
      var c = isObj(r.previousClose) ? r.previousClose : {};
      return {
        at: r.at,
        previousClose: {
          mode: c.mode,
          at: c.at,
          payouts: schema.clone(isObj(c.payouts) ? c.payouts : {}),
          placements: Array.isArray(c.placements) ? c.placements.slice() : [],
          chipOverride: isObj(c.chipOverride) ? { gapChips: c.chipOverride.gapChips, at: c.chipOverride.at } : null,
        },
      };
    });
    var out = { canReopen: false, blocked: null, discardsNightId: null, history: history };
    if (night.status !== 'closed') {
      out.blocked = { code: 'NOT_CLOSED', message: 'This night is still open.' };
      return out;
    }
    if (isEmptyClosed(night)) {
      out.blocked = { code: 'EMPTY_NIGHT', message: EMPTY_NIGHT_TEXT };
      return out;
    }
    var status = reopenStatus(root);
    if (status.nightId !== night.id) {
      out.blocked = { code: 'NOT_LATEST_CLOSED', message: NOT_LATEST_TEXT };
    } else if (status.canReopenLast) {
      out.canReopen = true;
      out.discardsNightId = status.discardsNightId;
    } else {
      out.blocked = { code: status.code, message: status.message };
    }
    return out;
  }

  return {
    applyAction: applyAction,
    derive: derive,
    // additions to the contract
    ACTIONS: Object.keys(HANDLERS),
    nameKey: nameKey, // the one rule for "same player" (see THE NAME RULE); the Add Player screen calls this too
    cleanName: cleanName, // the name as stored: NFC, invisible characters gone, single spaces
    reopenStatus: reopenStatus, // S3: can the night closed most recently be reopened now (see REOPEN_NIGHT)
    closedNightIds: closedNightIds, // closed nights that have players, newest first: Last Night and the Season count
    lastNightId: lastNightId, // the newest of them, or null
  };
});
