/*
 * schema.js - the shape of the saved state, how to start one, how to check one, how to read an old one.
 *
 * Contract (Core contract v1): emptyRoot, validateRoot, migrate. Extra exports are listed at the bottom.
 *
 * The root (one JSON value, schema 1):
 *   root   { schema:1, rev, players:{id:{id,name,createdAt}}, nights:{id:Night}, openNightId|null,
 *            settings:{ tvMarginPct, soundOn, defaults:{buyInCents, startingChips, levelMinutes, blinds[]} } }
 *   Night  { id, status:'open'|'closed', createdAt, closedAt|null,
 *            rules:{buyInCents, startingChips, levelMs, blinds:[{sb,bb}]},
 *            seats:[playerId],                                       join order, no repeats
 *            entries:[{id, playerId, kind:'buyin'|'rebuy', at, voidedAt|null}],
 *            busts:[{id, playerId, adjustId, at, voidedAt|null}],    adjustId = the chip line this bust made
 *            chipAdjusts:[{id, playerId, delta, at, reason:'manual'|'bust', voidedAt|null}],
 *            clock:{levelIndex, running, remainingMs, anchorAt, savedAt},
 *            close:null | {mode:'finishing'|'cashout', payouts:{playerId:cents}, placements:[playerId],
 *                          chipOverride:null|{gapChips, at}, at},
 *            reopens?:[{at, previousClose:{mode, payouts, placements, chipOverride, at}}] }
 *   `reopens` (added in S3, optional, so older saves and backups load unchanged and the schema stays 1) is the
 *   audit trail of a night that was closed, reopened and maybe closed again: one entry per reopen, oldest first,
 *   holding the close record it had before. It is history only; nothing is computed from it.
 *   Chips are never stored; they are derived (see night.js). Photos are never in the root: they live
 *   under their own storage keys (pn.photo.<playerId>). Every number is a whole number: cents, chips, ms.
 *
 * `rev` goes up by one on every accepted action (night.js does that); the shell uses it to spot a stale save.
 */
