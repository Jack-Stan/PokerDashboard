/*
 * PhotoPanel.js - the panel that opens when a player's picture is tapped on the board (S6): take a new photo,
 * retake it, or remove it. Nothing here touches the night: a photo lives under pn.photo.<playerId> (photos.js).
 *
 *   props   playerId
 *   emits   close
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.PhotoPanel = {
    name: 'PhotoPanel',
    components: { Avatar: PN.ui.Avatar, CameraStep: PN.ui.CameraStep },
    props: { playerId: { type: String, required: true } },
    emits: ['close'],
    setup: function (props) {
      var step = Vue.ref('menu'); // 'menu' | 'camera'
      var note = Vue.ref('');
      var noteBad = Vue.ref(false);

      var player = Vue.computed(function () {
        return PN.store.state.root.players[props.playerId] || null;
      });
      var name = Vue.computed(function () {
        return player.value ? player.value.name : '';
      });
      var row = Vue.computed(function () {
        var d = PN.store.derive();
        return d
          ? d.rows.find(function (r) {
              return r.playerId === props.playerId;
            }) || null
          : null;
      });
      var initials = Vue.computed(function () {
        return row.value ? row.value.initials : PN.format.initials(name.value);
      });
      var colour = Vue.computed(function () {
        return PN.ui.avatarClass(row.value ? row.value.joinIndex : 0);
      });
      var has = Vue.computed(function () {
        return PN.photos.get(props.playerId) !== null;
      });

      function takePhoto() {
        note.value = '';
        step.value = 'camera';
      }
      function useShot(dataUrl) {
        var res = PN.photos.set(props.playerId, dataUrl);
        noteBad.value = !res.ok;
        note.value = res.ok ? 'Photo saved for ' + name.value + '. It is kept for every future night.' : res.message;
        step.value = 'menu';
      }
      function skipShot() {
        step.value = 'menu';
      }
      function removePhoto() {
        PN.photos.remove(props.playerId);
        noteBad.value = false;
        note.value = 'Photo removed. ' + name.value + ' shows their initials again.';
      }

      return { step: step, note: note, noteBad: noteBad, name: name, initials: initials, colour: colour, has: has, takePhoto: takePhoto, useShot: useShot, skipShot: skipShot, removePhoto: removePhoto };
    },
    template:
      '<section class="panel photo-panel" role="dialog" :aria-label="\'Photo for \' + name" @keydown.esc.stop="$emit(\'close\')">' +
      '<header class="panel-head"><h2 class="panel-title">Photo for {{ name }}</h2><span class="spacer"></span>' +
      '<button class="btn btn-small" type="button" data-act="photo-done" @click="$emit(\'close\')">Done</button></header>' +
      '<CameraStep v-if="step === \'camera\'" :who="name" @use="useShot" @skip="skipShot" />' +
      '<div v-else class="photo-menu">' +
      '<Avatar class="photo-big" :class="colour" :player-id="playerId" :initials="initials" />' +
      '<div class="photo-actions">' +
      '<button class="btn btn-go" type="button" data-act="take-photo" @click="takePhoto">{{ has ? \'Retake Photo\' : \'Take Photo\' }}</button>' +
      '<button v-if="has" class="btn" type="button" data-act="remove-photo" @click="removePhoto">Remove Photo</button>' +
      '<p v-if="note" class="photo-note" :class="{ bad: noteBad }" :role="noteBad ? \'alert\' : \'status\'">{{ note }}</p>' +
      '<p class="form-note">The photo is optional and is kept on this computer for every future night. Without one, {{ name }} shows their initials.</p>' +
      '</div>' +
      '</div>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
