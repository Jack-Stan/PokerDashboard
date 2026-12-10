/*
 * backup.js - save everything to one file, and restore from one (S1) (shell code, browser only).
 *
 * The file is JSON, named poker-night-backup-YYYY-MM-DD-HHMM.json (local time):
 *
 *   { app: 'poker-night', format: 1, schema: <root.schema>, exportedAt: <ISO text>, exportedAtMs: <ms>,
 *     root: <the saved root, exactly as the core keeps it>, photos: { <playerId>: <JPEG data URL> } }
 *
 * download()          builds the file from what is in memory now and hands it to the browser as a download.
 * parse(text)         checks a file before anything is touched: JSON, the app marker, the format number, the root
 *                     through PN.schema.migrate (the core is the judge), the photos (only JPEG data URLs of players
 *                     who are in the root). Returns { ok, root, photos, dropped, summary, exportedAtMs } or
 *                     { ok: false, message }. Nothing is changed by parse.
 * summarize(root, n)  the counts the preview shows, for a backup and for what is here now.
 * restore(parsed)     replaces everything: the root first (saved like any change, with a higher rev than both the
 *                     old and the backup root, so the IndexedDB mirror and the other copies can never win over
 *                     it), then the photos, then the page reloads and boots from storage exactly as after a crash.
 *                     The screens never get half a restore: if the root cannot be saved nothing else is touched.
 * needsBackup()       true when a night has been closed since the last downloaded backup (the settle-up prompt).
 * session             { at, fileName } of the last download since this page opened (the Close screen shows it).
 *
 * Where the downloaded file lands is the browser's choice (the Downloads folder by default); the README says to
 * copy it off the laptop.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  var APP = 'poker-night';
  var FORMAT = 1;
  var MAX_FILE_BYTES = 25 * 1024 * 1024; // a night with 18 players and photos is well under 1 MB; this stops a wrong file
  var CONFIRM_WORD = 'RESTORE';
  var NOTICE_KEY = 'pn.restored'; // sessionStorage: tells the page that boots after a restore what was restored

  // What was downloaded since this page opened (the Close screen shows it): { at, fileName }, at 0 = nothing yet.
  var session = global.Vue.shallowReactive({ at: 0, fileName: '' });

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /** poker-night-backup-2026-12-18-2130.json, from the local clock. */
  function fileName(date) {
    var d = date || new Date();
    return 'poker-night-backup-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
  }

  function count(o) {
    return o && typeof o === 'object' ? Object.keys(o).length : 0;
  }

  /** Counts for the preview. `photos` is { playerId: dataUrl } (or null). Nothing here is money. */
  function summarize(root, photos) {
    if (!root || !root.nights) return { players: 0, closedNights: 0, openNight: false, photos: count(photos), newestClosedAt: null };
    // Closed nights that have players, by the core's own rule: a night closed with nobody in it (a night started by
    // mistake) is not a night of the season, so it is neither counted here nor a reason to ask for a backup.
    var real = PN.night.closedNightIds(root);
    var newest = null;
    real.forEach(function (id) {
      var n = root.nights[id];
      if (typeof n.closedAt === 'number' && (newest === null || n.closedAt > newest)) newest = n.closedAt;
    });
    return { players: count(root.players), closedNights: real.length, openNight: root.openNightId !== null && root.openNightId !== undefined, photos: count(photos), newestClosedAt: newest };
  }

  function build(root, photos, nowMs) {
    return {
      app: APP,
      format: FORMAT,
      schema: root.schema,
      exportedAt: new Date(nowMs).toISOString(),
      exportedAtMs: nowMs,
      root: root,
      photos: photos,
    };
  }

  /** What is in this browser now, as a summary. */
  function current() {
    return summarize(PN.store.state.root, PN.photos.all());
  }

  function download() {
    var root = PN.store.state.root;
    if (!root) return { ok: false, message: 'There is nothing to back up yet.' };
    var now = Date.now();
    var name = fileName(new Date(now));
    var text;
    try {
      text = JSON.stringify(build(root, PN.photos.all(), now));
    } catch (e) {
      return { ok: false, message: 'The data could not be turned into a file.' };
    }
    try {
      var blob = new global.Blob([text], { type: 'application/json' });
      var url = global.URL.createObjectURL(blob);
      var a = global.document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      a.style.display = 'none';
      global.document.body.appendChild(a);
      a.click();
      a.remove();
      global.setTimeout(function () {
        global.URL.revokeObjectURL(url);
      }, 60000);
    } catch (e) {
      return { ok: false, message: 'The browser would not save the file. Check that downloads are not blocked for this page.' };
    }
    PN.store.setPrefs({ lastBackupAt: now });
    session.at = now;
    session.fileName = name;
    return { ok: true, fileName: name, bytes: text.length, at: now, summary: summarize(root, PN.photos.all()) };
  }

  function fail(message) {
    return { ok: false, message: message };
  }

  function parse(text) {
    if (typeof text !== 'string' || text.trim() === '') return fail('The file is empty.');
    if (text.length > MAX_FILE_BYTES) return fail('The file is far too big to be a Poker Night backup.');
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return fail('This is not a Poker Night backup: the file is not readable. Choose the file that was downloaded from Settings.');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.app !== APP) {
      return fail('This is not a Poker Night backup. Choose the file that was downloaded from Settings (poker-night-backup-....json).');
    }
    if (!Number.isSafeInteger(data.format) || data.format < 1) return fail('This backup file has no valid format number.');
    if (data.format > FORMAT) return fail('This backup was made by a newer version of Poker Night. Open it with that version.');
    var m = PN.schema.migrate(data.root);
    if (!m.ok) return fail('The data inside this backup cannot be used. ' + m.error.message);
    var photos = Object.create(null); // no prototype: a player called "constructor" is an ordinary key
    var dropped = 0;
    var given = data.photos && typeof data.photos === 'object' && !Array.isArray(data.photos) ? data.photos : {};
    Object.keys(given).forEach(function (id) {
      if (Object.prototype.hasOwnProperty.call(m.root.players, id) && PN.photos.validPhoto(given[id])) photos[id] = given[id];
      else dropped += 1;
    });
    return {
      ok: true,
      root: m.root,
      photos: photos,
      dropped: dropped,
      exportedAtMs: Number.isSafeInteger(data.exportedAtMs) && data.exportedAtMs > 0 ? data.exportedAtMs : 0,
      summary: summarize(m.root, photos),
    };
  }

  function rememberRestored(parsed) {
    try {
      global.sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ players: parsed.summary.players, nights: parsed.summary.closedNights, photos: parsed.summary.photos, open: parsed.summary.openNight }));
    } catch (e) {
      /* the notice is a courtesy */
    }
  }

  /** Called once at start-up: the sentence to show after a restore, or ''. */
  function takeRestoredNotice() {
    var raw = null;
    try {
      raw = global.sessionStorage.getItem(NOTICE_KEY);
      global.sessionStorage.removeItem(NOTICE_KEY);
    } catch (e) {
      return '';
    }
    if (!raw) return '';
    try {
      var x = JSON.parse(raw);
      var parts = [x.players + (x.players === 1 ? ' player' : ' players'), x.nights + (x.nights === 1 ? ' closed night' : ' closed nights'), x.photos + (x.photos === 1 ? ' photo' : ' photos')];
      return 'Backup restored: ' + parts.join(', ') + (x.open ? ', and a night in progress (the clock is paused)' : '') + '.';
    } catch (e) {
      return '';
    }
  }

  /**
   * Replaces everything with the parsed backup (from parse). Returns { ok: false, message } when it could not, with
   * nothing changed; on success the page reloads (so this does not return to a usable page).
   */
  function restore(parsed) {
    var st = PN.store.state;
    if (!parsed || !parsed.ok) return fail('There is no checked backup to restore.');
    if (st.tab !== 'mine') return fail('This tab is not the one running Poker Night, so it cannot restore. Close the other tab first.');
    var cur = st.root;
    var rev = Math.max(cur ? cur.rev : 0, parsed.root.rev) + 1;
    var next = Object.assign({}, parsed.root, { rev: rev });
    var saved = PN.storage.save(next);
    if (!saved.ok) return fail(saved.message + ' Nothing was replaced.');
    // The root is in. Photos next: all of them replaced, so no old photo stays behind a restored player.
    PN.photos.clear();
    var failed = 0;
    Object.keys(parsed.photos).forEach(function (id) {
      if (!PN.photos.set(id, parsed.photos[id]).ok) failed += 1;
    });
    st.root = next; // memory now matches storage, so the last save on page close writes the restored data
    if (parsed.exportedAtMs) PN.store.setPrefs({ lastBackupAt: Math.max(parsed.exportedAtMs, st.prefs.lastBackupAt || 0) });
    rememberRestored(parsed);
    if (failed > 0) {
      // the data is restored; some photos did not fit. Say so after the reload.
      try {
        global.sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ players: parsed.summary.players, nights: parsed.summary.closedNights, photos: parsed.summary.photos - failed, open: parsed.summary.openNight }));
      } catch (e) {
        /* courtesy only */
      }
    }
    global.setTimeout(function () {
      global.location.reload();
    }, 150);
    return { ok: true, photosFailed: failed };
  }

  /** True when a night has been closed since the last backup was downloaded (or restored). */
  function needsBackup() {
    var s = summarize(PN.store.state.root, null);
    return s.newestClosedAt !== null && s.newestClosedAt > (PN.store.state.prefs.lastBackupAt || 0);
  }

  PN.backup = {
    APP: APP,
    FORMAT: FORMAT,
    CONFIRM_WORD: CONFIRM_WORD,
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    fileName: fileName,
    summarize: summarize,
    current: current,
    download: download,
    parse: parse,
    restore: restore,
    needsBackup: needsBackup,
    session: session,
    takeRestoredNotice: takeRestoredNotice,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
