/* My SOL SQL log: the bottom panel that prints the MySQL statement behind every
 * click (create database, create table, insert/edit/delete row, filter...).
 * New lines "type" in from the left so the link between click and SQL is visible. */
(function (SOL) {
  'use strict';
  var D = SOL.dom;
  var MAX = 800;
  var entries = [], body, head, lastEl, app, count = 0;

  function init(appRef) {
    app = appRef;
    body = D.$('#logBody');
    head = D.$('#logHead');
    head.innerHTML = SOL.icon('scroll-text', 15) + '<span class="wide-only">SQL log</span><span class="log__last" id="logLast"></span><span style="flex:1"></span>' +
      '<button class="tool" type="button" data-action="logCopy" data-tip="Copy log">' + SOL.icon('copy', 16) + '</button>' +
      '<button class="tool" type="button" data-action="logClear" data-tip="Clear log">' + SOL.icon('eraser', 16) + '</button>' +
      '<button class="tool" type="button" data-action="toggleLog" data-tip="Show or hide the log" id="logToggle">' + SOL.icon('chevron-down', 16) + '</button>';
    lastEl = D.$('#logLast');
    head.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      if (SOL.device.isCompact()) app.toggleLog();
    });
  }

  function render(newFrom) {
    var nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 60;
    var frag = document.createDocumentFragment();
    var start = newFrom == null ? 0 : newFrom;
    if (newFrom == null) { body.innerHTML = ''; count = 0; }
    var animate = newFrom != null && !D.reducedMotion();
    var animatedLines = 0;
    for (var i = start; i < entries.length; i++) {
      var e = entries[i];
      e.text.split('\n').forEach(function (line) {
        count++;
        var cls = 'log__line' + (e.k === 'note' ? ' log__line--note' : e.k === 'error' ? ' log__line--error' : '');
        var el = document.createElement('div');
        el.className = cls;
        el.innerHTML = '<span class="log__no">' + count + '</span><span class="log__text">' + (e.k === 'sql' ? SOL.highlight.html(line) : D.esc(line)) + '</span>';
        if (animate && animatedLines < 8) { el.classList.add('is-new'); el.style.animationDelay = (animatedLines * 40) + 'ms'; animatedLines++; }
        frag.appendChild(el);
      });
    }
    body.appendChild(frag);
    if (body.children.length > MAX * 1.5) {
      while (body.children.length > MAX) body.removeChild(body.firstChild);
    }
    if (nearBottom || newFrom != null) body.scrollTop = body.scrollHeight;
    var last = entries[entries.length - 1];
    lastEl.textContent = last ? last.text.split('\n')[0] : '';
    if (last && newFrom != null && SOL.device.isCompact()) D.play(head, 'is-pulse');
  }

  function add(k, text) {
    var from = entries.length;
    entries.push({ k: k, text: text });
    if (entries.length > MAX) { entries.splice(0, entries.length - MAX); render(); }
    else render(from);
    if (app) app.persist();
  }

  SOL.log = {
    init: init,
    sql: function (t) { add('sql', /;\s*$/.test(t) ? t : t + ';'); },
    note: function (t) { add('note', '/* ' + t + ' */'); },
    error: function (t) { add('error', '/* ' + t + ' */'); },
    batch: function (list) {
      var from = entries.length;
      list.forEach(function (x) { entries.push(x); });
      if (entries.length > MAX) { entries.splice(0, entries.length - MAX); render(); } else render(from);
      if (app) app.persist();
    },
    clear: function () { entries = []; render(); if (app) app.persist(); },
    text: function () { return entries.map(function (e) { return e.text; }).join('\n'); },
    save: function () { return entries.slice(-300); },
    restore: function (list) { entries = Array.isArray(list) ? list.slice(-MAX) : []; render(); }
  };
})(window.SOL = window.SOL || {});
