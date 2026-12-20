/* My SOL database tree (left sidebar): host > databases > tables, like HeidiSQL. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc;
  var app, el, filterEl, expanded = {}, flat = [];

  function init(appRef) {
    app = appRef;
    el = D.$('#tree');
    filterEl = D.$('#treeFilter');
    D.$('#searchIc').innerHTML = SOL.icon('search', 14);
    filterEl.addEventListener('input', D.debounce(render, 80));

    el.addEventListener('click', function (e) {
      var it = e.target.closest('.tree__item');
      if (!it) return;
      var kind = it.dataset.kind, db = it.dataset.db, t = it.dataset.table;
      if (e.target.closest('.chev') && kind === 'db') { toggle(db); return; }
      if (kind === 'host') app.selectHost();
      else if (kind === 'db') { if (!expanded[db.toLowerCase()]) toggle(db, true); app.selectDb(db); }
      else if (kind === 'table') app.selectTable(db, t);
      if (SOL.device.isNarrow()) app.setSidebar(false);
    });
    el.addEventListener('dblclick', function (e) {
      var it = e.target.closest('.tree__item');
      if (it && it.dataset.kind === 'table') app.openTab('data');
      if (it && it.dataset.kind === 'db') toggle(it.dataset.db);
    });
    el.addEventListener('contextmenu', function (e) {
      var it = e.target.closest('.tree__item');
      if (!it) return;
      e.preventDefault();
      contextMenu(it, { x: e.clientX, y: e.clientY });
    });
    D.longPress(el, '.tree__item', function (e, it) { contextMenu(it, { x: e.clientX, y: e.clientY }); });
    el.addEventListener('keydown', keys);
  }

  function toggle(db, open) {
    var k = db.toLowerCase();
    expanded[k] = open == null ? !expanded[k] : open;
    render(k);
    app.persist();
  }

  function sizeOf(t) {
    var bytes = 16384 + t.rows.reduce(function (n, r) { return n + JSON.stringify(r).length; }, 0);
    return bytes;
  }
  function fmtSize(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MiB' : (b / 1024).toFixed(1) + ' KiB'; }

  function render(justOpened) {
    var cat = app.engine.cat, q = filterEl.value.trim().toLowerCase();
    var sel = app.sel;
    var html = '';
    flat = [];
    var dbs = cat.listDbs();
    var hostSel = !sel.db;
    html += item('host', null, null, 0, SOL.icon('server', 16), '127.0.0.1', '', hostSel, null);
    flat.push({ kind: 'host' });
    if (!dbs.length) {
      html += '<div class="tree__empty">No databases yet. Load the sample database to start practising, or create your own.' +
        '<div style="display:grid;gap:6px"><button class="btn btn--primary btn--sm" type="button" data-action="loadSample">' + SOL.icon('database', 15) + 'Load sample mymusic</button>' +
        '<button class="btn btn--sm" type="button" data-action="createDb">' + SOL.icon('plus', 15) + 'Create database</button></div></div>';
    }
    dbs.forEach(function (d) {
      var tables = app.engine.cat.listTables(d);
      var matchDb = !q || d.name.toLowerCase().indexOf(q) >= 0;
      var shownTables = tables.filter(function (t) { return !q || matchDb || t.name.toLowerCase().indexOf(q) >= 0; });
      if (q && !matchDb && !shownTables.length) return;
      var k = d.name.toLowerCase();
      var open = !!expanded[k] || (q && shownTables.length);
      var size = tables.reduce(function (n, t) { return n + sizeOf(t); }, 0);
      html += item('db', d.name, null, 1, SOL.icon('database', 16), d.name, tables.length ? fmtSize(size) : '', sel.db && sel.db.toLowerCase() === k && !sel.table, open);
      flat.push({ kind: 'db', db: d.name });
      if (open) {
        html += '<div class="tree__kids' + (justOpened === k ? ' is-entering' : '') + '" role="group">';
        shownTables.forEach(function (t, i) {
          var s = sel.db && sel.db.toLowerCase() === k && sel.table && sel.table.toLowerCase() === t.name.toLowerCase();
          html += item('table', d.name, t.name, 2, SOL.icon('table-2', 16), t.name, t.rows.length + ' rows', s, null, justOpened === k ? i : -1);
          flat.push({ kind: 'table', db: d.name, table: t.name });
        });
        if (!shownTables.length) html += '<div class="tree__item" style="--depth:2;color:var(--ink-3)"><span class="chev chev--none"></span><span class="tree__label">No tables</span></div>';
        html += '</div>';
      }
    });
    el.innerHTML = html;
    var s = el.querySelector('.is-selected');
    if (s && justOpened == null) s.scrollIntoView({ block: 'nearest' });
  }
  function item(kind, db, table, depth, icon, label, meta, selected, open, stagger) {
    var chev = kind === 'db' ? '<span class="chev' + (open ? ' is-open' : '') + '">' + SOL.icon('chevron-right', 13) + '</span>' : '<span class="chev chev--none"></span>';
    var metaHtml = meta ? '<span class="tree__meta">' + esc(meta) + '</span>' : '';
    if (kind === 'table') metaHtml = '<span class="tree__meta">' + esc(meta.replace(' rows', '')) + '</span>';
    return '<div class="tree__item' + (selected ? ' is-selected' : '') + '" role="treeitem" data-kind="' + kind + '"' +
      (db ? ' data-db="' + esc(db) + '"' : '') + (table ? ' data-table="' + esc(table) + '"' : '') +
      (kind === 'db' ? ' aria-expanded="' + (open ? 'true' : 'false') + '"' : '') +
      ' aria-selected="' + (selected ? 'true' : 'false') + '" style="--depth:' + depth + (stagger >= 0 ? ';animation-delay:' + Math.min(stagger * 22, 200) + 'ms' : '') + '"' +
      (kind === 'table' ? ' title="' + esc(meta) + '"' : '') + '>' +
      chev + icon + '<span class="tree__label">' + esc(label) + '</span>' + metaHtml + '</div>';
  }

  function keys(e) {
    var i = flat.findIndex(function (f) {
      var s = app.sel;
      if (f.kind === 'host') return !s.db;
      if (f.kind === 'db') return s.db && !s.table && f.db.toLowerCase() === s.db.toLowerCase();
      return s.table && f.db.toLowerCase() === (s.db || '').toLowerCase() && f.table.toLowerCase() === s.table.toLowerCase();
    });
    var go = function (j) {
      var f = flat[j]; if (!f) return;
      e.preventDefault();
      if (f.kind === 'host') app.selectHost(); else if (f.kind === 'db') app.selectDb(f.db); else app.selectTable(f.db, f.table);
    };
    if (e.key === 'ArrowDown') go(Math.min(flat.length - 1, i + 1));
    else if (e.key === 'ArrowUp') go(Math.max(0, i - 1));
    else if (e.key === 'ArrowRight' && flat[i] && flat[i].kind === 'db') { e.preventDefault(); toggle(flat[i].db, true); }
    else if (e.key === 'ArrowLeft' && flat[i] && flat[i].kind === 'db') { e.preventDefault(); toggle(flat[i].db, false); }
    else if (e.key === 'ArrowLeft' && flat[i] && flat[i].kind === 'table') { e.preventDefault(); app.selectDb(flat[i].db); }
    else if (e.key === 'Enter' && flat[i] && flat[i].kind === 'table') { e.preventDefault(); app.openTab('data'); }
    else if ((e.key === 'Delete') && flat[i] && flat[i].kind !== 'host') { e.preventDefault(); app.actions.drop(); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      var node = el.querySelector('.is-selected');
      if (node) { e.preventDefault(); var b = node.getBoundingClientRect(); contextMenu(node, { x: b.left + 24, y: b.bottom }); }
    }
  }

  function contextMenu(it, at) {
    var kind = it.dataset.kind, db = it.dataset.db, t = it.dataset.table;
    if (kind === 'db' && (!app.sel.db || app.sel.db.toLowerCase() !== db.toLowerCase() || app.sel.table)) app.selectDb(db);
    if (kind === 'table') app.selectTable(db, t);
    if (kind === 'host') app.selectHost();
    var A = app.actions, items;
    var createSub = [{ label: 'Database…', icon: 'database', run: A.createDb }, { label: 'Table', icon: 'table-2', run: A.createTable, disabled: kind === 'host' }];
    if (kind === 'host') {
      items = [{ label: 'Create new', icon: 'plus', sub: createSub }, '-',
        { label: 'Load sample mymusic', icon: 'download', run: A.loadSample },
        { label: 'Refresh', icon: 'refresh-cw', kbd: 'F5', run: A.refresh }];
    } else if (kind === 'db') {
      items = [{ label: 'Create new', icon: 'plus', sub: createSub }, '-',
        { label: 'Export database as SQL…', icon: 'download', run: A.exportSql },
        { label: 'Refresh', icon: 'refresh-cw', kbd: 'F5', run: A.refresh }, '-',
        { label: 'Drop…', icon: 'trash-2', kbd: 'Del', danger: true, run: A.drop }];
    } else {
      items = [{ label: 'Create new', icon: 'plus', sub: createSub }, '-',
        { label: 'Edit table', icon: 'table-properties', run: function () { app.openTab('table'); } },
        { label: 'Show data', icon: 'table-2', run: function () { app.openTab('data'); } },
        { label: 'Copy table name', icon: 'copy', run: function () { D.copyText(t).then(function () { SOL.toast('Copied ' + t); }); } },
        { label: 'Export table as SQL…', icon: 'download', run: A.exportTable },
        { label: 'Refresh', icon: 'refresh-cw', kbd: 'F5', run: A.refresh }, '-',
        { label: 'Empty table…', icon: 'eraser', danger: true, run: A.emptyTable },
        { label: 'Drop…', icon: 'trash-2', kbd: 'Del', danger: true, run: A.drop }];
    }
    SOL.menu.open(items, at);
  }

  function expand(db) { expanded[db.toLowerCase()] = true; }
  function flash(db, table) {
    var sel = '.tree__item[data-db="' + CSS.escape(db) + '"]' + (table ? '[data-table="' + CSS.escape(table) + '"]' : '[data-kind="db"]');
    var n = el.querySelector(sel);
    if (n) D.play(n, 'is-flash');
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.tree = {
    init: init, render: render, expand: expand, flash: flash,
    getExpanded: function () { return Object.keys(expanded).filter(function (k) { return expanded[k]; }); },
    setExpanded: function (list) { expanded = {}; (list || []).forEach(function (k) { expanded[k] = true; }); },
    focus: function () { el.focus(); }
  };
})(window.SOL = window.SOL || {});
