/*
 * camera.js - the webcam, for the optional player photo (S6) (shell code, browser only).
 *
 *   supported()          does this browser offer a camera at all
 *   open()               asks for the camera: Promise of a MediaStream, or a rejection (explain() words it)
 *   close(stream)        stops every track, so the camera light goes off
 *   snapshot(video)      the middle square of the current frame, mirrored like the preview, as a 256 px JPEG data URL
 *   explain(error)       a short message for the screen: what went wrong and that initials are used instead
 *
 * Nothing here is needed to play a night: every failure ends in "skip the photo".
 */
(function (global) {
  'use strict';
  var PN = (global.PN = global.PN || {});

  var SIZE = 256;
  var QUALITY = 0.7;

  function supported() {
    var n = global.navigator;
    return !!(n && n.mediaDevices && typeof n.mediaDevices.getUserMedia === 'function');
  }

  function open() {
    if (!supported()) return Promise.reject(new Error('unsupported'));
    return global.navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  }

  function close(stream) {
    if (!stream || !stream.getTracks) return;
    stream.getTracks().forEach(function (t) {
      try {
        t.stop();
      } catch (e) {
        /* already stopped */
      }
    });
  }

  function snapshot(video) {
    var w = video.videoWidth;
    var h = video.videoHeight;
    if (!w || !h) throw new Error('no picture yet');
    var side = Math.min(w, h);
    var canvas = global.document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    var c = canvas.getContext('2d');
    c.translate(SIZE, 0);
    c.scale(-1, 1); // the preview is a mirror, so the saved photo is too
    c.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIZE, SIZE);
    return canvas.toDataURL('image/jpeg', QUALITY);
  }

  function explain(err) {
    var name = err && err.name ? err.name : '';
    var tail = ' You can skip the photo: the player shows their initials.';
    if (name === 'NotAllowedError' || name === 'SecurityError') return 'The camera is blocked. Allow it in the address bar of the browser, then try again.' + tail;
    if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'No camera was found on this computer.' + tail;
    if (name === 'NotReadableError' || name === 'AbortError') return 'The camera is busy in another program.' + tail;
    if (err && err.message === 'unsupported') return 'This browser does not offer a camera here.' + tail;
    return 'The camera could not start.' + tail;
  }

  PN.camera = { SIZE: SIZE, QUALITY: QUALITY, supported: supported, open: open, close: close, snapshot: snapshot, explain: explain };
})(typeof globalThis !== 'undefined' ? globalThis : this);
