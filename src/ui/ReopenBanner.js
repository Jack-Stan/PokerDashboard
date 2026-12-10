/*
 * ReopenBanner.js - the strip under the title of the Table and Close screens while the night in progress is one
 * that was reopened (S3): it is out of the season until it is closed again, and the operator must not forget that.
 * Nothing is computed here: reopenCount and status come from the core's derive() of the open night.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  PN.ui.ReopenBanner = {
    name: 'ReopenBanner',
    setup: function () {
      var d = Vue.computed(function () {
        return PN.store.derive();
      });
      var show = Vue.computed(function () {
        return !!d.value && d.value.status === 'open' && d.value.reopenCount > 0;
      });
      var tag = Vue.computed(function () {
        return d.value && d.value.reopenCount > 1 ? 'Reopened x' + d.value.reopenCount : 'Reopened';
      });
      var full = 'This night was reopened. It is not counted in the season until you close it again.';
      return { show: show, tag: tag, full: full };
    },
    template:
      '<p v-if="show" class="reopen-banner" role="status" data-role="reopen-banner">' +
      '<b class="rb-tag">{{ tag }}</b>' +
      '<span class="rb-text" :title="full">Not in the season yet</span>' +
      '</p>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
