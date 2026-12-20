/* My SOL main tabs: Host, Database, Table, Data and Query tabs, as in HeidiSQL.
 * The cobalt underline slides to the active tab. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc;
  var app, strip, ink, panelsEl, panels = {}, list = [], active = null;

  function init(appRef) {
    app = appRef;
    strip = D.$('#tabs');
    ink = D.$('#tabsInk');
    panelsEl = D.$('#panels');
    strip.addEventListener('click', function (e) {
      var close = e.target.closest('.tab__close');
      var tab = e.target.closest('.tab');
      if (!tab) return;
      if (close) { e.stopPropagation(); app.closeQuery(tab.dataset.id); return; }
      if (tab.classList.contains('tab--add')) { app.actions.newQuery(); return; }
      activate(tab.dataset.id);
    });
    strip.addEventListener('auxclick', function (e) {
      var tab = e.target.closest('.tab');
      if (e.button === 1 && tab && tab.querySelector('.tab__close')) app.closeQuery(tab.dataset.id);
    });
    strip.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var i = list.findIndex(function (t) { return t.id === active; });
      var j = Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      e.preventDefault();
      activate(list[j].id);
      var b = strip.querySelector('.tab[data-id="' + CSS.escape(list[j].id) + '"]');
      if (b) b.focus();
    });
    window.addEventListener('resize', D.debounce(moveInk, 60));
    SOL.device.onChange(function () { render(); });
  }

  function render() {
    list = app.tabList();
    if (!list.some(function (t) { return t.id === active; })) active = list[0] && list[0].id;
    var compact = SOL.device.isCompact();
    var html = list.map(function (t) {
      var sel = t.id === active;
      var label = compact ? (t.short || t.label) : t.label;
      var parts = label.split(': ');
      var inner = parts.length > 1 ? esc(parts[0]) + ': <span class="tab__name">' + esc(parts.slice(1).join(': ')) + '</span>' : esc(label);
      return '<button type="button" class="tab" role="tab" data-id="' + esc(t.id) + '" aria-selected="' + sel + '" tabindex="' + (sel ? 0 : -1) + '">' +
        SOL.icon(t.icon, 15) + '<span>' + inner + '</span>' +
        (t.closable ? '<span class="tab__close" role="button" aria-label="Close ' + esc(t.label) + '">' + SOL.icon('x', 13) + '</span>' : '') + '</button>';
    }).join('');
    html += '<button type="button" class="tab tab--add" data-tip="New query tab" data-key="Ctrl+T" aria-label="New query tab">' + SOL.icon('plus', 16) + '</button>';
    strip.innerHTML = html;
    strip.appendChild(ink);
    showPanel(active, false);
    requestAnimationFrame(function () { moveInk(true); });
  }

  function moveInk(instant) {
    var b = strip.querySelector('.tab[aria-selected="true"]');
    if (!b) { ink.style.opacity = '0'; return; }
    ink.style.opacity = '1';
    if (instant === true && !ink.dataset.ready) ink.style.transition = 'none';
    ink.style.transform = 'translateX(' + (b.offsetLeft + 12) + 'px) scaleX(' + Math.max(0.1, (b.offsetWidth - 24) / 100) + ')';
    if (!ink.dataset.ready) { void ink.offsetWidth; ink.style.transition = ''; ink.dataset.ready = '1'; }
    var sl = strip.scrollLeft, w = strip.clientWidth;
    if (b.offsetLeft < sl) strip.scrollTo({ left: b.offsetLeft - 8, behavior: D.reducedMotion() ? 'auto' : 'smooth' });
    else if (b.offsetLeft + b.offsetWidth > sl + w) strip.scrollTo({ left: b.offsetLeft + b.offsetWidth - w + 40, behavior: D.reducedMotion() ? 'auto' : 'smooth' });
  }

  function panel(id) {
    if (panels[id]) return panels[id];
    var el = D.h('<section class="panel" role="tabpanel" hidden></section>');
    el.dataset.id = id;
    panelsEl.appendChild(el);
    var mod = app.mountPanel(id, el);
    panels[id] = { el: el, mod: mod };
    return panels[id];
  }
  function showPanel(id, animate) {
    Object.keys(panels).forEach(function (k) {
      if (k !== id) { panels[k].el.hidden = true; }
    });
    if (!id) return;
    var p = panel(id);
    var wasHidden = p.el.hidden;
    p.el.hidden = false;
    if (wasHidden && p.mod && p.mod.show) p.mod.show();
    if (wasHidden && animate) D.play(p.el, 'is-entering');
  }

  function activate(id, opts) {
    if (!list.some(function (t) { return t.id === id; })) { list = app.tabList(); }
    if (!list.some(function (t) { return t.id === id; })) return;
    var changed = active !== id;
    active = id;
    D.$$('.tab', strip).forEach(function (b) {
      var s = b.dataset.id === id;
      b.setAttribute('aria-selected', s);
      b.tabIndex = s ? 0 : -1;
    });
    showPanel(id, changed);
    moveInk();
    app.onTab(id, opts);
    app.persist();
  }
  function dropPanel(id) {
    var p = panels[id];
    if (!p) return;
    if (p.mod && p.mod.destroy) p.mod.destroy();
    p.el.remove();
    delete panels[id];
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.tabs = {
    init: init, render: render, activate: activate, dropPanel: dropPanel,
    active: function () { return active; },
    setActive: function (id) { active = id; },
    panel: function (id) { return panels[id] ? panels[id].mod : null; },
    each: function (fn) { Object.keys(panels).forEach(function (k) { fn(k, panels[k].mod); }); }
  };
})(window.SOL = window.SOL || {});
