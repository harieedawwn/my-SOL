/* My SOL DOM helpers. */
(function (SOL) {
  'use strict';
  var reduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  /* h('<div class="x">…</div>') -> element */
  function h(html) {
    var t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }
  /* delegated events: on(root, 'click', '[data-action]', fn(e, el)) */
  function on(root, type, sel, fn, opts) {
    root.addEventListener(type, function (e) {
      var el = e.target && e.target.closest ? e.target.closest(sel) : null;
      if (el && root.contains(el)) fn(e, el);
    }, opts);
  }
  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); };
  }
  /* Play a CSS class animation once (removes the class when done). */
  function play(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    var done = function () { el.classList.remove(cls); el.removeEventListener('animationend', done); };
    el.addEventListener('animationend', done);
    setTimeout(done, 1600);
  }
  /* Remove an element after its leave animation. */
  function leave(el, cls, ms) {
    if (!el) return;
    if (reduce.matches) { el.remove(); return; }
    el.classList.add(cls || 'is-leaving');
    setTimeout(function () { el.remove(); }, ms || 170);
  }
  function reducedMotion() { return reduce.matches; }

  /* Long press (touch) -> callback(e, el), used for context menus on phones. */
  function longPress(root, sel, fn) {
    var timer = null, start = null, target = null, fired = false;
    root.addEventListener('touchstart', function (e) {
      var el = e.target.closest(sel);
      if (!el || e.touches.length !== 1) return;
      target = el; fired = false;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer = setTimeout(function () {
        fired = true;
        if (navigator.vibrate) { try { navigator.vibrate(8); } catch (err) { /* ignore */ } }
        fn({ clientX: start.x, clientY: start.y, target: e.target, preventDefault: function () {} }, target);
      }, 480);
    }, { passive: true });
    root.addEventListener('touchmove', function (e) {
      if (!timer || !start) return;
      var t = e.touches[0];
      if (Math.abs(t.clientX - start.x) > 8 || Math.abs(t.clientY - start.y) > 8) { clearTimeout(timer); timer = null; }
    }, { passive: true });
    root.addEventListener('touchend', function (e) {
      clearTimeout(timer); timer = null;
      if (fired) { e.preventDefault(); fired = false; }
    });
    root.addEventListener('touchcancel', function () { clearTimeout(timer); timer = null; });
  }

  /* Drag splitter: onMove(dx, dy, startValue) */
  function drag(handle, getStart, onMove, onEnd) {
    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      var sx = e.clientX, sy = e.clientY, base = getStart();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('is-dragging');
      document.body.style.cursor = getComputedStyle(handle).cursor;
      function move(ev) { onMove(ev.clientX - sx, ev.clientY - sy, base); }
      function up() {
        handle.classList.remove('is-dragging');
        document.body.style.cursor = '';
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        if (onEnd) onEnd();
      }
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }
  function isMac() { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }
  /* Download a text file. Returns false when the browser (or a sandboxed frame) blocks it. */
  function download(name, text) {
    try {
      var blob = new Blob([text], { type: 'application/sql;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return true;
    } catch (e) { return false; }
  }

  SOL.dom = { $: $, $$: $$, esc: esc, h: h, on: on, debounce: debounce, play: play, leave: leave, reducedMotion: reducedMotion,
    longPress: longPress, drag: drag, isMac: isMac, copyText: copyText, download: download };
})(window.SOL = window.SOL || {});
