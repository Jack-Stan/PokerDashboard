/*
 * CameraStep.js - take one photo with the webcam (S6): live preview, a big Capture button, then Retake or Use, and
 * Skip at any time. Used by Add Player (a photo for a player about to join) and by the photo panel (retake).
 *
 *   props   who     the player's name, for the labels
 *   emits   use     the photo as a JPEG data URL (about 256 px square); the caller decides where it is kept
 *           skip    no photo: the player keeps their initials
 *
 * The camera is optional and the night never waits for it. If the browser refuses (permission denied), there is no
 * webcam, or the camera is busy, a short message says so and Skip is right there. The camera is switched off as soon
 * as the picture is taken and whenever this step closes, so the camera light never stays on.
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});
  var Vue = global.Vue;
  PN.ui = PN.ui || {};

  var READY_TIMEOUT_MS = 8000;

  /** Resolves when the video shows its first picture, rejects after a few seconds of nothing. */
  function whenPicture(v) {
    return new Promise(function (resolve, reject) {
      var done = false;
      function check() {
        if (done || !(v.videoWidth > 0)) return;
        done = true;
        resolve();
      }
      v.addEventListener('loadeddata', check);
      v.addEventListener('playing', check);
      global.setTimeout(function () {
        if (!done) {
          done = true;
          reject(new Error('no picture'));
        }
      }, READY_TIMEOUT_MS);
      check();
    });
  }

  PN.ui.CameraStep = {
    name: 'CameraStep',
    props: { who: { type: String, default: '' } },
    emits: ['use', 'skip'],
    setup: function (props, ctx) {
      var video = Vue.ref(null);
      var state = Vue.ref('starting'); // 'starting' | 'live' | 'review' | 'error'
      var message = Vue.ref('');
      var shot = Vue.ref('');
      var stream = null;
      var run = 0; // a start that finishes after the step closed or restarted must not keep the camera on

      function stop() {
        if (stream) PN.camera.close(stream);
        stream = null;
        if (video.value) video.value.srcObject = null;
      }

      function fail(err) {
        stop();
        shot.value = '';
        message.value = PN.camera.explain(err);
        state.value = 'error';
      }

      function start() {
        run += 1;
        var mine = run;
        stop();
        shot.value = '';
        message.value = '';
        state.value = 'starting';
        PN.camera.open().then(
          function (s) {
            if (mine !== run || !video.value) {
              PN.camera.close(s);
              return;
            }
            stream = s;
            var v = video.value;
            v.srcObject = s;
            var p = v.play();
            if (p && p.catch) p.catch(function () {});
            whenPicture(v).then(
              function () {
                if (mine === run) state.value = 'live';
              },
              function (e) {
                if (mine === run) fail(e);
              }
            );
          },
          function (e) {
            if (mine === run) fail(e);
          }
        );
      }

      function capture() {
        try {
          shot.value = PN.camera.snapshot(video.value);
        } catch (e) {
          fail(e);
          return;
        }
        stop(); // the picture is taken: the camera goes off until Retake
        state.value = 'review';
      }
      function use() {
        stop();
        ctx.emit('use', shot.value);
      }
      function skip() {
        run += 1;
        stop();
        ctx.emit('skip');
      }

      Vue.onMounted(start);
      Vue.onBeforeUnmount(function () {
        run += 1;
        stop();
      });

      return { video: video, state: state, message: message, shot: shot, start: start, capture: capture, use: use, skip: skip };
    },
    template:
      '<div class="camera-step" role="group" :aria-label="\'Photo for \' + who">' +
      '<div class="camera-frame" :class="\'cs-\' + state">' +
      '<video ref="video" class="camera-video" :class="{ off: state !== \'live\' }" autoplay muted playsinline aria-label="Camera preview"></video>' +
      '<img v-if="state === \'review\'" class="camera-shot" :src="shot" alt="The photo just taken">' +
      '<p v-if="state === \'starting\'" class="camera-msg" role="status">Starting the camera… If the browser asks, allow it. You can skip the photo.</p>' +
      '<p v-if="state === \'error\'" class="camera-msg camera-error" role="alert">{{ message }}</p>' +
      '</div>' +
      '<div class="camera-actions">' +
      '<button v-if="state === \'live\'" class="btn btn-go btn-capture" type="button" data-act="capture" @click="capture">Capture</button>' +
      '<button v-if="state === \'review\'" class="btn btn-go btn-capture" type="button" data-act="use" @click="use">Use This Photo</button>' +
      '<button v-if="state === \'review\'" class="btn btn-capture" type="button" data-act="retake" @click="start">Retake</button>' +
      '<button v-if="state === \'error\'" class="btn btn-capture" type="button" data-act="try-again" @click="start">Try Again</button>' +
      '<button class="btn btn-capture" type="button" data-act="skip" @click="skip">Skip</button>' +
      '</div>' +
      '</div>',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
