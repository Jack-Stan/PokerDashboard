/*
 * AddPlayer.js - R2: add a player at any time, before or during the night, while the clock keeps running.
 *
 * Two ways in:
 *   - tap a known player who is not at the table tonight (SEAT_PLAYER), or
 *   - type a name: a new name makes a player (ADD_PLAYER) and seats them (SEAT_PLAYER); a name that matches a
 *     known player by the core's name rule (PN.night.nameKey: capital letters, extra spaces and Unicode form do
 *     not matter) offers that existing player and never makes a second one. The hint shows the name as the core
 *     will store it (PN.night.cleanName). A player who is already at the table gets a message instead (rebuys
 *     are on their card).
 *
 * Joining records one buy-in, owed, nothing paid. The panel stays open after each add so a few players can be
 * added in a row; "Done" or Escape closes it.
 *
 * Photo (S6): right after someone joins, "Take Photo" opens the camera step (CameraStep.js) for that player: live
 * preview, Capture, then Use or Retake, and Skip at any time. The photo is kept under pn.photo.<playerId>
 * (photos.js), never in the night. The player is already at the table by then, so a camera that is blocked, missing
 * or busy, or a full browser storage, only shows a short message and the player keeps their initials.
 *
 * The core is the judge (it refuses a duplicate name, an empty name, a name over 40 letters); this panel only
 * matches names so it can offer the existing player first, and shows the core's message if it refuses.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.AddPlayer = {
    name: 'AddPlayer',
    components: { CameraStep: PN.ui.CameraStep },
    emits: ['close'],
    setup: function (props, ctx) {
      var store = PN.store;
      var name = Vue.ref('');
      var error = Vue.ref('');
      var added = Vue.ref('');
      // The optional photo step (S6). The player is already at the table when it is offered, so the night never
      // waits for it: Skip, Escape or a camera that will not start all leave the player with their initials.
      var step = Vue.ref('form'); // 'form' | 'camera'
      var lastAdded = Vue.ref(null); // { id, name } of the player just added, who the photo is for
      var photoNote = Vue.ref('');
      var photoBad = Vue.ref(false);
      var root = Vue.ref(null);
      var input = Vue.ref(null);

      var d = Vue.computed(function () {
        return store.derive();
      });
      var everyone = Vue.computed(function () {
        var players = store.state.root.players;
        return Object.keys(players)
          .map(function (id) {
            return players[id];
          })
          .sort(function (p, q) {
            return String(p.name).toLowerCase() < String(q.name).toLowerCase() ? -1 : 1;
          });
      });
      var hereIds = Vue.computed(function () {
        var ids = {};
        d.value.rows.forEach(function (r) {
          ids[r.playerId] = true;
        });
        return ids;
      });
      var atTable = Vue.computed(function () {
        return d.value.rows.slice().sort(function (p, q) {
          return p.joinIndex - q.joinIndex;
        });
      });
      // the name as the core will store it (single spaces, one Unicode form, no invisible characters)
      var typed = Vue.computed(function () {
        return PN.night.cleanName(name.value);
      });
      var typedKey = Vue.computed(function () {
        return PN.night.nameKey(name.value);
      });
      // the existing player this typed name means, if any: the core's own rule for "same player"
      var match = Vue.computed(function () {
        if (typed.value === '') return null;
        return (
          everyone.value.find(function (p) {
            return PN.night.nameKey(p.name) === typedKey.value;
          }) || null
        );
      });
      var matchHere = Vue.computed(function () {
        return !!match.value && hereIds.value[match.value.id] === true;
      });
      // known players who are not at the table, narrowed by what is typed
      var known = Vue.computed(function () {
        var q = typedKey.value;
        return everyone.value.filter(function (p) {
          return hereIds.value[p.id] !== true && (q === '' || PN.night.nameKey(p.name).indexOf(q) !== -1);
        });
      });
      var buyInText = Vue.computed(function () {
        return PN.money.formatEuro(d.value.rules.buyInCents);
      });

      var hint = Vue.computed(function () {
        if (typed.value === '') return 'Type a name, or tap a known player.';
        if (matchHere.value) return match.value.name + ' is already at the table. Use Rebuy on their card.';
        if (match.value) return match.value.name + ' is a known player, so they are added as that player, not as a new one.';
        return 'New player: ' + typed.value + '.';
      });
      var submitLabel = Vue.computed(function () {
        if (matchHere.value) return 'Already at the Table';
        if (match.value) return 'Add ' + match.value.name;
        return 'Add New Player';
      });

      function focusInput() {
        Vue.nextTick(function () {
          if (input.value) input.value.focus();
        });
      }

      function seat(playerId, who) {
        var res = store.dispatch('SEAT_PLAYER', { playerId: playerId });
        if (!res.ok) {
          error.value = res.error.message;
          return false;
        }
        added.value = 'Added ' + who + ' with one buy-in of ' + buyInText.value + ', owed. The clock keeps running.';
        lastAdded.value = { id: playerId, name: who };
        photoNote.value = '';
        return true;
      }

      function submit() {
        error.value = '';
        added.value = '';
        photoNote.value = '';
        if (typed.value === '') {
          error.value = 'Type a name first.';
          focusInput();
          return;
        }
        if (matchHere.value) {
          error.value = match.value.name + ' is already at the table. Use Rebuy on their card for another entry.';
          focusInput();
          return;
        }
        var ok;
        if (match.value) {
          ok = seat(match.value.id, match.value.name);
        } else {
          var pid = store.newId('player');
          var made = store.dispatch('ADD_PLAYER', { id: pid, name: typed.value });
          if (!made.ok) {
            error.value = made.error.message;
            focusInput();
            return;
          }
          ok = seat(pid, typed.value);
        }
        if (ok) name.value = '';
        focusInput();
      }

      function pickKnown(p) {
        error.value = '';
        added.value = '';
        photoNote.value = '';
        seat(p.id, p.name);
        focusInput();
      }

      /* ---------------------------------------------- the photo step */

      var hasPhoto = Vue.computed(function () {
        return !!lastAdded.value && PN.photos.get(lastAdded.value.id) !== null;
      });
      function openCamera() {
        error.value = '';
        photoNote.value = '';
        step.value = 'camera';
      }
      function photoBack() {
        step.value = 'form';
        focusInput();
      }
      function photoUse(dataUrl) {
        var res = PN.photos.set(lastAdded.value.id, dataUrl);
        photoNote.value = res.ok ? 'Photo saved for ' + lastAdded.value.name + '. It is kept for every future night.' : res.message;
        photoBad.value = !res.ok;
        photoBack();
      }

      Vue.onMounted(function () {
        if (input.value) input.value.focus();
      });

      return {
        root: root,
        input: input,
        name: name,
        error: error,
        added: added,
        d: d,
        atTable: atTable,
        known: known,
        match: match,
        matchHere: matchHere,
        hint: hint,
        submitLabel: submitLabel,
        buyInText: buyInText,
        submit: submit,
        pickKnown: pickKnown,
        step: step,
        lastAdded: lastAdded,
        photoNote: photoNote,
        photoBad: photoBad,
        hasPhoto: hasPhoto,
        openCamera: openCamera,
        photoBack: photoBack,
        photoUse: photoUse,
      };
    },
    template:
      '<section ref="root" class="panel" role="dialog" aria-label="Add player" @keydown.esc.stop="$emit(\'close\')">' +
      '<header class="panel-head"><h2 class="panel-title">Add Player</h2><span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" @click="$emit(\'close\')">Done</button></header>' +
      '<div class="add-player">' +
      '<CameraStep v-if="step === \'camera\'" :who="lastAdded ? lastAdded.name : \'\'" @use="photoUse" @skip="photoBack" />' +
      '<template v-else>' +
      '<form class="add-form" @submit.prevent="submit" novalidate>' +
      '<label class="label" for="add-name">Name</label>' +
      '<div class="add-row">' +
      '<input id="add-name" ref="input" name="name" class="input" :class="{ bad: !!error }" v-model="name" type="text" maxlength="40" placeholder="e.g. Maeve…" autocomplete="off" spellcheck="false" :aria-invalid="error ? \'true\' : null" aria-describedby="add-hint">' +
      '<button class="btn btn-go" type="submit">{{ submitLabel }}</button>' +
      '</div>' +
      '<p id="add-hint" class="add-hint">{{ hint }}</p>' +
      '<p v-if="error" class="form-error" role="alert">{{ error }}</p>' +
      '<p v-if="added" class="add-done" role="status">{{ added }}</p>' +
      '<div v-if="added && lastAdded" class="add-photo">' +
      '<button class="btn btn-go" type="button" data-act="add-photo" @click="openCamera">{{ hasPhoto ? \'Retake Photo\' : \'Take Photo\' }} for {{ lastAdded.name }}</button>' +
      '<span class="form-note">Optional. Without a photo they show their initials.</span>' +
      '</div>' +
      '<p v-if="photoNote" class="photo-note" :class="{ bad: photoBad }" :role="photoBad ? \'alert\' : \'status\'">{{ photoNote }}</p>' +
      '<p class="form-note">Joining adds one buy-in of {{ buyInText }}, owed at the end. Nobody pays now.</p>' +
      '</form>' +
      '<div class="add-lists">' +
      '<div class="add-known"><p class="label">Known players not at the table</p>' +
      '<ul class="known-list" aria-label="Known players not at the table">' +
      '<li v-for="p in known" :key="p.id"><button class="btn known" type="button" @click="pickKnown(p)">{{ p.name }}</button></li>' +
      '</ul>' +
      '<p v-if="!known.length" class="form-note">None. Everyone who is known is already at the table, or nothing matches what you typed.</p></div>' +
      '<div class="add-here"><p class="label">At the table ({{ atTable.length }})</p>' +
      '<ul class="here-list" aria-label="At the table"><li v-for="r in atTable" :key="r.playerId" class="here" :class="{ gone: r.status === \'out\' }">{{ r.name }}<span v-if="r.status === \'out\'"> (out)</span></li></ul></div>' +
      '</div>' +
      '</template>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
