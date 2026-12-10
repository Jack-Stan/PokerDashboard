/*
 * settle.js - who pays whom once the payouts are fixed (R7).
 *
 * Contract (Core contract v1): nets, lines.
 *   nets(derived, payouts)  { playerId: payout - paid in } for every player of the night (a player on 0 is in the
 *                           map). `derived` is the night.derive() result, `payouts` is { playerId: cents }; a player
 *                           missing from `payouts` is paid 0. Anything unreadable (no night, a payout that is not whole
 *                           cents) gives {} - the screens only call this on payouts that passed checkClose.
 *   lines(netMap)           [{ from, to, cents }]: `from` owes money (net < 0) and pays `to`, who is owed money
 *                           (net > 0), cents a positive whole number. Players on 0 are left out. The nets must add up to
 *                           0 and be whole numbers, otherwise there is nothing sensible to say and the answer is [].
 *
 * How the fewest lines are found. A set of nets that adds up to 0 can be split into groups that each add up to 0 on
 * their own; every group of k people needs exactly k - 1 payments (and never fewer, or it would split again), so the
 * fewest payments overall = non-zero nets minus the most groups. Up to 16 non-zero nets the most groups is found
 * exactly (a bitmask walk, about a million steps); past 16 it is one group settled greedily (largest debt against
 * largest credit), which still conserves every net and uses at most non-zero minus 1 lines but may not be the minimum.
 * The answer does not depend on the order of the keys in the map.
 *
 * Works as a browser classic script (adds itself to the global PN) and as a Node require.
 */
(function (global, factory) {
  'use strict';

  /* DEPENDENCIES: none. (Every other core file declares its siblings in this same spot.) */
  var isNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof require === 'function';
  var api = factory();

  if (isNode) {
    module.exports = api;
  } else {
    global.PN = global.PN || {};
    global.PN.settle = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_EXACT = 16; // non-zero nets up to which the grouping is exact

  function isObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function isInt(v) {
    return typeof v === 'number' && Number.isSafeInteger(v);
  }

  function own(obj, key) {
    return obj !== null && obj !== undefined && typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  }

  /* ------------------------------------------------------------ nets */
  function nets(derived, payouts) {
    try {
      if (!isObj(derived) || !Array.isArray(derived.rows) || !isObj(payouts)) return {};
      var out = {};
      for (var i = 0; i < derived.rows.length; i += 1) {
        var r = derived.rows[i];
        if (!isObj(r) || typeof r.playerId !== 'string' || !isInt(r.paidInCents)) return {};
        var got = own(payouts, r.playerId) ? payouts[r.playerId] : 0;
        if (!isInt(got) || got < 0) return {};
        out[r.playerId] = got - r.paidInCents;
      }
      return out;
    } catch (e) {
      return {};
    }
  }

  /* ------------------------------------------------------------ lines */
  function byLeftThenId(p, q) {
    return q.left - p.left || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0);
  }

  /** Settles one group that adds up to 0: largest debt pays largest credit until everyone is square. */
  function settleGroup(group, out) {
    var debtors = [];
    var creditors = [];
    group.forEach(function (x) {
      if (x.v < 0) debtors.push({ id: x.id, left: -x.v });
      else if (x.v > 0) creditors.push({ id: x.id, left: x.v });
    });
    debtors.sort(byLeftThenId);
    creditors.sort(byLeftThenId);
    while (debtors.length > 0 && creditors.length > 0) {
      var d = debtors[0];
      var c = creditors[0];
      var pay = Math.min(d.left, c.left);
      out.push({ from: d.id, to: c.id, cents: pay });
      d.left -= pay;
      c.left -= pay;
      if (d.left === 0) debtors.shift();
      if (c.left === 0) creditors.shift();
      debtors.sort(byLeftThenId);
      creditors.sort(byLeftThenId);
    }
  }

  /**
   * Splits `items` ({ id, v }, at most MAX_EXACT of them, adding up to 0) into the largest number of groups that
   * each add up to 0. best[mask] = the most zero-sum prefixes over any ordering of the people in `mask`; the
   * ordering that reaches best[full] is rebuilt from pick[] and cut wherever the running sum is 0.
   */
  function splitZeroSum(items) {
    var n = items.length;
    var full = (1 << n) - 1;
    var sums = new Float64Array(full + 1);
    var best = new Int8Array(full + 1);
    var pick = new Int8Array(full + 1);
    var mask;
    var i;
    for (mask = 1; mask <= full; mask += 1) {
      var low = mask & -mask;
      sums[mask] = sums[mask ^ low] + items[31 - Math.clz32(low)].v;
    }
    for (mask = 1; mask <= full; mask += 1) {
      var top = -1;
      var who = -1;
      for (i = 0; i < n; i += 1) {
        if ((mask & (1 << i)) !== 0) {
          var candidate = best[mask ^ (1 << i)];
          if (candidate > top) {
            top = candidate;
            who = i;
          }
        }
      }
      best[mask] = top + (sums[mask] === 0 ? 1 : 0);
      pick[mask] = who;
    }
    var order = [];
    mask = full;
    while (mask !== 0) {
      order.push(pick[mask]);
      mask ^= 1 << pick[mask];
    }
    order.reverse();
    var groups = [];
    var current = [];
    var run = 0;
    order.forEach(function (index) {
      current.push(items[index]);
      run += items[index].v;
      if (run === 0) {
        groups.push(current);
        current = [];
      }
    });
    return groups;
  }

  function lines(netMap) {
    try {
      if (!isObj(netMap)) return [];
      var ids = Object.keys(netMap).sort();
      var items = [];
      var total = 0;
      for (var i = 0; i < ids.length; i += 1) {
        var v = netMap[ids[i]];
        if (!isInt(v)) return [];
        total += v;
        if (v !== 0) items.push({ id: ids[i], v: v });
      }
      if (total !== 0 || items.length === 0) return [];
      var groups = items.length <= MAX_EXACT ? splitZeroSum(items) : [items];
      var out = [];
      groups.forEach(function (group) {
        settleGroup(group, out);
      });
      return out;
    } catch (e) {
      return [];
    }
  }

  return { nets: nets, lines: lines };
});
