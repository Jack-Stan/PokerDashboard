/*
 * payouts.js - who gets what at the close, and whether the night may close.
 *
 * Contract (Core contract v1): structureFor, proposeFinishing, proposeCashOut, reconcileChips, checkClose.
 * Everything that needs the night takes the object night.derive() returns, nothing else. Every function
 * works in whole cents and whole chips, never throws, and leaves its input alone.
 *
 *   structureFor(playerCount)    integer percentages in place order (Q4): 1 to 3 players [100],
 *                                4 to 6 [65, 35], 7 or more [50, 30, 20]
 *   proposeFinishing(derived)    { ok, mode:'finishing', payouts, structure, remainderCents, remainderTo, potCents }
 *                                Each share is floored to whole euros; what is left over goes to first place.
 *   proposeCashOut(derived)      { ok, mode:'cashout', payouts, leftoverCents, leftoverTo, chipLeader, ruleText, ... }
 *                                payout = floor(chips x pot / counted chips) in cents; the leftover cents go to the
 *                                chip leader (a tie goes to whoever joined first). When the chips reconcile this is
 *                                chips x chip value. With nobody holding chips: ok:false, code NO_CHIPS, all zeros.
 *   reconcileChips(derived)      { ok, expectedChips, countedChips, gapChips, gapCents }  gap = counted - expected;
 *                                gapCents is for display only and never feeds a payout.
 *   checkClose(derived, mode, payouts, override)
 *                                { canClose, blockers:[{code,message}], ... } - closing is blocked until the payouts are
 *                                whole cents that add up to the pot and, in cash-out mode, the chips reconcile or the
 *                                override { gapChips } names exactly the gap that is there now.
 *
 * `payouts` is { playerId: cents } with an entry for every player of the night (zeros included) in every result
 * these functions give. Messages carry the wording of the note: "1.00 EUR short", "100 chips short (0.40 EUR)".
 *
 * Additions to the contract: chipsToCents (the one display conversion, night.js uses it too) and mulDivFloor.
 *
 * Works as a browser classic script (adds itself to the global PN) and as a Node require.
 */
