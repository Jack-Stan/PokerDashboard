/*
 * nav.js - which screen is showing (shell code, browser only).
 *
 *   Screens:  setup | table | close | settle | season | settings
 *   state     view      the screen the operator asked for (null = the natural one)
 *             nightId   which closed night the settle-up screen shows (null = the latest)
 *   screen()  the screen to show right now. It always fits the saved state, so a stale request can never show
 *             a screen with nothing behind it:
 *               a night is open     table, or close / settle / season / settings when asked for (settle-up of a closed
 *                                   night is read-only then: it says why that night cannot be reopened)
 *               no night is open    setup, or settle / season / settings when asked for
 *   back()              from Season or Settings, return to the screen that was showing before.
 *   go(view, nightId)   ask for a screen. After closing a night the Close screen asks for settle-up; after a
 *                       night starts, Setup asks for the table.
 *
 * Nothing here is game logic: it only picks a screen. Which nights count as closed nights (newest first, an empty
 * night closed by mistake never does) is the core's answer: PN.night.closedNightIds and PN.night.lastNightId.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;

  var state = Vue.shallowReactive({ view: null, nightId: null, prev: null });

  function root() {
    return PN.store.state.root;
  }

  function nightIsOpen() {
    var r = root();
    return !!r && r.openNightId !== null;
  }

  /* "Which nights are closed nights" is the core's answer, not ours: a night closed with nobody in it (one started by
     mistake) is never the latest closed night, never what Last Night shows and never a night of the season. */

  /** Ids of the closed nights that have players, the most recently closed first. */
  function closedNightIds() {
    var r = root();
    return r ? PN.night.closedNightIds(r) : [];
  }

  /** The night "Last Night" means, or null. */
  function lastClosedId() {
    var r = root();
    return r ? PN.night.lastNightId(r) : null;
  }

  /** The closed night the settle-up screen shows: the one asked for if it is one of them, else the latest. */
  function settleId() {
    if (state.nightId && closedNightIds().indexOf(state.nightId) !== -1) return state.nightId;
    return lastClosedId();
  }

  function screen() {
    var v = state.view;
    if (nightIsOpen()) {
      if (v === 'settle') return settleId() ? 'settle' : 'table';
      return v === 'close' || v === 'season' || v === 'settings' ? v : 'table';
    }
    if (v === 'settle') return settleId() ? 'settle' : 'setup';
    return v === 'season' || v === 'settings' ? v : 'setup';
  }

  function go(view, nightId) {
    if (view === 'season' || view === 'settings') {
      // remember where the operator came from, so Back returns there
      var here = screen();
      if (here !== 'season' && here !== 'settings') state.prev = { view: here, nightId: state.nightId };
    }
    state.view = view || null;
    state.nightId = nightId || null;
  }

  /** Back from Season or Settings to the screen that was showing before (or the natural screen). */
  function back() {
    var p = state.prev;
    state.prev = null;
    if (p && p.view !== 'table' && p.view !== 'setup') go(p.view, p.nightId);
    else go(null);
  }

  /** The address of this page without the part after ? or #: what the saved data is tied to. */
  function currentAddress() {
    try {
      return String(global.location.href).split(/[?#]/)[0];
    } catch (e) {
      return '';
    }
  }

  PN.nav = {
    state: state,
    screen: screen,
    go: go,
    back: back,
    nightIsOpen: nightIsOpen,
    closedNightIds: closedNightIds,
    lastClosedId: lastClosedId,
    settleId: settleId,
    currentAddress: currentAddress,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