(function (global, factory) {
  'use strict';

  /* DEPENDENCIES (the one place this file names its siblings). */
  var isNode = typeof module === 'object' && module !== null && typeof module.exports === 'object' && typeof require === 'function';
  var PN = global.PN || {};
  var deps = isNode ? [require('./blinds.js')] : [PN.blinds];
  var names = ['blinds.js'];
  for (var i = 0; i < deps.length; i += 1) {
    if (!deps[i]) throw new Error('schema.js needs ' + names[i] + ' loaded before it');
  }
  var api = factory.apply(null, deps);

  if (isNode) {
    module.exports = api;
  } else {
    global.PN = global.PN || {};
    global.PN.schema = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (blinds) {
  'use strict';

  var SCHEMA_VERSION = 1;

  // Sanity limits. They keep chips x cents far under 2^53 so every product stays an exact integer.
  var LIMITS = {
    maxBuyInCents: 100000, // 1,000.00 EUR
    maxStartingChips: 1000000,
    maxLevelMs: 24 * 60 * 60 * 1000,
    maxBlindLevels: 100,
    maxBlind: 1000000000,
    maxChips: 100000000, // per player
    maxNameLength: 40,
    maxIdLength: 64,
  };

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

  /** An id: a non-empty string, not absurdly long, and not the one key that breaks plain objects. */
  function isId(v) {
    return typeof v === 'string' && v.length > 0 && v.length <= LIMITS.maxIdLength && v !== '__proto__';
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /** A blind table checked and copied: [{sb, bb}] with positive finite numbers (up to 2 decimals), or null if it is not one. */
  function cleanBlinds(value) {
    if (!Array.isArray(value) || value.length === 0 || value.length > LIMITS.maxBlindLevels) return null;
    var out = [];
    for (var i = 0; i < value.length; i += 1) {
      var level = value[i];
      if (!isObj(level)) return null;
      if (typeof level.sb !== 'number' || typeof level.bb !== 'number') return null;
      if (!isFinite(level.sb) || !isFinite(level.bb)) return null;
      var sb = Math.round(level.sb * 100) / 100;
      var bb = Math.round(level.bb * 100) / 100;
      if (sb <= 0 || bb <= 0 || sb > LIMITS.maxBlind || bb > LIMITS.maxBlind) return null;
      out.push({ sb: sb, bb: bb });
    }
    return out;
  }

  /**
   * The order rule for a blind table somebody is entering NOW (a new night, an edited table): a level's small
   * blind may equal its big blind but may not be bigger. Returns a message naming the first bad level, or null.
   * It is deliberately NOT part of cleanBlinds or validateRoot: a night saved before this rule existed must
   * still load, so only the actions that take new input apply it.
   */
  function blindOrderProblem(table) {
    if (!Array.isArray(table)) return null;
    for (var i = 0; i < table.length; i += 1) {
      var level = table[i];
      if (isObj(level) && typeof level.sb === 'number' && typeof level.bb === 'number' && isFinite(level.sb) && isFinite(level.bb) && level.sb > level.bb) {
        return 'Level ' + (i + 1) + ': the small blind (' + level.sb + ') is bigger than the big blind (' + level.bb + '). The small blind can match the big blind or be smaller, not bigger.';
      }
    }
    return null;
  }

  /** Checks a night's rules. Returns { ok:true, rules } (a clean copy) or { ok:false, message }. */
  function normalizeRules(raw) {
    if (!isObj(raw)) return { ok: false, message: 'The night rules are missing.' };
    if (!isInt(raw.buyInCents) || raw.buyInCents < 1 || raw.buyInCents > LIMITS.maxBuyInCents) {
      return { ok: false, message: 'The buy-in must be a whole number of cents, above 0 and up to 1,000.00 EUR.' };
    }
    if (!isInt(raw.startingChips) || raw.startingChips < 1 || raw.startingChips > LIMITS.maxStartingChips) {
      return { ok: false, message: 'The starting chips must be a whole number, above 0 and up to 1,000,000.' };
    }
    if (!isInt(raw.levelMs) || raw.levelMs < 1 || raw.levelMs > LIMITS.maxLevelMs) {
      return { ok: false, message: 'The level length must be a whole number of milliseconds, above 0 and up to 24 hours.' };
    }
    var table = cleanBlinds(raw.blinds);
    if (!table) {
      return { ok: false, message: 'The blind table needs at least one level, each with a small blind and a big blind that are whole numbers above 0.' };
    }
    return { ok: true, rules: { buyInCents: raw.buyInCents, startingChips: raw.startingChips, levelMs: raw.levelMs, blinds: table } };
  }

  /* ------------------------------------------------------------ emptyRoot */
  function emptyRoot() {
    return {
      schema: SCHEMA_VERSION,
      rev: 0,
      players: {},
      nights: {},
      openNightId: null,
      settings: {
        tvMarginPct: 0,
        soundOn: true,
        defaults: {
          buyInCents: 2000,
          startingChips: 5000,
          levelMinutes: 15,
          blinds: blinds.defaultBlinds(),
        },
      },
    };
  }

  /* ------------------------------------------------------------ validateRoot */
  function validateNight(key, n, root, bad) {
    var where = 'night ' + key;
    if (!isObj(n)) return bad(where + ' is not an object');
    if (n.id !== key) bad(where + ': id does not match its key');
    if (n.status !== 'open' && n.status !== 'closed') bad(where + ': status must be open or closed');
    if (!isInt(n.createdAt)) bad(where + ': createdAt must be a whole number');
    if (n.status === 'open' && n.closedAt !== null) bad(where + ': an open night has no closedAt');
    if (n.status === 'closed' && !isInt(n.closedAt)) bad(where + ': a closed night needs a closedAt');

    var rules = normalizeRules(n.rules);
    if (!rules.ok) bad(where + ': ' + rules.message);

    var isPlayer = function (id) {
      return typeof id === 'string' && own(root.players, id);
    };

    if (!Array.isArray(n.seats)) {
      bad(where + ': seats must be a list');
    } else {
      var seen = {};
      n.seats.forEach(function (id) {
        if (!isPlayer(id)) bad(where + ': a seat belongs to a player that does not exist');
        else if (own(seen, id)) bad(where + ': a player is seated twice');
        seen[id] = true;
      });
    }

    var lineChecks = function (name, list, extra) {
      if (!Array.isArray(list)) return bad(where + ': ' + name + ' must be a list');
      var ids = {};
      list.forEach(function (line, i) {
        var at = where + ' ' + name + '[' + i + ']';
        if (!isObj(line)) return bad(at + ' is not an object');
        if (!isId(line.id)) bad(at + ': bad id');
        else if (own(ids, line.id)) bad(at + ': id used twice');
        else ids[line.id] = true;
        if (!isPlayer(line.playerId)) bad(at + ': belongs to a player that does not exist');
        if (!isInt(line.at)) bad(at + ': at must be a whole number');
        if (line.voidedAt !== null && !isInt(line.voidedAt)) bad(at + ': voidedAt must be null or a whole number');
        extra(line, at);
      });
    };
    lineChecks('entries', n.entries, function (e, at) {
      if (e.kind !== 'buyin' && e.kind !== 'rebuy') bad(at + ': kind must be buyin or rebuy');
    });
    lineChecks('busts', n.busts, function (b, at) {
      if (b.adjustId !== undefined && typeof b.adjustId !== 'string') bad(at + ': adjustId must be text');
    });
    lineChecks('chipAdjusts', n.chipAdjusts, function (x, at) {
      if (!isInt(x.delta)) bad(at + ': delta must be a whole number');
      if (x.reason !== 'manual' && x.reason !== 'bust') bad(at + ': reason must be manual or bust');
    });

    var c = n.clock;
    if (!isObj(c)) {
      bad(where + ': clock is missing');
    } else {
      var levels = rules.ok ? rules.rules.blinds.length : 1;
      if (!isInt(c.levelIndex) || c.levelIndex < 0 || c.levelIndex >= levels) bad(where + ': clock level is outside the blind table');
      if (typeof c.running !== 'boolean') bad(where + ': clock.running must be true or false');
      if (!isInt(c.remainingMs) || c.remainingMs < 0) bad(where + ': clock time left must be a whole number, 0 or more');
      if (!isInt(c.anchorAt)) bad(where + ': clock.anchorAt must be a whole number');
      if (!isInt(c.savedAt)) bad(where + ': clock.savedAt must be a whole number');
    }

    if (n.status === 'open') {
      if (n.close !== null) bad(where + ': an open night has no close record');
    } else if (n.status === 'closed') {
      validateClose(where, n, rules, isPlayer, bad);
    }

    if (n.reopens !== undefined) validateReopens(where, n.reopens, bad);
  }

  /**
   * The audit trail of reopened nights. Only the shape is checked: the old close record is history, and after a
   * reopen the entries may have changed, so its payouts no longer have to add up to today's pot.
   */
  function validateReopens(where, list, bad) {
    if (!Array.isArray(list)) return bad(where + ': reopens must be a list');
    list.forEach(function (r, i) {
      var at = where + ' reopens[' + i + ']';
      if (!isObj(r)) return bad(at + ' is not an object');
      if (!isInt(r.at)) bad(at + ': at must be a whole number');
      var c = r.previousClose;
      if (!isObj(c)) return bad(at + ': previousClose must be an object');
      if (c.mode !== 'finishing' && c.mode !== 'cashout') bad(at + ': previousClose mode must be finishing or cashout');
      if (!isInt(c.at)) bad(at + ': previousClose.at must be a whole number');
      if (c.chipOverride !== null && !(isObj(c.chipOverride) && isInt(c.chipOverride.gapChips) && isInt(c.chipOverride.at))) {
        bad(at + ': previousClose chipOverride must be null or { gapChips, at }');
      }
      if (!Array.isArray(c.placements) || !c.placements.every(function (id) { return typeof id === 'string'; })) {
        bad(at + ': previousClose placements must be a list of player ids');
      }
      if (!isObj(c.payouts)) {
        bad(at + ': previousClose payouts must be an object');
      } else if (!Object.keys(c.payouts).every(function (id) { return isInt(c.payouts[id]) && c.payouts[id] >= 0; })) {
        bad(at + ': every previous payout must be whole cents, 0 or more');
      }
    });
  }

  function validateClose(where, n, rules, isPlayer, bad) {
    var c = n.close;
    if (!isObj(c)) return bad(where + ': a closed night needs a close record');
    if (c.mode !== 'finishing' && c.mode !== 'cashout') bad(where + ': close mode must be finishing or cashout');
    if (!isInt(c.at)) bad(where + ': close.at must be a whole number');
    if (c.chipOverride !== null && !(isObj(c.chipOverride) && isInt(c.chipOverride.gapChips) && isInt(c.chipOverride.at))) {
      bad(where + ': chipOverride must be null or { gapChips, at }');
    }
    if (!Array.isArray(c.placements)) {
      bad(where + ': close placements must be a list');
    } else {
      var seen = {};
      c.placements.forEach(function (id) {
        if (!isPlayer(id) || own(seen, id)) bad(where + ': placements must list each known player once');
        seen[id] = true;
      });
    }
    if (!isObj(c.payouts)) return bad(where + ': close payouts must be an object');
    var total = 0;
    var wholeCents = true;
    Object.keys(c.payouts).forEach(function (id) {
      var cents = c.payouts[id];
      if (!isPlayer(id)) bad(where + ': a payout belongs to a player that does not exist');
      if (!isInt(cents) || cents < 0) {
        wholeCents = false;
        bad(where + ': every payout must be whole cents, 0 or more');
      } else {
        total += cents;
      }
    });
    if (wholeCents && rules.ok && Array.isArray(n.entries)) {
      var validEntries = n.entries.filter(function (e) {
        return isObj(e) && e.voidedAt === null;
      }).length;
      var pot = validEntries * rules.rules.buyInCents;
      if (total !== pot) bad(where + ': payouts add up to ' + total + ' cents but the pot is ' + pot);
    }
  }

  /** Checks a root. Never throws. Returns { ok, errors:[text] }. */
  function validateRoot(x) {
    var errors = [];
    var bad = function (message) {
      if (errors.length < 30) errors.push(message);
    };
    try {
      if (!isObj(x)) {
        bad('the saved state is not an object');
      } else {
        if (x.schema !== SCHEMA_VERSION) bad('schema must be ' + SCHEMA_VERSION);
        if (!isInt(x.rev) || x.rev < 0) bad('rev must be a whole number, 0 or more');
        if (!isObj(x.players)) bad('players must be an object');
        if (!isObj(x.nights)) bad('nights must be an object');
        if (x.openNightId !== null && typeof x.openNightId !== 'string') bad('openNightId must be null or an id');
        validateSettings(x.settings, bad);
        if (isObj(x.players)) {
          Object.keys(x.players).forEach(function (id) {
            var p = x.players[id];
            if (!isObj(p)) return bad('player ' + id + ' is not an object');
            if (p.id !== id) bad('player ' + id + ': id does not match its key');
            if (typeof p.name !== 'string' || p.name.trim() === '') bad('player ' + id + ': name must be text');
            if (!isInt(p.createdAt)) bad('player ' + id + ': createdAt must be a whole number');
          });
        }
        if (isObj(x.players) && isObj(x.nights)) {
          var open = 0;
          Object.keys(x.nights).forEach(function (key) {
            validateNight(key, x.nights[key], x, bad);
            if (isObj(x.nights[key]) && x.nights[key].status === 'open') open += 1;
          });
          if (x.openNightId === null) {
            if (open > 0) bad('a night is open but openNightId is null');
          } else if (typeof x.openNightId === 'string') {
            if (!own(x.nights, x.openNightId)) bad('openNightId points at a night that does not exist');
            else if (!isObj(x.nights[x.openNightId]) || x.nights[x.openNightId].status !== 'open') bad('openNightId points at a night that is not open');
            if (open > 1) bad('more than one night is open');
          }
        }
      }
    } catch (e) {
      bad('the saved state could not be read: ' + (e && e.message));
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function validateSettings(s, bad) {
    if (!isObj(s)) return bad('settings must be an object');
    if (!isInt(s.tvMarginPct) || s.tvMarginPct < 0 || s.tvMarginPct > 50) bad('settings.tvMarginPct must be a whole number from 0 to 50');
    if (typeof s.soundOn !== 'boolean') bad('settings.soundOn must be true or false');
    var d = s.defaults;
    if (!isObj(d)) return bad('settings.defaults must be an object');
    var asRules = { buyInCents: d.buyInCents, startingChips: d.startingChips, levelMs: isInt(d.levelMinutes) ? d.levelMinutes * 60000 : d.levelMinutes, blinds: d.blinds };
    var check = normalizeRules(asRules);
    if (!check.ok) bad('settings.defaults: ' + check.message);
  }

  /* ------------------------------------------------------------ migrate */
  function refuse(code, message) {
    return { ok: false, error: { code: code, message: message } };
  }

  /**
   * Turns whatever was saved into a root this version can use, or says why not. Accepts the root itself,
   * its JSON text, or a backup file that wraps the root as { root: {...} } (the backup format is built last;
   * photos in a backup are the shell's business, not the root's). Never throws, never changes its input.
   * Only schema 1 exists, so today this is "check it and hand back a copy"; a later schema adds a step here.
   */
  function migrate(input) {
    try {
      var x = input;
      if (typeof x === 'string') {
        try {
          x = JSON.parse(x);
        } catch (e) {
          return refuse('NOT_JSON', 'The saved data is not readable text.');
        }
      }
      if (!isObj(x)) return refuse('NOT_A_ROOT', 'The saved data is not a poker night save.');
      if (!own(x, 'schema') && isObj(x.root)) x = x.root; // a backup file wraps the root
      if (!isObj(x) || x.schema !== SCHEMA_VERSION) {
        return refuse('UNKNOWN_SCHEMA', 'This save was made by a version this app does not know (schema ' + (isObj(x) ? String(x.schema) : '?') + ').');
      }
      var copy = clone(x);
      var verdict = validateRoot(copy);
      if (!verdict.ok) return refuse('INVALID_ROOT', 'The save is damaged: ' + verdict.errors.slice(0, 3).join('; ') + '.');
      return { ok: true, root: copy };
    } catch (e) {
      return refuse('INTERNAL', 'The saved data could not be read.');
    }
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    LIMITS: LIMITS,
    emptyRoot: emptyRoot,
    validateRoot: validateRoot,
    migrate: migrate,
    // helpers night.js shares (additions to the contract)
    normalizeRules: normalizeRules,
    cleanBlinds: cleanBlinds,
    blindOrderProblem: blindOrderProblem,
    isObj: isObj,
    isInt: isInt,
    isId: isId,
    own: own,
    clone: clone,
  };
});