(function (global, factory) {
  'use strict';

  /* DEPENDENCIES (the one place this file names its siblings). */
  var isNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof require === 'function';
  var PN = global.PN || {};
  var deps = isNode ? [require('./money.js')] : [PN.money];
  var names = ['money.js'];
  for (var i = 0; i < deps.length; i += 1) {
    if (!deps[i]) throw new Error('payouts.js needs ' + names[i] + ' loaded before it');
  }
  var api = factory.apply(null, deps);

  if (isNode) {
    module.exports = api;
  } else {
    global.PN = global.PN || {};
    global.PN.payouts = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (money) {
  'use strict';

  var MODES = { finishing: true, cashout: true };

  /* ------------------------------------------------------------ small helpers */
  function isObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function isInt(v) {
    return typeof v === 'number' && Number.isSafeInteger(v);
  }

  function own(obj, key) {
    return obj !== null && obj !== undefined && typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function fail(code, message, extra) {
    var out = extra || {};
    out.ok = false;
    out.error = { code: code, message: message };
    return out;
  }

  function blocker(code, message) {
    return { code: code, message: message };
  }

  /**
   * floor(a * b / c) for whole numbers a >= 0, b >= 0, c > 0, exact even when a * b would pass 2^53.
   * Splits a into whole c's plus a rest below c, then double-and-add over the bits of b while keeping the
   * running value as q * c + r with r < c, so no step ever holds a number bigger than about 2 * c.
   */
  function mulDivFloor(a, b, c) {
    var whole = money.floorDiv(a, c);
    var rest = a - whole * c; // 0 <= rest < c
    var bits = [];
    var left = b;
    while (left > 0) {
      bits.push(left % 2);
      left = (left - (left % 2)) / 2;
    }
    var q = 0;
    var r = 0;
    for (var i = bits.length - 1; i >= 0; i -= 1) {
      q *= 2;
      r *= 2;
      if (r >= c) {
        r -= c;
        q += 1;
      }
      if (bits[i] === 1) {
        r += rest;
        if (r >= c) {
          r -= c;
          q += 1;
        }
      }
    }
    return whole * b + q;
  }

  /**
   * chips -> cents for DISPLAY ONLY, rounded to the nearest cent (half away from zero), "-0" never produced.
   * `rules` is { buyInCents, startingChips }: 1,000 chips are worth 1,000 x buy-in / starting chips.
   */
  function chipsToCents(chips, rules) {
    if (!isInt(chips) || !isObj(rules) || !isInt(rules.buyInCents) || !isInt(rules.startingChips) || rules.startingChips < 1) return 0;
    var abs = Math.abs(chips);
    var cents = money.floorDiv(2 * abs * rules.buyInCents + rules.startingChips, 2 * rules.startingChips);
    return chips < 0 && cents !== 0 ? -cents : cents;
  }

  /**
   * Reads what derive() gave us into a small, checked shape, or null when it is not a usable derive() result.
   * Rows come back in place order. Chips are summed from the rows themselves.
   */
  function readDerived(d) {
    if (!isObj(d) || !Array.isArray(d.rows) || !isInt(d.potCents) || d.potCents < 0) return null;
    if (!isInt(d.expectedChips) || d.expectedChips < 0) return null;
    var rows = [];
    var counted = 0;
    for (var i = 0; i < d.rows.length; i += 1) {
      var r = d.rows[i];
      if (!isObj(r) || typeof r.playerId !== 'string' || r.playerId === '' || !isInt(r.chips) || r.chips < 0) return null;
      counted += r.chips;
      rows.push({
        playerId: r.playerId,
        name: typeof r.name === 'string' && r.name !== '' ? r.name : r.playerId,
        chips: r.chips,
        joinIndex: isInt(r.joinIndex) ? r.joinIndex : i,
        place: isInt(r.place) ? r.place : i + 1,
        idx: i,
      });
    }
    rows.sort(function (p, q) {
      return p.place - q.place || p.idx - q.idx;
    });
    return { rows: rows, pot: d.potCents, expected: d.expectedChips, counted: counted, rules: isObj(d.rules) ? d.rules : {} };
  }

  function zeroMap(rows) {
    var out = {};
    rows.forEach(function (r) {
      out[r.playerId] = 0;
    });
    return out;
  }

  /** The chip leader: most chips, and on a tie whoever joined first. */
  function chipLeader(rows) {
    var best = null;
    rows.forEach(function (r) {
      if (best === null || r.chips > best.chips || (r.chips === best.chips && r.joinIndex < best.joinIndex)) best = r;
    });
    return best;
  }

  function cents(n) {
    return money.formatEuro(n);
  }

  /* ------------------------------------------------------------ structure and finishing order (Q4) */
  function structureFor(playerCount) {
    if (!isInt(playerCount) || playerCount <= 3) return [100];
    if (playerCount <= 6) return [65, 35];
    return [50, 30, 20];
  }

  function proposeFinishing(derived) {
    try {
      var d = readDerived(derived);
      if (!d) return fail('BAD_INPUT', 'There is no night to work the payouts out for.', { payouts: {} });
      var percents = structureFor(d.rows.length);
      var payouts = zeroMap(d.rows);
      var paid = 0;
      for (var k = 0; k < percents.length && k < d.rows.length; k += 1) {
        var share = money.floorDiv(percents[k] * d.pot, 10000) * 100; // whole euros
        payouts[d.rows[k].playerId] = share;
        paid += share;
      }
      var remainder = d.pot - paid;
      var first = d.rows.length > 0 ? d.rows[0].playerId : null;
      if (first !== null) payouts[first] += remainder;
      return {
        ok: true,
        mode: 'finishing',
        payouts: payouts,
        structure: percents.slice(0, Math.max(Math.min(percents.length, d.rows.length), 0)),
        remainderCents: first !== null ? remainder : 0,
        remainderTo: first,
        potCents: d.pot,
      };
    } catch (e) {
      return fail('INTERNAL', 'The payouts could not be worked out.', { payouts: {} });
    }
  }

  /* ------------------------------------------------------------ cash-out by chips */
  function proposeCashOut(derived) {
    try {
      var d = readDerived(derived);
      if (!d) return fail('BAD_INPUT', 'There is no night to work the payouts out for.', { payouts: {} });
      var payouts = zeroMap(d.rows);
      if (d.counted <= 0) {
        return fail('NO_CHIPS', 'Nobody holds any chips, so a cash-out cannot be worked out. Count the chips, or close on finishing order.', {
          mode: 'cashout',
          payouts: payouts,
          leftoverCents: 0,
          leftoverTo: null,
          chipLeader: null,
          potCents: d.pot,
          countedChips: d.counted,
          ruleText: '',
        });
      }
      var paid = 0;
      d.rows.forEach(function (r) {
        var base = mulDivFloor(r.chips, d.pot, d.counted);
        payouts[r.playerId] = base;
        paid += base;
      });
      var leftover = d.pot - paid; // 0 <= leftover < number of players
      var leader = chipLeader(d.rows);
      if (leftover > 0) payouts[leader.playerId] += leftover;
      var ruleText = 'Each payout is chips x pot / counted chips, rounded down to the cent. ' +
        (leftover > 0
          ? leftover + (leftover === 1 ? ' cent left over goes to ' : ' cents left over go to ') + leader.name + ', who has the most chips' + (isTied(d.rows, leader) ? ' and joined first' : '') + '.'
          : 'No cents are left over.');
      return {
        ok: true,
        mode: 'cashout',
        payouts: payouts,
        leftoverCents: leftover,
        leftoverTo: leftover > 0 ? leader.playerId : null,
        chipLeader: leader.playerId,
        potCents: d.pot,
        countedChips: d.counted,
        ruleText: ruleText,
      };
    } catch (e) {
      return fail('INTERNAL', 'The payouts could not be worked out.', { payouts: {} });
    }
  }

  /** True when someone else holds exactly as many chips as the leader (so the join order decided). */
  function isTied(rows, leader) {
    return rows.some(function (r) {
      return r.playerId !== leader.playerId && r.chips === leader.chips;
    });
  }

  /* ------------------------------------------------------------ the chip gap */
  function reconcileChips(derived) {
    try {
      var d = readDerived(derived);
      if (!d) return fail('BAD_INPUT', 'There is no night to count the chips for.', { expectedChips: 0, countedChips: 0, gapChips: 0, gapCents: 0 });
      var gap = d.counted - d.expected;
      return { ok: true, expectedChips: d.expected, countedChips: d.counted, gapChips: gap, gapCents: chipsToCents(gap, d.rules) };
    } catch (e) {
      return fail('INTERNAL', 'The chips could not be counted.', { expectedChips: 0, countedChips: 0, gapChips: 0, gapCents: 0 });
    }
  }

  /* ------------------------------------------------------------ the gate */
  function overrideCovers(override, gap) {
    return isObj(override) && isInt(override.gapChips) && override.gapChips === gap;
  }

  /**
   * May this night close? Always answers { canClose, blockers } and canClose is true exactly when nothing blocks.
   * Extra fields for the close screen: potCents, payoutTotalCents (null when a payout is not whole cents),
   * differenceCents (payouts minus pot), gapChips, gapCents, overrideApplies (the override was needed and fits).
   */
  function checkClose(derived, mode, payouts, override) {
    var blockers = [];
    var out = { canClose: false, blockers: blockers, potCents: 0, payoutTotalCents: null, differenceCents: null, gapChips: 0, gapCents: 0, overrideApplies: false };
    try {
      var d = readDerived(derived);
      if (!d) {
        blockers.push(blocker('BAD_INPUT', 'There is no night to close.'));
        return out;
      }
      out.potCents = d.pot;
      var known = {};
      d.rows.forEach(function (r) {
        known[r.playerId] = r.name;
      });

      if (typeof mode !== 'string' || !own(MODES, mode)) {
        blockers.push(blocker('UNKNOWN_MODE', 'Pick finishing order or cash-out by chips.'));
      }

      /* the payouts themselves: a map of whole, non-negative cents for players of this night */
      var valuesOk = false;
      if (!isObj(payouts)) {
        blockers.push(blocker('BAD_PAYOUTS', 'There are no payouts to check.'));
      } else {
        valuesOk = true;
        var total = 0;
        Object.keys(payouts).forEach(function (id) {
          var v = payouts[id];
          if (!own(known, id)) {
            blockers.push(blocker('UNKNOWN_PAYOUT_PLAYER', 'There is a payout for someone who is not in tonight\'s game.'));
          }
          if (!isInt(v) || v < 0) {
            valuesOk = false;
            blockers.push(blocker('BAD_PAYOUT_VALUE', 'The payout for ' + (own(known, id) ? known[id] : 'a player') + ' must be whole cents, 0 or more.'));
          } else {
            total += v;
          }
        });
        if (valuesOk) {
          out.payoutTotalCents = total;
          out.differenceCents = total - d.pot;
          if (total < d.pot) {
            blockers.push(blocker('PAYOUTS_SHORT', 'The payouts are ' + cents(d.pot - total) + ' short of the pot (' + cents(d.pot) + ').'));
          } else if (total > d.pot) {
            blockers.push(blocker('PAYOUTS_OVER', 'The payouts are ' + cents(total - d.pot) + ' over the pot (' + cents(d.pot) + ').'));
          }
        }
      }

      /* the chips, in cash-out mode only: finishing order ignores them */
      if (mode === 'cashout') {
        var gap = d.counted - d.expected;
        var gapCents = chipsToCents(gap, d.rules);
        out.gapChips = gap;
        out.gapCents = gapCents;
        if (d.counted <= 0) {
          blockers.push(blocker('NO_CHIPS', 'Nobody holds any chips, so a cash-out cannot close. Count the chips, or close on finishing order.'));
        } else if (gap !== 0) {
          if (overrideCovers(override, gap)) {
            out.overrideApplies = true;
          } else {
            blockers.push(blocker('CHIP_GAP', money.formatChips(Math.abs(gap)) + ' chips ' + (gap < 0 ? 'short' : 'over') + ' (' + cents(Math.abs(gapCents)) + '). Recount, or accept the gap and pay out pro rata on the counted chips.'));
          }
        }
      }

      out.canClose = blockers.length === 0;
      return out;
    } catch (e) {
      out.canClose = false;
      out.blockers = [blocker('INTERNAL', 'The close could not be checked.')];
      return out;
    }
  }

  return {
    structureFor: structureFor,
    proposeFinishing: proposeFinishing,
    proposeCashOut: proposeCashOut,
    reconcileChips: reconcileChips,
    checkClose: checkClose,
    // additions to the contract
    chipsToCents: chipsToCents,
    mulDivFloor: mulDivFloor,
  };
});
