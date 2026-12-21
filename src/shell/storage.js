/*
 * storage.js - the one place that touches localStorage (shell code, browser only).
 *
 *   pn.root.v1        the saved root, one JSON text
 *   pn.root.v1.prev   the rolling previous copy: the text that was in pn.root.v1 just before the last save
 *   pn.prefs.v1       this machine's display choices (TV margin, sound). Not part of the root, so a backup
 *                     restored on another laptop does not carry the first laptop's TV overscan
 *   pn.lock           the tab lock (written by tabguard.js, through the raw helpers below)
 *   pn.root.v1.damaged.<ms>   a saved text that could not be read, kept so nothing is ever thrown away silently
 *
 * Revision check. root.rev goes up by one on every accepted action (core). save() refuses to write when
 * what is stored has a higher rev than the one this tab last loaded or saved: another tab got there first.
 * Quota guard. Browsers give about 5 MiB of characters per origin. usage() reports the share used, a failed
 * write drops the previous copy and tries once more (the root matters more than its backup), and a write that
 * still fails comes back as a value, never a throw.
 *
 * Crash mirror. Chrome and Edge write localStorage to disk late and in batches: measured in B3, a page that saves
 * every second or every 5 seconds had its last 12 to 15 seconds missing after the browser was killed (a normal
 * close loses nothing). IndexedDB commits at once, so every save is also written to an IndexedDB copy, and
 * recover() runs before load() and puts that copy back when it is newer than what localStorage kept. localStorage
 * stays the primary store and the only place the rolling previous copy lives; the mirror is a safety net.
 * The photos (pn.photo.<playerId>, see photos.js) are mirrored the same way, one IndexedDB record per player, and
 * recover() puts them back after the root, for players who are in the root only.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  var KEY_ROOT = 'pn.root.v1';
  var KEY_PREV = 'pn.root.v1.prev';
  var KEY_PREFS = 'pn.prefs.v1';
  var KEY_DAMAGED = 'pn.root.v1.damaged.';
  var QUOTA_CHARS = 5 * 1024 * 1024;
  var WARN_FRACTION = 0.8;

  var ls = null;
  try {
    ls = global.localStorage;
    ls.getItem('pn.probe');
  } catch (e) {
    ls = null; // blocked by the browser (private window, site data switched off)
  }

  var knownRev = 0; // the rev of the last root this tab loaded or saved

  function available() {
    return ls !== null;
  }

  function getItem(key) {
    try {
      return ls ? ls.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function setItem(key, value) {
    if (!ls) return false;
    try {
      ls.setItem(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function removeItem(key) {
    try {
      if (ls) ls.removeItem(key);
    } catch (e) {
      /* nothing to do */
    }
  }

  function revOf(text) {
    if (text === null || text === undefined) return null;
    try {
      var x = JSON.parse(text);
      return x && typeof x === 'object' && Number.isSafeInteger(x.rev) ? x.rev : null;
    } catch (e) {
      return null;
    }
  }

  var IDB_NAME = 'pn.mirror.v1';
  var IDB_STORE = 'kv';
  var IDB_KEY = 'root';
  var idbPromise = null;

  /** Opens the mirror database once. Resolves to null (never rejects) when IndexedDB is missing or refuses. */
  function mirrorDb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve) {
      try {
        if (!global.indexedDB) {
          resolve(null);
          return;
        }
        var req = global.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function () {
          req.result.createObjectStore(IDB_STORE);
        };
        req.onsuccess = function () {
          resolve(req.result);
        };
        req.onerror = function () {
          resolve(null);
        };
        req.onblocked = function () {
          resolve(null);
        };
      } catch (e) {
        resolve(null);
      }
    });
    return idbPromise;
  }

  /** Fire and forget: a failing mirror must never get in the way of the real save. */
  function mirrorWrite(rev, text) {
    mirrorDb().then(function (db) {
      if (!db) return;
      try {
        db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put({ rev: rev, text: text }, IDB_KEY);
      } catch (e) {
        /* the mirror is optional */
      }
    });
  }

  /* ---- the photos (P1): one record per player in the same IndexedDB store, key 'photo.<playerId>',
   * value { at, text }: text is the JPEG data URL, or null for "this photo was removed" (a removal is a newer state too).
   * Written by photos.js at the same moment as the localStorage key, so the mirror is never older than localStorage. */
  var PHOTO_KEY = 'photo.';
  var PHOTO_LS_PREFIX = 'pn.photo.';
  var photoCheck = function () {
    return false;
  };

  /** photos.js hands over its own rule for "a photo worth keeping", so the mirror never restores something it would refuse. */
  function setPhotoCheck(fn) {
    if (typeof fn === 'function') photoCheck = fn;
  }

  /** Fire and forget, like mirrorWrite: a failing mirror must never get in the way of the real save. */
  function mirrorDo(fn) {
    mirrorDb().then(function (db) {
      if (!db) return;
      try {
        fn(db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE));
      } catch (e) {
        /* the mirror is optional */
      }
    });
  }

  function mirrorPhoto(playerId, text) {
    mirrorDo(function (store) {
      store.put({ at: Date.now(), text: text }, PHOTO_KEY + playerId);
    });
  }

  function mirrorPhotoRemove(playerId) {
    mirrorDo(function (store) {
      store.put({ at: Date.now(), text: null }, PHOTO_KEY + playerId);
    });
  }

  /** Every photo record gone (Erase everything, and a restore before it writes the backup's photos). */
  function mirrorPhotosClear() {
    mirrorDo(function (store) {
      store.delete(global.IDBKeyRange.bound(PHOTO_KEY, PHOTO_KEY + '￿'));
    });
  }

  /** Resolves to [{ id, at, text }] (an empty list when there is no mirror). Never rejects. */
  function mirrorReadPhotos() {
    return mirrorDb().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve) {
        var out = [];
        try {
          var req = db
            .transaction(IDB_STORE)
            .objectStore(IDB_STORE)
            .openCursor(global.IDBKeyRange.bound(PHOTO_KEY, PHOTO_KEY + '￿'));
          req.onsuccess = function () {
            var cursor = req.result;
            if (!cursor) {
              resolve(out);
              return;
            }
            var v = cursor.value;
            if (v && typeof v === 'object') out.push({ id: String(cursor.key).slice(PHOTO_KEY.length), at: v.at, text: v.text });
            cursor.continue();
          };
          req.onerror = function () {
            resolve(out);
          };
        } catch (e) {
          resolve(out);
        }
      });
    });
  }

  /** The ids of the players in the root that load() will read (the current one, else the previous copy). */
  function storedPlayerIds() {
    var ids = Object.create(null);
    [KEY_ROOT, KEY_PREV].some(function (key) {
      var text = getItem(key);
      if (text === null) return false;
      var m = PN.schema.migrate(text);
      if (!m.ok) return false;
      Object.keys(m.root.players).forEach(function (id) {
        ids[id] = true;
      });
      return true;
    });
    return ids;
  }

  /**
   * Run after the root has been recovered: puts back the photos the browser had not finished writing. A record is
   * used only for a player who is in the saved root (so an erase that was cut short can never bring a photo back);
   * a record for anyone else is dropped. A photo record that differs from the localStorage key replaces it (the
   * mirror is written together with the key, so it is the newer one); a removal record removes a key that is still
   * there. Never rejects, and never waits more than 1.5 seconds for IndexedDB. Resolves to how many keys it changed.
   */
  function recoverPhotos() {
    var timeout = new Promise(function (resolve) {
      global.setTimeout(function () {
        resolve(null);
      }, 1500);
    });
    return Promise.race([mirrorReadPhotos(), timeout])
      .then(function (list) {
        if (!list || list.length === 0) return 0;
        var ids = storedPlayerIds();
        var changed = 0;
        var orphans = [];
        list.forEach(function (r) {
          var key = PHOTO_LS_PREFIX + r.id;
          if (ids[r.id] !== true) {
            orphans.push(r.id);
            return;
          }
          if (r.text === null) {
            if (getItem(key) !== null) {
              removeItem(key);
              changed += 1;
            }
            return;
          }
          if (!photoCheck(r.text)) return;
          if (getItem(key) !== r.text && setItem(key, r.text)) changed += 1;
        });
        if (orphans.length > 0) {
          mirrorDo(function (store) {
            orphans.forEach(function (id) {
              store.delete(PHOTO_KEY + id);
            });
          });
        }
        return changed;
      })
      .catch(function () {
        return 0;
      });
  }

  function mirrorRead() {
    return mirrorDb().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var get = db.transaction(IDB_STORE).objectStore(IDB_STORE).get(IDB_KEY);
          get.onsuccess = function () {
            var v = get.result;
            resolve(v && typeof v.text === 'string' && Number.isSafeInteger(v.rev) ? v : null);
          };
          get.onerror = function () {
            resolve(null);
          };
        } catch (e) {
          resolve(null);
        }
      });
    });
  }

  /**
   * Run once before load(). If the mirror holds a newer root than localStorage kept (or localStorage lost it),
   * the mirror's copy goes back into localStorage. Resolves to null (nothing to do) or { rev, notice }; notice.checkClock
   * is true: the caller adds "Check the clock and the blinds." when a night is open. Never rejects,
   * and never waits more than 1.5 seconds for IndexedDB.
   */
  function recover() {
    if (!available()) return Promise.resolve(null);
    var timeout = new Promise(function (resolve) {
      global.setTimeout(function () {
        resolve(null);
      }, 1500);
    });
    return Promise.race([mirrorRead(), timeout])
      .then(function (m) {
        if (!m) return null;
        var cur = getItem(KEY_ROOT);
        var curRev = revOf(cur);
        if (curRev !== null && curRev >= m.rev) return null; // localStorage is as new as the mirror
        if (!PN.schema.migrate(m.text).ok) return null; // never put back something the core cannot read
        if (cur !== null && curRev === null) setItem(KEY_DAMAGED + Date.now(), cur); // keep the unreadable text
        else if (cur !== null) setItem(KEY_PREV, cur);
        if (!setItem(KEY_ROOT, m.text)) return null;
        return {
          rev: m.rev,
          notice: { level: 'warn', text: 'The browser had not finished writing the last few seconds to disk. The latest saved copy was restored.', checkClock: true },
        };
      })
      .catch(function () {
        return null;
      })
      .then(function (result) {
        // the photos next, against the root as it now stands in localStorage; they never change what recover() reports
        return recoverPhotos().then(function () {
          return result;
        });
      });
  }

  mirrorDb(); // open it now, so the first save does not wait for it

  /** Share of the quota used by this app's keys: { usedChars, limitChars, fraction }. */
  function usage() {
    var used = 0;
    try {
      for (var i = 0; i < ls.length; i += 1) {
        var key = ls.key(i);
        if (key && key.indexOf('pn.') === 0) used += key.length + (ls.getItem(key) || '').length;
      }
    } catch (e) {
      /* unreadable: report what we have */
    }
    return { usedChars: used, limitChars: QUOTA_CHARS, fraction: used / QUOTA_CHARS };
  }

  /**
   * Reads the saved state. Always returns { ok, root, source, notice }:
   *   source 'new'      nothing saved yet: a fresh empty root (nothing written until the first action)
   *   source 'current'  pn.root.v1 was fine
   *   source 'previous' pn.root.v1 was missing or damaged and the previous copy was used (notice says so)
   *   source 'empty'    both were damaged: the text is kept under pn.root.v1.damaged.<ms> and a fresh root is used
   * ok:false only when the browser blocks storage altogether (a fresh root is still returned so the page runs).
   */
  function load() {
    var schema = PN.schema;
    if (!available()) {
      return {
        ok: false,
        source: 'new',
        root: schema.emptyRoot(),
        notice: { level: 'error', text: 'This browser is blocking storage, so nothing will be saved. Do not use a private window, and check the site data settings.' },
      };
    }
    var cur = getItem(KEY_ROOT);
    var prev = getItem(KEY_PREV);
    if (cur === null && prev === null) {
      knownRev = 0;
      return { ok: true, source: 'new', root: schema.emptyRoot(), notice: null };
    }
    var m;
    if (cur !== null) {
      m = schema.migrate(cur);
      if (m.ok) {
        knownRev = m.root.rev;
        return { ok: true, source: 'current', root: m.root, notice: null };
      }
    }
    if (prev !== null) {
      m = schema.migrate(prev);
      if (m.ok) {
        // The main root is missing or the core rejected it. Put the good copy in its place, and keep the rejected
        // text under a rescue key, so the first change after this load is saved like any other. Left in place, the
        // rejected root would carry a higher rev than knownRev, save() would call that "another tab got there
        // first", and the tab would be stuck on the "Open in Another Tab" screen with no other tab open.
        if (cur !== null) setItem(KEY_DAMAGED + Date.now(), cur);
        var replaced = setItem(KEY_ROOT, prev);
        var storedRev = revOf(getItem(KEY_ROOT));
        knownRev = replaced || storedRev === null ? m.root.rev : Math.max(m.root.rev, storedRev);
        return {
          ok: true,
          source: 'previous',
          root: m.root,
          notice: { level: 'warn', text: 'The saved night could not be read, so the previous copy was loaded. The last few seconds may be missing. Check the players and chips.' },
        };
      }
    }
    var stamp = Date.now();
    if (cur !== null) setItem(KEY_DAMAGED + stamp, cur);
    if (prev !== null) setItem(KEY_DAMAGED + stamp + '.prev', prev);
    knownRev = 0;
    return {
      ok: true,
      source: 'empty',
      root: schema.emptyRoot(),
      notice: { level: 'error', text: 'The saved data was damaged and could not be read. A copy was kept in this browser (pn.root.v1.damaged). Starting empty.' },
    };
  }

  /** Writes the root. Returns { ok:true, usage } or { ok:false, code:'STALE'|'QUOTA'|'WRITE'|'NO_STORAGE', message }. */
  function save(root) {
    if (!available()) return { ok: false, code: 'NO_STORAGE', message: 'Storage is blocked in this browser.' };
    var text;
    try {
      text = JSON.stringify(root);
    } catch (e) {
      return { ok: false, code: 'WRITE', message: 'The night could not be turned into text.' };
    }
    var cur = getItem(KEY_ROOT);
    var curRev = revOf(cur);
    if (curRev !== null && curRev > knownRev) {
      return { ok: false, code: 'STALE', message: 'Another tab saved a newer version of this night. Nothing was overwritten.' };
    }
    if (cur !== null && curRev !== null) setItem(KEY_PREV, cur); // best effort: the backup is the first thing to give way
    var wrote = setItem(KEY_ROOT, text);
    if (!wrote) {
      removeItem(KEY_PREV);
      wrote = setItem(KEY_ROOT, text);
    }
    if (!wrote) {
      return { ok: false, code: 'QUOTA', message: 'The browser storage is full or refused the write. This change is NOT saved.' };
    }
    knownRev = root.rev;
    mirrorWrite(root.rev, text);
    return { ok: true, usage: usage() };
  }

  // address: the page address the data was first saved under ('' until the first start-up); Settings warns if it changes
  // theme: the name of the colour theme (theme.js owns the list); an unknown name is the default
  var PREF_DEFAULTS = { tvMarginPct: 0, soundOn: true, address: '', lastBackupAt: 0, theme: 'noir' };

  function validTheme(name) {
    return !!(PN.theme && PN.theme.valid(name));
  }

  function loadPrefs() {
    var out = { tvMarginPct: PREF_DEFAULTS.tvMarginPct, soundOn: PREF_DEFAULTS.soundOn, address: PREF_DEFAULTS.address, lastBackupAt: PREF_DEFAULTS.lastBackupAt, theme: PREF_DEFAULTS.theme };
    try {
      var x = JSON.parse(getItem(KEY_PREFS) || 'null');
      if (x && typeof x === 'object') {
        if (Number.isSafeInteger(x.tvMarginPct) && x.tvMarginPct >= 0 && x.tvMarginPct <= 12) out.tvMarginPct = x.tvMarginPct;
        if (typeof x.soundOn === 'boolean') out.soundOn = x.soundOn;
        if (typeof x.address === 'string' && x.address.length <= 500) out.address = x.address;
        if (Number.isSafeInteger(x.lastBackupAt) && x.lastBackupAt >= 0) out.lastBackupAt = x.lastBackupAt;
        if (validTheme(x.theme)) out.theme = x.theme;
      }
    } catch (e) {
      /* defaults */
    }
    return out;
  }

  function savePrefs(prefs) {
    return setItem(KEY_PREFS, JSON.stringify({ tvMarginPct: prefs.tvMarginPct, soundOn: prefs.soundOn, address: typeof prefs.address === 'string' ? prefs.address : '', lastBackupAt: Number.isSafeInteger(prefs.lastBackupAt) && prefs.lastBackupAt >= 0 ? prefs.lastBackupAt : 0, theme: validTheme(prefs.theme) ? prefs.theme : PREF_DEFAULTS.theme }));
  }

  /**
   * After "Erase everything": drops what the rolling backups still hold of the old night (the previous copy, any
   * damaged copies kept for rescue, photo keys), so nothing erased can come back. The display preferences stay.
   * Returns how many keys it removed.
   */
  function wipeHistory() {
    var ls = null;
    try {
      ls = global.localStorage;
    } catch (e) {
      return 0;
    }
    if (!ls) return 0;
    var doomed = [];
    for (var i = 0; i < ls.length; i += 1) {
      var key = ls.key(i);
      if (key === KEY_PREV || (key && (key.indexOf(KEY_DAMAGED) === 0 || key.indexOf('pn.photo.') === 0))) doomed.push(key);
    }
    doomed.forEach(function (k) {
      removeItem(k);
    });
    mirrorPhotosClear(); // the photo copies in the crash mirror go too, or an erased photo could come back
    return doomed.length;
  }

  /** Every localStorage key that starts with this prefix (the photos, one key per player, live under pn.photo.). */
  function keys(prefix) {
    var out = [];
    try {
      for (var i = 0; ls && i < ls.length; i += 1) {
        var k = ls.key(i);
        if (k && k.indexOf(prefix) === 0) out.push(k);
      }
    } catch (e) {
      /* unreadable: report what we have */
    }
    return out;
  }

  PN.storage = {
    keys: keys,
    setPhotoCheck: setPhotoCheck,
    mirrorPhoto: mirrorPhoto,
    mirrorPhotoRemove: mirrorPhotoRemove,
    mirrorPhotosClear: mirrorPhotosClear,
    KEY_ROOT: KEY_ROOT,
    KEY_PREV: KEY_PREV,
    KEY_PREFS: KEY_PREFS,
    WARN_FRACTION: WARN_FRACTION,
    available: available,
    getItem: getItem,
    setItem: setItem,
    removeItem: removeItem,
    usage: usage,
    recover: recover,
    load: load,
    save: save,
    loadPrefs: loadPrefs,
    savePrefs: savePrefs,
    wipeHistory: wipeHistory,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
