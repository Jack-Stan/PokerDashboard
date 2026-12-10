/*
 * PlayerCard.js - one player on the board (R2, R3, R5, R10).
 *
 *   props   row        one row of derive().rows: name, initials, joinIndex, entries, rebuys, paidInCents, status, chips, place
 *           bustId     the id of this player's latest valid bust line (from derive().ledger), or '' when they are in
 *   emits   rebuy, bust, undo-bust, chips   each with the player's id; the Table screen dispatches the core action
 *
 * The card computes nothing: it shows what derive gave it. The avatar shows the player's photo (S6) when they have
 * one and the initials when not (Avatar.js); tapping it asks the Table screen to open the photo panel.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var PALETTE = 8; // avatar colours in tv.css (av-0 .. av-7)

  /** The avatar colour class for the player who joined in this position: presentation only. */
  PN.ui.avatarClass = function (joinIndex) {
    return 'av-' + (joinIndex % PALETTE);
  };

  PN.ui.PlayerCard = {
    name: 'PlayerCard',
    components: { Avatar: PN.ui.Avatar },
    props: {
      row: { type: Object, required: true },
      bustId: { type: String, default: '' },
    },
    emits: ['rebuy', 'bust', 'undo-bust', 'chips', 'photo'], // undo-bust sends the bust line id, then the player id
    setup: function (props) {
      var out = Vue.computed(function () {
        return props.row.status === 'out';
      });
      return {
        out: out,
        colour: Vue.computed(function () {
          return PN.ui.avatarClass(props.row.joinIndex);
        }),
        place: Vue.computed(function () {
          return PN.format.ordinal(props.row.place);
        }),
        chipsText: Vue.computed(function () {
          return PN.money.formatChips(props.row.chips);
        }),
        entriesText: Vue.computed(function () {
          var n = props.row.entries;
          return n + (n === 1 ? ' entry' : ' entries');
        }),
        owedText: Vue.computed(function () {
          return PN.money.formatEuro(props.row.paidInCents) + ' owed';
        }),
      };
    },
    template:
      '<li class="pcard" :class="[out ? \'is-out\' : \'is-in\', colour]" :data-player="row.playerId">' +
      // tap the picture to take, retake or remove the photo (S6); the initials show when there is none
      '<button class="avatar-btn" type="button" data-act="photo" :title="\'Photo for \' + row.name" :aria-label="\'Photo for \' + row.name + \': take, retake or remove\'" @click="$emit(\'photo\', row.playerId)">' +
      '<Avatar :player-id="row.playerId" :initials="row.initials" />' +
      '</button>' +
      '<div class="pc-top">' +
      '<p class="pc-name" :title="row.name">{{ row.name }}</p>' +
      '<span class="tag" :class="out ? \'tag-out\' : \'tag-in\'">{{ out ? \'OUT\' : \'IN\' }} &middot; {{ place }}</span>' +
      '<button v-if="!out" class="pc-chips" type="button" :aria-label="\'Edit chips for \' + row.name + \', now \' + chipsText" @click="$emit(\'chips\', row.playerId)">' +
      '<span class="pc-chips-num">{{ chipsText }}</span>' +
      '<svg class="pc-edit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>' +
      '</button>' +
      '<p v-else class="pc-chips pc-chips-out"><span class="pc-chips-num">{{ chipsText }}</span></p>' +
      '</div>' +
      '<div class="pc-bottom">' +
      '<p class="pc-entries"><span class="pc-entries-n">{{ entriesText }}</span><span class="pc-euro"> &middot; {{ owedText }}</span></p>' +
      '<button class="pbtn" type="button" :aria-label="\'Rebuy for \' + row.name" @click="$emit(\'rebuy\', row.playerId)">Rebuy</button>' +
      '<button v-if="!out" class="pbtn pbtn-bust" type="button" data-act="bust" :aria-label="\'Bust \' + row.name + \' (out of the game)\'" @click="$emit(\'bust\', row.playerId)">Bust</button>' +
      '<button v-else class="pbtn" type="button" data-act="undo-bust" :disabled="!bustId" :aria-label="\'Undo bust for \' + row.name" @click="$emit(\'undo-bust\', bustId, row.playerId)">Undo<span class="pbtn-more"> Bust</span></button>' +
      '</div>' +
      '</li>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
