/*
 * format.js - the two things the screens need that the core does not give them: the clock text and reading
 * what was typed into a form. Shell code (browser only, never imported by tests).
 *
 * No game maths lives here. Money and chips are formatted by PN.money, every game number comes from
 * PN.night.derive. This file only turns a time left (ms) into "mm:ss" and typed text into whole numbers,
 * and the Setup form's minutes into the milliseconds START_NIGHT wants.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /** Time left as "mm:ss". Rounds seconds up, so "00:00" only shows once the level really is over. */
  function formatClock(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) return '--:--';
    var total = Math.ceil(ms / 1000);
    var minutes = Math.floor(total / 60);
    return pad2(minutes) + ':' + pad2(total - minutes * 60);
  }

  /** "5000", "5,000", " 5 000 " -> 5000. Anything else (letters, decimals, negatives, empty) -> null. */
  function parseWholeNumber(text) {
    if (typeof text !== 'string') return null;
    var cleaned = text.replace(/[,\s]/g, '');
    if (!/^\d{1,15}$/.test(cleaned)) return null;
    var n = Number(cleaned);
    return Number.isSafeInteger(n) ? n : null;
  }

  /** Level length typed in minutes -> milliseconds for the START_NIGHT action, or null. */
  function minutesToMs(text) {
    var minutes = parseWholeNumber(text);
    if (minutes === null) return null;
    var ms = minutes * 60000;
    return Number.isSafeInteger(ms) ? ms : null;
  }

  /** Cents -> the text of an input box: "20.00" (PN.money does the formatting, this drops the unit). */
  function euroInput(cents) {
    return PN.money.formatEuro(cents).replace(/ EUR$/, '').replace(/,/g, '');
  }

  /** Whole chips -> the text of an input box: "5,000". */
  function chipsInput(chips) {
    return PN.money.formatChips(chips);
  }

  var timeFormat = null;

  /** A time stamp (ms) as the clock on the wall shows it, in the machine's own format: "21:04:15". */
  function timeOfDay(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return '';
    if (!timeFormat) timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    return timeFormat.format(new Date(ms));
  }

  var dayFormat = null;

  /** A time stamp (ms) as a day and time in the machine's own format: "Fri, 18 Dec, 23:41". */
  function dayAndTime(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return '';
    if (!dayFormat) dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return dayFormat.format(new Date(ms));
  }

  /**
   * Initials for an avatar, the same rule as the core's derive() uses for a night's rows ("Maeve" -> "MA",
   * "Mary Jane Doe" -> "MD"). Only for screens whose data does not carry initials (the season rows). Display only.
   */
  function initials(name) {
    var words = String(name).trim().split(/\s+/).filter(function (w) {
      return w !== '';
    });
    if (words.length === 0) return '?';
    if (words.length === 1) {
      var c = Array.from(words[0]);
      return (c[0] + (c[1] || '')).toUpperCase();
    }
    return (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toUpperCase();
  }

  /** A place (1, 2, 3 ...) as text: "1st", "2nd", "3rd", "4th", "11th", "22nd". Text only; the place itself comes from derive. */
  function ordinal(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '';
    var lastTwo = n % 100;
    var last = n % 10;
    var suffix = lastTwo >= 11 && lastTwo <= 13 ? 'th' : last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th';
    return n + suffix;
  }

  /** A chip step or gap with its sign shown: "+500", "-100", "0". PN.money groups the digits; this only adds the plus. */
  function signedChips(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '?';
    return (n > 0 ? '+' : '') + PN.money.formatChips(n);
  }

  /** The same for euros: "+0.40 EUR", "-0.40 EUR", "0.00 EUR". */
  function signedEuro(cents) {
    if (typeof cents !== 'number' || !isFinite(cents)) return '? EUR';
    return (cents > 0 ? '+' : '') + PN.money.formatEuro(cents);
  }

  PN.format = {
    ordinal: ordinal,
    signedChips: signedChips,
    signedEuro: signedEuro,
    timeOfDay: timeOfDay,
    dayAndTime: dayAndTime,
    initials: initials,
    formatClock: formatClock,
    parseWholeNumber: parseWholeNumber,
    minutesToMs: minutesToMs,
    euroInput: euroInput,
    chipsInput: chipsInput,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
