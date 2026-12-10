/*
 * photos.js - the optional photo of each player (S6), kept for every future night (shell code, browser only).
 *
 * One localStorage key per player, pn.photo.<playerId>, holding a small JPEG as a data URL (about 256 px square,
 * quality 0.7, so roughly 10 to 25 thousand characters). Never inside the root: the core and the saved night know
 * nothing about photos, a photo can never make a night unreadable, and a full browser storage costs a photo, not a
 * night. Erase everything and a restored backup go through here too (wipeHistory in storage.js removes the keys,
 * reload() then refreshes the screen).
 *
 * Crash mirror (P1). Chrome and Edge write localStorage to disk late, so a photo taken just before the browser is
 * killed could be lost. Every set, remove and clear is therefore also written to the IndexedDB mirror in storage.js
 * (written at the same moment, so it is never older than localStorage), and storage.recover() puts the mirror's
 * copy back at start-up before reload() reads the keys.
 *
 * state.map is replaced, never edited, so the screens that read get() redraw when a photo changes. It has no
 * prototype: a player id such as "constructor" or "__proto__" is an ordinary key, never an inherited property (P2).
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;

  var PREFIX = 'pn.photo.';
  var HEADER = 'data:image/jpeg;base64,';
  var MAX_CHARS = 200000; // a camera photo downscaled to 256 px is far below this; it only stops a hand-made key from eating the storage

  var state = Vue.shallowReactive({ map: Object.create(null) });

  function validId(playerId) {
    return typeof playerId === 'string' && playerId !== '' && playerId.length <= 64;
  }

  function validPhoto(dataUrl) {
    return typeof dataUrl === 'string' && dataUrl.indexOf(HEADER) === 0 && dataUrl.length > HEADER.length && dataUrl.length <= MAX_CHARS;
  }

  /** A copy of a photo map, with no prototype. */
  function copyOf(map) {
    var out = Object.create(null);
    Object.keys(map).forEach(function (k) {
      out[k] = map[k];
    });
    return out;
  }

  /** Reads every photo key again. Call after anything that changed storage behind this module's back. */
  function reload() {
    var map = Object.create(null);
    PN.storage.keys(PREFIX).forEach(function (key) {
      var v = PN.storage.getItem(key);
      if (validPhoto(v)) map[key.slice(PREFIX.length)] = v;
    });
    state.map = map;
  }

  /** The player's photo as a data URL, or null (the screens then show the initials). Only the player's own photo counts. */
  function get(playerId) {
    if (typeof playerId !== 'string' || !Object.prototype.hasOwnProperty.call(state.map, playerId)) return null;
    return state.map[playerId];
  }

  /** Saves a photo. Returns { ok:true } or { ok:false, message } (never throws); the player keeps their initials on a failure. */
  function set(playerId, dataUrl) {
    if (!validId(playerId) || !validPhoto(dataUrl)) return { ok: false, message: 'That photo could not be used, so the player keeps their initials.' };
    if (!PN.storage.setItem(PREFIX + playerId, dataUrl)) {
      return { ok: false, message: 'The browser storage is full, so the photo was not saved. The player keeps their initials.' };
    }
    PN.storage.mirrorPhoto(playerId, dataUrl);
    var next = copyOf(state.map);
    next[playerId] = dataUrl;
    state.map = next;
    return { ok: true };
  }

  function remove(playerId) {
    if (!validId(playerId)) return;
    PN.storage.removeItem(PREFIX + playerId);
    PN.storage.mirrorPhotoRemove(playerId);
    var next = copyOf(state.map);
    delete next[playerId];
    state.map = next;
  }

  /** Every photo, { playerId: dataUrl }: what a backup file carries. The copy has no prototype either. */
  function all() {
    return copyOf(state.map);
  }

  /** Removes every photo (restoring a backup starts from nothing, so no old photo is left behind a new player). */
  function clear() {
    PN.storage.keys(PREFIX).forEach(function (k) {
      PN.storage.removeItem(k);
    });
    PN.storage.mirrorPhotosClear();
    state.map = Object.create(null);
  }

  PN.photos = { PREFIX: PREFIX, MAX_CHARS: MAX_CHARS, state: state, reload: reload, get: get, set: set, remove: remove, all: all, clear: clear, validPhoto: validPhoto };
  PN.storage.setPhotoCheck(validPhoto); // the mirror restores only what this module would accept
  reload();
})(typeof globalThis !== 'undefined' ? globalThis : this);
