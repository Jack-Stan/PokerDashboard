/*
 * theme.js - the colour theme. Loaded in the <head>, before the page is drawn, so the right colours are there on the
 * first paint (no flash of the default theme).
 *
 * A theme is a name. styles/tv.css holds the colours as custom properties: :root is Noir (the default, and the look when
 * this script does not run), and html[data-theme="..."] overrides the same names. This file only decides which name is
 * on <html>, and keeps <meta name="color-scheme"> and <meta name="theme-color"> in step so the browser's own surfaces
 * (scrollbars, form controls, the window frame on some systems) match.
 *
 * The choice lives in the display preferences (localStorage key pn.prefs.v1, field "theme"; storage.js and store.js own
 * the saving). stored() reads that key directly, because it has to run before storage.js is loaded; it never throws:
 * a missing key, damaged JSON, an unknown name or blocked storage all give the default.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  var KEY_PREFS = 'pn.prefs.v1';
  var DEFAULT = 'noir';

  // id: the value of data-theme and of the saved field. scheme: the browser's colour-scheme. color: the page ground,
  // for <meta name="theme-color"> (keep it equal to --ground in tv.css).
  var THEMES = [
    { id: 'noir', name: 'Noir', scheme: 'dark', color: '#0c0c0d' },
    { id: 'felt', name: 'Felt', scheme: 'dark', color: '#0b1c15' },
    { id: 'ivory', name: 'Ivory', scheme: 'light', color: '#f1ece0' },
    { id: 'midnight', name: 'Midnight', scheme: 'dark', color: '#080c17' },
  ];

  function find(id) {
    for (var i = 0; i < THEMES.length; i += 1) {
      if (THEMES[i].id === id) return THEMES[i];
    }
    return null;
  }

  /** True for the name of a theme this page knows. */
  function valid(id) {
    return typeof id === 'string' && find(id) !== null;
  }

  /** The saved theme, read straight from localStorage; the default for anything that is not a known name. */
  function stored() {
    try {
      var x = JSON.parse(global.localStorage.getItem(KEY_PREFS) || 'null');
      if (x && typeof x === 'object' && valid(x.theme)) return x.theme;
    } catch (e) {
      /* storage blocked or damaged: the default */
    }
    return DEFAULT;
  }

  function setMeta(name, value) {
    try {
      var doc = global.document;
      var m = doc.querySelector('meta[name="' + name + '"]');
      if (!m) {
        m = doc.createElement('meta');
        m.setAttribute('name', name);
        doc.head.appendChild(m);
      }
      m.setAttribute('content', value);
    } catch (e) {
      /* a missing <head> is not worth stopping for */
    }
  }

  var current = DEFAULT;

  /** Puts a theme on the page now. An unknown name gives the default. Returns the name that was applied. */
  function apply(id) {
    var t = find(id) || find(DEFAULT);
    current = t.id;
    try {
      global.document.documentElement.setAttribute('data-theme', t.id);
    } catch (e) {
      /* nothing to draw on */
    }
    setMeta('color-scheme', t.scheme);
    setMeta('theme-color', t.color);
    return t.id;
  }

  PN.theme = {
    THEMES: THEMES,
    DEFAULT: DEFAULT,
    valid: valid,
    stored: stored,
    apply: apply,
    current: function () {
      return current;
    },
  };

  apply(stored());
})(typeof globalThis !== 'undefined' ? globalThis : this);
