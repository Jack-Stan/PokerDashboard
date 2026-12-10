/*
 * Avatar.js - the round picture of a player: their photo (S6) when they have one, the initials when not.
 *
 *   props   playerId   the player, so the photo can be looked up (PN.photos.get)
 *           initials   what to show without a photo
 * The colour and the size come from the classes the caller puts on it (av-N, avatar-sm), as before. The picture is
 * decoration: the name is always next to it, so it is hidden from screen readers.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.Avatar = {
    name: 'Avatar',
    props: {
      playerId: { type: String, default: '' },
      initials: { type: String, default: '' },
    },
    setup: function (props) {
      var broken = Vue.ref('');
      var photo = Vue.computed(function () {
        var p = PN.photos.get(props.playerId);
        return p && p !== broken.value ? p : null; // a photo the browser cannot draw falls back to the initials
      });
      function onBroken() {
        broken.value = PN.photos.get(props.playerId) || '';
      }
      return { photo: photo, onBroken: onBroken };
    },
    template:
      '<span class="avatar" aria-hidden="true">' +
      '<img v-if="photo" class="avatar-photo" :src="photo" alt="" draggable="false" @error="onBroken">' +
      '<span class="avatar-initials">{{ initials }}</span>' +
      '</span>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
