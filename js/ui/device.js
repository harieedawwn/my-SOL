/* My SOL device layer (loaded first, in <head>):
 * - keeps --vh100 equal to the visible height (iPhone Safari's 100vh is too tall) slop-ok: comment
 * - sets html classes: is-compact (phones, small windows), is-narrow, is-touch, is-phone, is-phone-landscape
 * - full screen: real Fullscreen API (+ portrait lock on phones) where the browser has it,
 *   "focus mode" where it does not (iPhone Safari). */
(function () {
  'use strict';
  var SOL = window.SOL = window.SOL || {};
  var root = document.documentElement;
  var listeners = [];

  function update() {
    var h = window.innerHeight, w = window.innerWidth;
    root.style.setProperty('--vh100', h + 'px');
    var compact = h < 540 || w < 760;
    var changed = root.classList.contains('is-compact') !== compact;
    root.classList.toggle('is-compact', compact);
    root.classList.toggle('is-narrow', w < 640);
    var touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    var phone = touch && Math.min(w, h) < 520;
    root.classList.toggle('is-touch', touch);
    root.classList.toggle('is-phone', phone);
    root.classList.toggle('is-phone-landscape', phone && w > h);
    listeners.forEach(function (fn) { try { fn(changed); } catch (e) { /* keep going */ } });
  }
  var t = 0;
  function schedule() { cancelAnimationFrame(t); t = requestAnimationFrame(update); }
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', function () { setTimeout(update, 250); });
  update();

  function canFullscreen() {
    var d = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) && (d.requestFullscreen || d.webkitRequestFullscreen));
  }
  function isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function enter() {
    var d = document.documentElement, p;
    try { p = d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : d.webkitRequestFullscreen(); }
    catch (e) { return Promise.reject(e); }
    return Promise.resolve(p).then(function () {
      /* phones stay upright: the keyboard needs the height */
      if (root.classList.contains('is-phone') && screen.orientation && screen.orientation.lock) return screen.orientation.lock('portrait').catch(function () { /* some browsers refuse, that is fine */ });
    });
  }
  function exit() {
    try { return Promise.resolve(document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen()); }
    catch (e) { return Promise.resolve(); }
  }
  function setFocusMode(on) { root.classList.toggle('is-focus', on); listeners.forEach(function (fn) { fn(true); }); }

  /* Returns a promise of 'fullscreen' | 'windowed' | 'focus-on' | 'focus-off' */
  function toggle() {
    if (root.classList.contains('is-focus')) { setFocusMode(false); return Promise.resolve('focus-off'); }
    if (canFullscreen()) {
      if (isFullscreen()) return exit().then(function () { return 'windowed'; });
      return enter().then(function () { return 'fullscreen'; }, function () { setFocusMode(true); return 'focus-on'; });
    }
    setFocusMode(true);
    return Promise.resolve('focus-on');
  }

  SOL.device = {
    update: update,
    onChange: function (fn) { listeners.push(fn); },
    canFullscreen: canFullscreen,
    isFullscreen: isFullscreen,
    toggleFullscreen: toggle,
    isCompact: function () { return root.classList.contains('is-compact'); },
    isNarrow: function () { return root.classList.contains('is-narrow'); },
    isTouch: function () { return root.classList.contains('is-touch'); }
  };
})();
