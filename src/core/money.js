/*
 * money.js - integer cents, integer chips, nothing else.
 *
 * Contract (Core contract v1): parseEuro, formatEuro, formatChips, floorDiv.
 *   parseEuro(text)    "20" "20.5" "20,50" -> 2000 2050 2050 cents; anything else -> null. Never throws.
 *   formatEuro(cents)  "20.00 EUR", "-0.40 EUR", thousands grouped: "1,234.50 EUR".
 *   formatChips(n)     "5,000", "-100".
 *   floorDiv(a, b)     integer floor of a / b (toward minus infinity), never -0. b = 0 throws a RangeError.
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
    global.PN.money = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** Integer floor division. Exact for any integers whose dividend is a safe integer. */
  function floorDiv(a, b) {
    if (typeof a !== 'number' || typeof b !== 'number' || !isFinite(a) || !isFinite(b) || b === 0) {
      throw new RangeError('floorDiv needs two finite numbers and a divisor that is not 0');
    }
    var r = a % b; // same sign as a, exact
    if (r !== 0 && (r < 0) !== (b < 0)) r += b; // r now has the sign of b: a = q * b + r with q the floor
    return (a - r) / b + 0; // a - r is an exact multiple of b, so the division is exact; "+ 0" turns -0 into 0
  }

  /** "20" "20.5" "20,50" -> cents. Max two decimals, no sign, no exponent, no letters, no spaces inside. */
  function parseEuro(text) {
    if (typeof text !== 'string') return null;
    var m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
    if (!m) return null;
    var euros = Number(m[1]);
    var fraction = m[2] === undefined ? 0 : Number((m[2] + '0').slice(0, 2));
    var cents = euros * 100 + fraction;
    return Number.isSafeInteger(cents) ? cents : null;
  }

  function group(n) {
    var s = String(n);
    var out = '';
    while (s.length > 3) {
      out = ',' + s.slice(-3) + out;
      s = s.slice(0, -3);
    }
    return s + out;
  }

  /** Whole cents -> "20.00 EUR". A non-number reads "? EUR" instead of throwing on the big screen. */
  function formatEuro(cents) {
    if (typeof cents !== 'number' || !isFinite(cents)) return '? EUR';
    var n = Math.round(cents);
    var abs = Math.abs(n);
    var euros = floorDiv(abs, 100);
    var rest = abs - euros * 100;
    return (n < 0 ? '-' : '') + group(euros) + '.' + (rest < 10 ? '0' : '') + rest + ' EUR';
  }

  /** Whole chips -> "5,000". */
  function formatChips(chips) {
    if (typeof chips !== 'number' || !isFinite(chips)) return '?';
    var n = Math.round(chips);
    return (n < 0 ? '-' : '') + group(Math.abs(n));
  }

  return { parseEuro: parseEuro, formatEuro: formatEuro, formatChips: formatChips, floorDiv: floorDiv };
});
