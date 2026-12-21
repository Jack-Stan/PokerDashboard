/*
 * CashOut.js - "End of night" preview. Shows what a cash-out close would pay out RIGHT NOW,
 * read live from derive(): chip counts, share of counted chips, payout per player, paid-in, net,
 * then the fewest payments that square everyone, and a copy-to-clipboard WhatsApp text block.
 *
 * Nothing is committed here. This is a preview on the open night; the night is still running
 * and no money moves. Closing the panel brings the operator back to the table.
 *
 * Numbers come from PN.payouts.proposeCashOut(derive()), PN.settle.nets and PN.settle.lines.
 * On a night with no counted chips proposeCashOut answers NO_CHIPS and the panel says so.
 * The chip gap (counted minus expected) is shown when there is one, matching the Close screen's
 * language: payouts are pro rata on the counted chips.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  function pct(share) {
    if (typeof share !== 'number' || !isFinite(share)) return '0.0%';
    var n = share * 100;
    // "100.0%" and "0.0%" round the same way as everywhere else
    return (Math.round(n * 10) / 10).toFixed(1) + '%';
  }

  PN.ui.CashOut = {
    name: 'CashOut',
    components: { Avatar: PN.ui.Avatar },
    emits: ['close'],
    setup: function (props, ctx) {
      var store = PN.store;
      var money = PN.money;
      var f = PN.format;
      var root = Vue.ref(null);
      var copied = Vue.ref(false);
      var copyError = Vue.ref('');

      var d = Vue.computed(function () {
        return store.derive();
      });
      var proposal = Vue.computed(function () {
        return PN.payouts.proposeCashOut(d.value);
      });
      var netMap = Vue.computed(function () {
        return PN.settle.nets(d.value, proposal.value.payouts || {});
      });
      var transfers = Vue.computed(function () {
        return proposal.value.ok ? PN.settle.lines(netMap.value) : [];
      });

      // Rows sorted by chips (biggest stack first), join order breaks ties, so the leader is on top.
      var rows = Vue.computed(function () {
        if (!d.value || !d.value.rows) return [];
        var counted = d.value.countedChips || 0;
        var payouts = proposal.value.payouts || {};
        var nets = netMap.value || {};
        return d.value.rows
          .slice()
          .sort(function (a, b) {
            return b.chips - a.chips || a.joinIndex - b.joinIndex;
          })
          .map(function (r) {
            var payout = typeof payouts[r.playerId] === 'number' ? payouts[r.playerId] : 0;
            var share = counted > 0 ? r.chips / counted : 0;
            var net = typeof nets[r.playerId] === 'number' ? nets[r.playerId] : -r.paidInCents;
            return {
              playerId: r.playerId,
              name: r.name,
              initials: r.initials,
              joinIndex: r.joinIndex,
              chips: r.chips,
              share: share,
              payout: payout,
              paidIn: r.paidInCents,
              net: net,
              status: r.status,
            };
          });
      });

      var playerMap = Vue.computed(function () {
        var out = {};
        rows.value.forEach(function (r) {
          out[r.playerId] = r;
        });
        return out;
      });

      var gapText = Vue.computed(function () {
        if (!d.value) return '';
        var g = d.value.gapChips;
        if (g === 0) return '';
        return 'chip gap ' + f.signedChips(g) + ' (' + f.signedEuro(d.value.gapCents) + '), paid pro rata on the counted chips';
      });

      var countedText = Vue.computed(function () {
        return d.value ? money.formatChips(d.value.countedChips) : '0';
      });
      var potText = Vue.computed(function () {
        return d.value ? money.formatEuro(d.value.potCents) : money.formatEuro(0);
      });
      var entriesText = Vue.computed(function () {
        var n = d.value ? d.value.entryCount : 0;
        return n + (n === 1 ? ' entry' : ' entries');
      });

      function whatsAppText() {
        if (!d.value) return '';
        var now = new Date();
        var dayFmt;
        try {
          dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
        } catch (e) {
          dayFmt = null;
        }
        var day = dayFmt ? dayFmt.format(now) : now.toDateString();
        var lines = [];
        lines.push('Poker Night - ' + day);
        lines.push('Pot ' + money.formatEuro(d.value.potCents) + ' - ' + money.formatChips(d.value.countedChips) + ' chips');
        if (gapText.value) lines.push('(' + gapText.value + ')');
        lines.push('');
        lines.push('Results');
        rows.value.forEach(function (r) {
          var line =
            '- ' +
            r.name +
            ': ' +
            money.formatChips(r.chips) +
            ' chips (' +
            pct(r.share) +
            '), payout ' +
            money.formatEuro(r.payout) +
            ', net ' +
            f.signedEuro(r.net);
          lines.push(line);
        });
        lines.push('');
        if (transfers.value.length) {
          lines.push('Transfers');
          transfers.value.forEach(function (t) {
            var from = playerMap.value[t.from] ? playerMap.value[t.from].name : t.from;
            var to = playerMap.value[t.to] ? playerMap.value[t.to].name : t.to;
            lines.push('- ' + from + ' -> ' + to + ': ' + money.formatEuro(t.cents));
          });
        } else {
          lines.push('Nobody owes anybody anything.');
        }
        return lines.join('\n');
      }

      function copy() {
        copied.value = false;
        copyError.value = '';
        var text = whatsAppText();
        if (!text) {
          copyError.value = 'Nothing to copy yet.';
          return;
        }
        var nav = global.navigator;
        if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
          nav.clipboard.writeText(text).then(
            function () {
              copied.value = true;
              global.setTimeout(function () {
                copied.value = false;
              }, 2500);
            },
            function (err) {
              copyError.value = 'The clipboard refused. ' + (err && err.message ? err.message : '') + ' Select and copy by hand.';
            }
          );
        } else {
          copyError.value = 'No clipboard here. Open this page in Chrome or Edge, or copy by hand.';
        }
      }

      Vue.onMounted(function () {
        var el = root.value && root.value.querySelector('button');
        if (el) el.focus();
      });

      return {
        root: root,
        d: d,
        rows: rows,
        transfers: transfers,
        playerMap: playerMap,
        proposal: proposal,
        gapText: gapText,
        countedText: countedText,
        potText: potText,
        entriesText: entriesText,
        copied: copied,
        copyError: copyError,
        copy: copy,
        pct: pct,
        avatarClass: PN.ui.avatarClass,
        formatEuro: money.formatEuro,
        formatChips: money.formatChips,
        signedEuro: f.signedEuro,
      };
    },
    template:
      '<section ref="root" class="panel cashout-panel" tabindex="-1" role="dialog" aria-label="Cash-out preview" @keydown.esc.stop="$emit(\'close\')">' +
      '<header class="panel-head">' +
      '<h2 class="panel-title">Cash Out</h2>' +
      '<span class="spacer"></span>' +
      '<button class="btn btn-small btn-copy" type="button" :disabled="!rows.length || !proposal.ok" @click="copy">Copy for WhatsApp</button>' +
      '<button class="btn btn-small" type="button" @click="$emit(\'close\')">Close</button>' +
      '</header>' +
      '<div class="cashout-sum">' +
      '<p class="ledger-pot">Pot {{ potText }}</p>' +
      '<p class="label">{{ countedText }} chips counted &middot; {{ entriesText }}<span v-if="gapText">, {{ gapText }}</span></p>' +
      '</div>' +
      '<p v-if="copied" class="cashout-note cashout-copied" role="status">Copied for WhatsApp.</p>' +
      '<p v-if="copyError" class="form-error cashout-note" role="alert">{{ copyError }}</p>' +
      '<div v-if="!rows.length" class="form-note">No players yet.</div>' +
      '<div v-else-if="!proposal.ok" class="form-note">{{ proposal.error ? proposal.error.message : \'Nobody holds any chips, so a cash-out cannot be worked out.\' }}</div>' +
      '<div v-else class="cashout-body">' +
      '<div class="cashout-table-wrap">' +
      '<table class="cashout-table">' +
      '<caption class="sr-only">Chip counts, shares, payouts and nets by player</caption>' +
      '<thead><tr>' +
      '<th scope="col" class="c-name">Player</th>' +
      '<th scope="col" class="c-num">Chips</th>' +
      '<th scope="col" class="c-num">Share</th>' +
      '<th scope="col" class="c-num">Paid in</th>' +
      '<th scope="col" class="c-num">Payout</th>' +
      '<th scope="col" class="c-num">Net</th>' +
      '</tr></thead>' +
      '<tbody>' +
      '<tr v-for="r in rows" :key="r.playerId" :data-player="r.playerId" :class="r.status === \'out\' ? \'is-out\' : \'\'">' +
      '<th scope="row" class="c-name">' +
      '<Avatar class="avatar-sm" :class="avatarClass(r.joinIndex)" :player-id="r.playerId" :initials="r.initials" />' +
      '<span class="co-name" :title="r.name">{{ r.name }}</span>' +
      '<span v-if="r.status === \'out\'" class="co-tag">bust</span>' +
      '</th>' +
      '<td class="c-num">{{ formatChips(r.chips) }}</td>' +
      '<td class="c-num co-share">{{ pct(r.share) }}</td>' +
      '<td class="c-num">{{ formatEuro(r.paidIn) }}</td>' +
      '<td class="c-num">{{ formatEuro(r.payout) }}</td>' +
      '<td class="c-num c-net" :class="r.net > 0 ? \'up\' : r.net < 0 ? \'down\' : \'\'">{{ signedEuro(r.net) }}</td>' +
      '</tr>' +
      '</tbody>' +
      '</table>' +
      '</div>' +
      '<section class="cashout-pays" aria-labelledby="co-pays-title">' +
      '<h3 id="co-pays-title" class="h3">Who Pays Whom</h3>' +
      '<ol v-if="transfers.length" class="co-pays">' +
      '<li v-for="(t, i) in transfers" :key="i" class="co-pay-line">' +
      '<Avatar class="avatar-sm" :class="avatarClass(playerMap[t.from].joinIndex)" :player-id="t.from" :initials="playerMap[t.from].initials" />' +
      '<span class="co-pay-text">' +
      '<span class="co-pay-who" :title="playerMap[t.from].name">{{ playerMap[t.from].name }}</span> ' +
      '<span class="co-pay-arrow" aria-label="pays">&rarr;</span> ' +
      '<span class="co-pay-who" :title="playerMap[t.to].name">{{ playerMap[t.to].name }}</span>' +
      '</span>' +
      '<b class="co-pay-amt">{{ formatEuro(t.cents) }}</b>' +
      '</li>' +
      '</ol>' +
      '<p v-else class="form-note">Nobody owes anybody anything.</p>' +
      '</section>' +
      '</div>' +
      '<p class="rule-note cashout-foot">Live preview &mdash; the night is still open and nothing is closed. Each payout is chips &times; pot &divide; counted chips, rounded down; the chip leader gets any leftover cents.</p>' +
      '</section>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
