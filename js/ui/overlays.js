/* My SOL overlays: menus (with submenus), popovers, dialogs, toasts and tooltips. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc;

  /* ---------------- menus ----------------
   * SOL.menu.open(items, at, opts)
   * items: [{ label, icon, kbd, run(), disabled, danger, sub: [items] } | '-' | { header }]
   * at: element (menu opens under it) or { x, y } (opens at the point) */
  var stack = [];
  function closeAll(except) {
    while (stack.length && stack[stack.length - 1] !== except) {
      var m = stack.pop();
      if (m.opts.onClose) m.opts.onClose();
      D.leave(m.el, 'is-leaving', 110);
    }
  }
  function place(el, at, sideOf) {
    var W = window.innerWidth, H = window.innerHeight, r = el.getBoundingClientRect(), x, y;
    if (sideOf) {
      var s = sideOf.getBoundingClientRect();
      x = s.right + 2; y = s.top - 5;
      if (x + r.width > W - 6) x = Math.max(6, s.left - r.width - 2);
      el.style.transformOrigin = 'left top';
    } else if (at && at.nodeType === 1) {
      var b = at.getBoundingClientRect();
      x = b.left; y = b.bottom + 4;
      if (y + r.height > H - 6) y = Math.max(6, b.top - r.height - 4);
      el.style.transformOrigin = (y < b.top ? 'left bottom' : 'left top');
    } else {
      x = at.x; y = at.y;
      el.style.transformOrigin = 'left top';
      if (y + r.height > H - 6) { y = Math.max(6, y - r.height); el.style.transformOrigin = 'left bottom'; }
    }
    if (x + r.width > W - 6) x = Math.max(6, W - r.width - 6);
    if (y + r.height > H - 6) y = Math.max(6, H - r.height - 6);
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }
  function openMenu(items, at, opts, parent) {
    opts = opts || {};
    if (!parent) closeAll();
    var el = D.h('<div class="menu" role="menu"></div>');
    var entries = [];
    items.forEach(function (it) {
      if (!it) return;
      if (it === '-') { el.appendChild(D.h('<div class="menu__sep" role="separator"></div>')); return; }
      if (it.header) { el.appendChild(D.h('<div class="menu__label">' + esc(it.header) + '</div>')); return; }
      var b = D.h('<button type="button" class="menu__item' + (it.danger ? ' is-danger' : '') + '" role="menuitem"' + (it.disabled ? ' disabled' : '') + '>' +
        (it.icon ? SOL.icon(it.icon, 16) : '<span style="width:16px"></span>') + '<span class="grow">' + esc(it.label) + '</span>' +
        (it.kbd ? '<kbd>' + esc(it.kbd) + '</kbd>' : '') + (it.sub ? '<span class="chev">' + SOL.icon('chevron-right', 14) + '</span>' : '') + '</button>');
      b._item = it;
      entries.push(b);
      el.appendChild(b);
    });
    document.body.appendChild(el);
    var rec = { el: el, opts: opts, parent: parent || null, entries: entries, active: -1 };
    stack.push(rec);
    place(el, at, parent ? opts.sideOf : null);

    function activate(i) {
      entries.forEach(function (b, j) { b.classList.toggle('is-active', j === i); });
      rec.active = i;
      if (entries[i]) entries[i].focus({ preventScroll: false });
    }
    function openSub(b) {
      closeAll(rec);
      var sub = openMenu(b._item.sub, null, { sideOf: b }, rec);
      sub.activate(0);
    }
    el.addEventListener('click', function (e) {
      var b = e.target.closest('.menu__item');
      if (!b || b.disabled) return;
      var it = b._item;
      if (it.sub) { openSub(b); return; }
      closeAll();
      if (it.run) setTimeout(function () { it.run(); }, 0);
    });
    el.addEventListener('pointerover', function (e) {
      if (e.pointerType !== 'mouse') return;
      var b = e.target.closest('.menu__item');
      if (!b) return;
      var i = entries.indexOf(b);
      entries.forEach(function (x) { x.classList.remove('is-active'); });
      rec.active = i;
      if (b._item.sub && !b.disabled) { clearTimeout(rec.t); rec.t = setTimeout(function () { openSub(b); }, 140); }
      else { clearTimeout(rec.t); if (stack[stack.length - 1] !== rec) closeAll(rec); }
    });
    el.addEventListener('keydown', function (e) {
      var n = entries.length;
      if (e.key === 'ArrowDown') { e.preventDefault(); var i = rec.active; do { i = (i + 1) % n; } while (entries[i].disabled && i !== rec.active); activate(i); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); var k = rec.active < 0 ? n : rec.active; do { k = (k - 1 + n) % n; } while (entries[k].disabled && k !== rec.active); activate(k); }
      else if (e.key === 'ArrowRight' && entries[rec.active] && entries[rec.active]._item.sub) { e.preventDefault(); openSub(entries[rec.active]); }
      else if (e.key === 'ArrowLeft' && rec.parent) { e.preventDefault(); closeAll(rec.parent); rec.parent.entries[rec.parent.active] && rec.parent.entries[rec.parent.active].focus(); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (opts.onArrow) { e.preventDefault(); opts.onArrow(e.key === 'ArrowLeft' ? -1 : 1); } }
      else if (e.key === 'Escape') { e.preventDefault(); closeAll(); if (opts.returnFocus) opts.returnFocus.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); closeAll(); }
    });
    rec.activate = activate;
    if (opts.keyboard) activate(entries.findIndex(function (b) { return !b.disabled; }));
    else setTimeout(function () { try { el.focus({ preventScroll: true }); } catch (err) { /* ignore */ } }, 0);
    el.tabIndex = -1;
    return rec;
  }
  document.addEventListener('pointerdown', function (e) {
    if (!stack.length) return;
    if (e.target.closest && (e.target.closest('.menu') || e.target.closest('[data-menu]'))) return;
    closeAll();
  }, true);
  window.addEventListener('resize', function () { closeAll(); });
  window.addEventListener('blur', function () { closeAll(); });
  SOL.menu = { open: openMenu, close: closeAll, isOpen: function () { return stack.length > 0; } };

  /* ---------------- popover ---------------- */
  var pop = null;
  function openPop(content, anchor, onClose) {
    closePop();
    var el = D.h('<div class="pop" role="dialog"></div>');
    if (typeof content === 'string') el.innerHTML = content; else el.appendChild(content);
    document.body.appendChild(el);
    var b = anchor.getBoundingClientRect(), r = el.getBoundingClientRect();
    var x = Math.min(Math.max(6, b.left), window.innerWidth - r.width - 6);
    var y = b.bottom + 4;
    if (y + r.height > window.innerHeight - 6) y = Math.max(6, b.top - r.height - 4);
    el.style.left = x + 'px'; el.style.top = y + 'px';
    pop = { el: el, onClose: onClose };
    return el;
  }
  function closePop(commit) {
    if (!pop) return;
    var p = pop; pop = null;
    if (p.onClose) p.onClose(commit);
    D.leave(p.el, 'is-leaving', 110);
  }
  document.addEventListener('pointerdown', function (e) {
    if (pop && !(e.target.closest && e.target.closest('.pop'))) closePop(true);
  }, true);
  document.addEventListener('keydown', function (e) { if (pop && e.key === 'Escape') { e.stopPropagation(); closePop(false); } }, true);
  SOL.popover = { open: openPop, close: closePop };

  /* ---------------- dialogs ----------------
   * SOL.dialog({ title, icon, tone, body, buttons: [{ label, value, kind, left }], wide, onOpen(el, close) })
   * -> Promise of the chosen button value ('cancel' for Esc / outside click) */
  var openDialogs = [];
  function dialog(o) {
    return new Promise(function (resolve) {
      var tone = o.tone ? ' is-' + o.tone : '';
      var modal = D.h('<div class="modal" role="presentation"><div class="dialog' + (o.wide ? ' dialog--wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="dlgT"></div></div>');
      var box = modal.firstChild;
      var head = D.h('<div class="dialog__head">' + (o.icon ? '<span class="badge-ic' + tone + '">' + SOL.icon(o.icon, 18) + '</span>' : '') + '<h2 id="dlgT">' + esc(o.title) + '</h2></div>');
      var body = D.h('<div class="dialog__body"></div>');
      if (typeof o.body === 'string') body.innerHTML = o.body; else if (o.body) body.appendChild(o.body);
      var foot = D.h('<div class="dialog__foot"></div>');
      (o.buttons || [{ label: 'OK', value: 'ok', kind: 'primary' }]).forEach(function (b) {
        var btn = D.h('<button type="button" class="btn' + (b.kind ? ' btn--' + b.kind : '') + (b.left ? ' left' : '') + '">' + (b.icon ? SOL.icon(b.icon, 16) : '') + esc(b.label) + '</button>');
        btn.dataset.value = b.value;
        if (b.disabled) btn.disabled = true;
        foot.appendChild(btn);
      });
      box.appendChild(head); box.appendChild(body); box.appendChild(foot);
      document.body.appendChild(modal);
      var prevFocus = document.activeElement;
      var done = false;
      function close(value) {
        if (done) return;
        if (o.beforeClose && o.beforeClose(value, box) === false) return;
        done = true;
        openDialogs.splice(openDialogs.indexOf(close), 1);
        D.leave(modal, 'is-leaving', 160);
        if (prevFocus && prevFocus.focus) { try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
        resolve(value);
      }
      openDialogs.push(close);
      foot.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && !b.disabled) close(b.dataset.value); });
      modal.addEventListener('pointerdown', function (e) { if (e.target === modal && !o.sticky) modal._down = true; });
      modal.addEventListener('click', function (e) { if (e.target === modal && modal._down) close('cancel'); modal._down = false; });
      modal.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close('cancel'); }
        if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'SELECT') {
          var p = foot.querySelector('.btn--primary:not(:disabled), .btn--danger:not(:disabled)');
          if (p) { e.preventDefault(); close(p.dataset.value); }
        }
        if (e.key === 'Tab') {
          var f = D.$$('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]', box).filter(function (x) { return x.offsetParent !== null; });
          if (!f.length) return;
          if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        }
      });
      if (o.onOpen) o.onOpen(box, close);
      setTimeout(function () {
        var first = box.querySelector('[autofocus]') || box.querySelector('input:not([type=checkbox]):not(:disabled), textarea') || foot.querySelector('.btn--primary, .btn--danger') || foot.querySelector('button');
        if (first) { try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ } if (first.select && first.tagName === 'INPUT') first.select(); }
      }, 30);
    });
  }
  SOL.dialog = dialog;
  SOL.dialogOpen = function () { return openDialogs.length > 0; };

  /* ---------------- toasts ---------------- */
  SOL.toast = function (msg, kind, ms) {
    var box = document.getElementById('toasts');
    if (!box) return;
    var icon = kind === 'error' ? 'circle-x' : kind === 'info' ? 'info' : 'circle-check';
    var el = D.h('<div class="toast' + (kind ? ' is-' + kind : '') + '" role="status">' + SOL.icon(icon, 16) + '<span>' + esc(msg) + '</span></div>');
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    var t = setTimeout(function () { D.leave(el, 'is-leaving', 180); }, ms || 3200);
    el.addEventListener('pointerenter', function () { clearTimeout(t); });
    el.addEventListener('pointerleave', function () { t = setTimeout(function () { D.leave(el, 'is-leaving', 180); }, 1400); });
    el.addEventListener('click', function () { D.leave(el, 'is-leaving', 180); });
  };

  /* ---------------- tooltips (mouse only) ---------------- */
  var tip = null, tipTimer = null, lastHide = 0;
  function hideTip() { clearTimeout(tipTimer); if (tip) { tip.remove(); tip = null; lastHide = Date.now(); } }
  document.addEventListener('pointerover', function (e) {
    if (e.pointerType !== 'mouse') return;
    var el = e.target.closest && e.target.closest('[data-tip]');
    if (!el) { hideTip(); return; }
    if (tip && tip._for === el) return;
    hideTip();
    var instant = Date.now() - lastHide < 500;
    tipTimer = setTimeout(function () {
      if (!document.body.contains(el) || SOL.menu.isOpen()) return;
      tip = D.h('<div class="tip' + (instant ? ' is-instant' : '') + '" role="tooltip"><span>' + esc(el.dataset.tip) + '</span>' + (el.dataset.key ? '<kbd>' + esc(el.dataset.key) + '</kbd>' : '') + '</div>');
      tip._for = el;
      document.body.appendChild(tip);
      var b = el.getBoundingClientRect(), r = tip.getBoundingClientRect();
      var x = Math.min(Math.max(6, b.left + b.width / 2 - r.width / 2), window.innerWidth - r.width - 6);
      var y = b.bottom + 6;
      if (y + r.height > window.innerHeight - 4) y = b.top - r.height - 6;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    }, instant ? 0 : 450);
  });
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('keydown', hideTip, true);
  window.addEventListener('blur', hideTip);
})(window.SOL = window.SOL || {});
