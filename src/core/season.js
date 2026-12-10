/*
 * season.js - the leaderboard: one row per player over every CLOSED night (R9).
 *
 * Contract (Core contract v1): table.
 *   table(root)  [{ playerId, name, nights, entries, paidInCents, wonCents, netCents, wins }]
 *
 * Rules:
 *   - Closed nights only. An open night, however busy, changes nothing. An empty root gives [].
 *   - A player appears if they have at least one valid (not undone) entry in at least one closed night.
 *   - entries = valid entries; paidInCents = entries x that night's buy-in; wonCents = the payout recorded on the
 *     closed night; netCents = wonCents - paidInCents; nights = closed nights the player was in.
 *   - A win is the highest payout of a night, and a chop counts as a win for each player on it. A night that paid
 *     out nothing has no win. A one-player night is a win for that player (the rule as written).
 *   - Sorted by netCents, best first; ties by wins, most first; ties after that by name (case ignored), then id,
 *     so the same root always gives the same order. `name` is extra to the contract, for the screen.
 *
 * Works as a browser classic script (adds itself to the global PN) and as a Node require. Never throws.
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
    global.PN.season = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function isInt(v) {
    return typeof v === 'number' && Number.isSafeInteger(v);
  }

  function own(obj, key) {
    return obj !== null && obj !== undefined && typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  }

  /** What one closed night paid this player, as whole cents (anything unreadable counts as 0). */
  function payoutOf(payouts, id) {
    if (!own(payouts, id)) return 0;
    var v = payouts[id];
    return isInt(v) && v > 0 ? v : 0;
  }

  function addNight(acc, night) {
    if (!isObj(night) || night.status !== 'closed' || !isObj(night.close) || !isObj(night.rules) || !Array.isArray(night.entries)) return;
    var buyIn = night.rules.buyInCents;
    if (!isInt(buyIn)) return;
    var payouts = isObj(night.close.payouts) ? night.close.payouts : {};
    var entries = Object.create(null);
    night.entries.forEach(function (e) {
      if (isObj(e) && e.voidedAt === null && typeof e.playerId === 'string') entries[e.playerId] = (entries[e.playerId] || 0) + 1;
    });
    var ids = Object.keys(entries);
    var top = 0;
    ids.forEach(function (id) {
      var p = payoutOf(payouts, id);
      if (p > top) top = p;
    });
    ids.forEach(function (id) {
      var row = acc[id];
      if (!row) {
        row = { playerId: id, nights: 0, entries: 0, paidInCents: 0, wonCents: 0, wins: 0 };
        acc[id] = row;
      }
      var won = payoutOf(payouts, id);
      row.nights += 1;
      row.entries += entries[id];
      row.paidInCents += entries[id] * buyIn;
      row.wonCents += won;
      if (top > 0 && won === top) row.wins += 1;
    });
  }

  function compareText(p, q) {
    return p < q ? -1 : p > q ? 1 : 0;
  }

  function table(root) {
    try {
      if (!isObj(root) || !isObj(root.nights)) return [];
      var players = isObj(root.players) ? root.players : {};
      var acc = Object.create(null);
      Object.keys(root.nights).forEach(function (key) {
        addNight(acc, root.nights[key]);
      });
      var rows = Object.keys(acc).map(function (id) {
        var r = acc[id];
        var name = own(players, id) && isObj(players[id]) && typeof players[id].name === 'string' ? players[id].name : id;
        return {
          playerId: id,
          name: name,
          nights: r.nights,
          entries: r.entries,
          paidInCents: r.paidInCents,
          wonCents: r.wonCents,
          netCents: r.wonCents - r.paidInCents,
          wins: r.wins,
        };
      });
      rows.sort(function (p, q) {
        return q.netCents - p.netCents || q.wins - p.wins || compareText(p.name.toLowerCase(), q.name.toLowerCase()) || compareText(p.playerId, q.playerId);
      });
      return rows;
    } catch (e) {
      return [];
    }
  }

  return { table: table };
});
