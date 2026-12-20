/* My SOL Data tab (lessons 21-22): the rows of the selected table.
 * Insert row (Ins / +), edit a cell (double-click or Enter), delete rows
 * (select, then Ctrl+Delete, then confirm), sort by clicking a header (ASC, DESC, off),
 * filter with a WHERE clause or the Quick filter (LIKE '%...%'), and foreign key
 * columns edited through a dropdown of "id: name" from the parent table.
 * Every action runs real SQL through the engine and shows up in the SQL log. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc, V = SOL.values, K = SOL.catalog, Q = V.quoteIdent;
  var LIMIT = 1000;

  function mount(app, el) {
    var memo = {};           /* per table: { where, sort: {col, dir} } */
    var key = null, db = null, table = null, result = null, pending = null, showFilter = false, lastLoadSql = null, flashCells = [];
    el.innerHTML = '<div class="datapane"><div class="bar data-bar"></div><div class="filter-slot"></div><div class="grid-host" style="min-height:0;display:grid"><div></div></div></div>';
    var bar = el.querySelector('.data-bar'), slot = el.querySelector('.filter-slot'), gridHost = el.querySelector('.grid-host > div');

    var grid = new SOL.ui.Grid(gridHost, {
      gutter: true,
      onSort: function (c) { if (pending) return; sortBy(c); },
      onEdit: function (r, c) { startEdit(r, c); },
      onSelect: function () { renderBar(); },
      onFocusRow: function (r) { if (pending && r !== pending.r) post(); },
      onContext: function (at, r, c) { contextMenu(at, r, c); },
      onKey: function (e) {
        var mod = e.ctrlKey || e.metaKey;
        if (e.key === 'Insert' && !mod) { e.preventDefault(); insertRow(); return true; }
        if (e.key === 'Delete' && mod) { e.preventDefault(); deleteRows(); return true; }
        if (e.key === 'Delete' && !mod && !pending && grid.sel.size) { e.preventDefault(); deleteRows(); return true; }
        if ((e.key === 'N' || e.key === 'n') && mod && e.shiftKey) { e.preventDefault(); setNull(); return true; }
        if (e.key === 'Escape' && pending) { e.preventDefault(); cancel(); return true; }
        return false;
      },
      rowClass: function (r) { return pending && pending.r === r ? 'is-new' : ''; },
      format: format,
      emptyRows: '<strong>No rows</strong><span>This table is empty. Press Insert or + to add the first row.</span>'
    });

    function meta() {
      var cat = app.engine.cat, d = app.sel.db ? cat.findDb(app.sel.db) : null;
      var t = d && app.sel.table ? d.tables[app.sel.table.toLowerCase()] : null;
      return { db: d, table: t };
    }
    function fkFor(colName) {
      var lc = colName.toLowerCase();
      for (var i = 0; i < table.fks.length; i++) { var f = table.fks[i]; if (f.columns.length === 1 && f.columns[0].toLowerCase() === lc) return f; }
      return null;
    }
    function parentOptions(fk) {
      var p = app.engine.cat.fkParent(db, fk);
      if (!p) return [];
      var ri = K.colIndex(p.table, fk.refColumns[0]);
      var ti = p.table.columns.findIndex(function (c, i) { var f = V.family(c.type); return i !== ri && (f === 'str' || f === 'text'); });
      return p.table.rows.map(function (r) { return { v: r[ri], label: V.format(r[ri]) + (ti >= 0 && r[ti] != null ? ': ' + r[ti] : '') }; })
        .sort(function (a, b) { return V.sortCompare(a.v, b.v); });
    }
    var parentCache = {};
    function format(v, col, r, c) {
      if (pending && pending.r === r) {
        var tc = table.columns[c];
        if (!pending.set[c] && tc.autoIncrement) return { text: '(auto)', cls: 'null' };
      }
      if (v == null) return { text: '(NULL)', cls: 'null' };
      var text = V.format(v, col), cls = typeof v === 'number' ? 'n' : '';
      var fk = col.fk;
      if (fk) {
        var map = parentCache[fk.name];
        var label = map ? map[String(v).toLowerCase()] : null;
        if (label) return { text: text, cls: 'fk' + (cls ? ' ' + cls : ''), extra: '<span class="fk-name">' + esc(label) + '</span>' };
      }
      return { text: text, cls: cls };
    }
    function buildParentCache() {
      parentCache = {};
      table.fks.forEach(function (fk) {
        if (fk.columns.length !== 1) return;
        var map = {};
        parentOptions(fk).forEach(function (o) { var i = o.label.indexOf(': '); if (i >= 0) map[String(o.v).toLowerCase()] = o.label.slice(i + 2); });
        parentCache[fk.name] = map;
      });
    }

    function state() { return memo[key] || (memo[key] = { where: '', sort: null, quick: '' }); }
    function selectSql() {
      var s = state();
      var sql = 'SELECT * FROM ' + Q(db.name) + '.' + Q(table.name);
      if (s.where.trim()) sql += ' WHERE ' + s.where.trim();
      if (s.sort) sql += ' ORDER BY ' + Q(s.sort.col) + ' ' + s.sort.dir;
      return sql + ' LIMIT ' + LIMIT + ';';
    }

    function load(opts) {
      opts = opts || {};
      var m = meta();
      if (!m.table) { db = null; table = null; key = null; result = null; renderBar(); grid.set([], []); grid.wrap.innerHTML = '<div class="grid-empty"><strong>No table selected</strong><span>Pick a table in the tree to see its rows.</span></div>'; slot.innerHTML = ''; return; }
      var newKey = m.db.name.toLowerCase() + '.' + m.table.name.toLowerCase();
      if (newKey !== key) { pending = null; }
      key = newKey; db = m.db; table = m.table;
      var sql = selectSql();
      var r = app.run(sql, { source: 'gui', silent: true });
      if (r.error) {
        app.showError(r.error, sql);
        if (state().where) { state().where = ''; state().quick = ''; return load(opts); }
        return;
      }
      lastLoadSql = sql;
      result = r.items[r.items.length - 1].result;
      buildParentCache();
      var pk = K.primaryKey(table);
      var cols = result.columns.map(function (c) {
        var tc = table.columns[K.colIndex(table, c.name)];
        var icon = null, typeText = tc ? V.typeToSQL(tc.type) + (tc.notNull ? ' NOT NULL' : '') + (tc.autoIncrement ? ' AUTO_INCREMENT' : '') : '';
        var fk = tc ? fkFor(tc.name) : null;
        if (pk && tc && pk.columns.some(function (n) { return n.toLowerCase() === tc.name.toLowerCase(); })) icon = { name: 'key-round', cls: 'k-pk' };
        else if (fk) icon = { name: 'link', cls: 'k-fk' };
        else if (tc && table.indexes.some(function (ix) { return ix.kind === 'UNIQUE' && ix.columns[0].toLowerCase() === tc.name.toLowerCase(); })) icon = { name: 'key-round', cls: 'k-uq' };
        return Object.assign({}, c, { icon: icon, title: typeText, fk: fk });
      });
      var s = state();
      grid.o.sort = s.sort ? { c: cols.findIndex(function (c) { return c.name.toLowerCase() === s.sort.col.toLowerCase(); }), dir: s.sort.dir } : null;
      var rows = result.rows.map(function (r2) { return r2.slice(); });
      if (pending) { pending.r = rows.length; rows.push(pending.values); }
      grid.set(cols, rows, { keepSelection: opts.keepSelection, keepScroll: opts.keepScroll, arrive: !opts.keepScroll && !opts.keepSelection && !opts.selectLast });
      if (opts.selectLast && rows.length) { grid.selectRows([rows.length - 1]); grid.focus = { r: rows.length - 1, c: 0 }; grid.paintSelection(); grid.scrollToRow(rows.length - 1); D.play(grid.tr(rows.length - 1), 'is-enter'); }
      if (opts.selectRow != null && opts.selectRow < rows.length) { grid.selectRows([opts.selectRow]); grid.focus = { r: opts.selectRow, c: opts.col || 0 }; grid.paintSelection(); grid.scrollToRow(opts.selectRow); }
      flashCells.forEach(function (fc) { var td = grid.td(fc.r, fc.c); if (td) { td.parentNode.classList.add('is-changed'); td.classList.add('is-changed'); } });
      flashCells = [];
      renderBar();
      renderFilter();
    }

    function renderBar() {
      if (!table) { bar.innerHTML = '<div class="bar__title muted">Data</div>'; return; }
      var n = table.rows.length, shown = result ? result.rows.length : 0, sel = grid.selected().filter(function (r) { return !pending || r !== pending.r; }).length;
      var s = state();
      bar.innerHTML = '<div class="bar__title">' + esc(db.name) + '.' + esc(table.name) + ' <small class="num">' + (s.where ? shown + ' of ' + n + ' rows (filtered)' : n + (n === 1 ? ' row' : ' rows') + ' total' + (shown < n ? ', showing ' + shown : '')) + '</small></div>' +
        '<button class="btn btn--sm" type="button" data-x="insert" data-tip="Insert row" data-key="Ins"' + (pending ? ' disabled' : '') + '>' + SOL.icon('plus', 15) + '<span class="wide-only">Insert row</span></button>' +
        '<button class="tool" type="button" data-x="delete" data-tip="Delete selected rows" data-key="Ctrl+Del"' + (sel ? '' : ' disabled') + ' aria-label="Delete selected rows">' + SOL.icon('trash-2', 17) + '</button>' +
        '<button class="tool" type="button" data-x="post" data-tip="Post row" data-key="Enter"' + (pending ? '' : ' disabled') + ' aria-label="Post row">' + SOL.icon('check', 18) + '</button>' +
        '<button class="tool" type="button" data-x="cancel" data-tip="Cancel editing" data-key="Esc"' + (pending ? '' : ' disabled') + ' aria-label="Cancel editing">' + SOL.icon('x', 18) + '</button>' +
        '<span class="bar__spacer"></span>' +
        '<button class="tool" type="button" data-x="filter" data-tip="Filter rows" aria-pressed="' + (showFilter || !!s.where) + '" aria-label="Filter rows">' + SOL.icon('list-filter', 17) + '<span class="tool__label wide-only">Filter</span></button>' +
        '<button class="tool" type="button" data-x="refresh" data-tip="Refresh" data-key="F5" aria-label="Refresh">' + SOL.icon('refresh-cw', 16) + '</button>';
    }
    function renderFilter(focus) {
      var s = state();
      if (!table || !(showFilter || s.where)) { slot.innerHTML = ''; return; }
      if (!slot.firstChild) {
        slot.innerHTML = '<form class="filter" autocomplete="off"><label class="filter__where"><span>WHERE</span><input class="input" name="where" placeholder="tenNhacsi LIKE \'%Văn%\'…" spellcheck="false" autocapitalize="off" enterkeyhint="search" aria-label="Filter, as a WHERE clause"></label>' +
          '<button class="btn btn--sm btn--primary" type="submit">Apply filter</button><button class="btn btn--sm" type="button" data-x="clearFilter">Clear filter</button>' +
          '<label class="search filter__quick">' + SOL.icon('search', 14) + '<input class="input" name="quick" type="search" placeholder="Quick filter…" spellcheck="false" aria-label="Quick filter"></label></form>';
        var form = slot.firstChild;
        D.play(form, 'is-entering');
        form.addEventListener('submit', function (e) { e.preventDefault(); applyWhere(form.where.value); });
        form.quick.addEventListener('input', D.debounce(function () { quick(form.quick.value); }, 450));
      }
      var f = slot.firstChild;
      if (document.activeElement !== f.where) f.where.value = s.where;
      if (document.activeElement !== f.quick) f.quick.value = s.quick || '';
      if (focus) f.where.focus();
    }
    function applyWhere(w) { var s = state(); s.where = w.trim(); s.quick = ''; pending = null; load(); }
    function quick(text) {
      var s = state();
      s.quick = text;
      if (!text) { s.where = ''; load(); return; }
      s.where = table.columns.map(function (c) { return Q(c.name) + ' LIKE ' + V.quoteStr('%' + text + '%'); }).join(' OR ');
      load();
    }
    function clearFilter() { var s = state(); s.where = ''; s.quick = ''; showFilter = false; slot.innerHTML = ''; load(); }
    function sortBy(c) {
      var s = state(), name = grid.columns[c].name;
      if (!s.sort || s.sort.col.toLowerCase() !== name.toLowerCase()) s.sort = { col: name, dir: 'ASC' };
      else if (s.sort.dir === 'ASC') s.sort.dir = 'DESC';
      else s.sort = null;
      load();
    }

    bar.addEventListener('click', function (e) {
      var b = e.target.closest('[data-x]');
      if (!b || b.disabled) return;
      var x = b.dataset.x;
      if (x === 'insert') insertRow();
      else if (x === 'delete') deleteRows();
      else if (x === 'post') post();
      else if (x === 'cancel') cancel();
      else if (x === 'refresh') load({ keepSelection: true, keepScroll: true });
      else if (x === 'filter') { if (state().where) { clearFilter(); return; } showFilter = !showFilter; renderBar(); renderFilter(true); }
    });
    slot.addEventListener('click', function (e) { if (e.target.closest('[data-x="clearFilter"]')) clearFilter(); });

    /* ---------- row identity for UPDATE / DELETE ---------- */
    function whereFor(row) {
      var pk = K.primaryKey(table);
      var cols = pk ? pk.columns : table.columns.map(function (c) { return c.name; });
      var parts = cols.map(function (n) {
        var i = grid.columns.findIndex(function (c) { return c.name.toLowerCase() === n.toLowerCase(); });
        var v = row[i];
        return Q(n) + (v == null ? ' IS NULL' : '=' + V.literal(v, grid.columns[i]));
      });
      return ' WHERE  ' + parts.join(' AND ') + (pk ? '' : ' LIMIT 1');
    }
    function literalFor(text, tc) {
      if (text === null) return 'NULL';
      var f = V.family(tc.type);
      if ((f === 'int' || f === 'dec' || f === 'real' || f === 'year') && /^\s*-?\d+(\.\d+)?\s*$/.test(text)) return text.trim();
      if ((f !== 'str' && f !== 'text') && text === '' && !tc.notNull) return 'NULL';
      return V.quoteStr(text);
    }

    /* ---------- editing ---------- */
    function startEdit(r, c) {
      if (!table || grid.editing) return;
      if (pending && r !== pending.r) { post(); return; }
      var col = grid.columns[c], tc = table.columns[K.colIndex(table, col.name)];
      if (!tc) return;
      var cur = grid.rows[r][c], editor;
      var fk = fkFor(tc.name);
      if (fk) {
        editor = document.createElement('select');
        editor.className = 'cell-editor';
        var opts = parentOptions(fk), html = '';
        if (!tc.notNull) html += '<option value="__NULL__">(NULL)</option>';
        var found = false;
        opts.forEach(function (o) { var s = cur != null && V.compare(o.v, cur) === 0; if (s) found = true; html += '<option value="' + esc(V.format(o.v)) + '"' + (s ? ' selected' : '') + '>' + esc(o.label) + '</option>'; });
        if (cur != null && !found) html = '<option value="' + esc(V.format(cur)) + '" selected>' + esc(V.format(cur)) + ' (not in ' + esc(fk.refTable) + ')</option>' + html;
        if (cur == null && tc.notNull) html = '<option value="" selected disabled>Choose…</option>' + html;
        editor.innerHTML = html;
        if (cur == null && !tc.notNull) editor.value = '__NULL__';
      } else {
        editor = document.createElement('input');
        editor.className = 'cell-editor';
        editor.value = cur == null ? '' : V.format(cur, col);
        editor.placeholder = cur == null ? '(NULL)' : '';
        editor.spellcheck = false;
        editor.autocomplete = 'off';
        editor.setAttribute('autocapitalize', 'off');
        var fam = V.family(tc.type);
        if (fam === 'int' || fam === 'year') editor.inputMode = 'numeric';
        else if (fam === 'dec' || fam === 'real') editor.inputMode = 'decimal';
        if (fam === 'date') editor.placeholder = 'YYYY-MM-DD';
        if (fam === 'time') editor.placeholder = 'HH:MM:SS';
        editor.enterKeyHint = 'done';
      }
      grid.startEdit(r, c, editor);
      editor.focus();
      if (editor.select) editor.select();
      var done = false;
      function finish(commit, move) {
        if (done) return;
        done = true;
        var val;
        if (editor.tagName === 'SELECT') val = editor.value === '__NULL__' ? null : editor.value;
        else val = editor.value === '' && cur == null ? null : editor.value;
        grid.endEdit();
        if (commit) commitCell(r, c, tc, cur, val, move);
      }
      editor.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); finish(true, pending && pending.r === r ? 'post' : null); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Tab') { e.preventDefault(); finish(true, e.shiftKey ? -1 : 1); }
      });
      editor.addEventListener('blur', function () { setTimeout(function () { finish(true); }, 0); });
      if (editor.tagName === 'SELECT') editor.addEventListener('change', function () { if (!SOL.device.isTouch()) return; editor.blur(); });
    }
    function nextCell(r, c, d) {
      var n = c + d;
      if (n >= 0 && n < grid.columns.length) setTimeout(function () { startEdit(r, n); }, 0);
    }
    function commitCell(r, c, tc, cur, val, move) {
      if (pending && pending.r === r) {
        var v = val;
        pending.values[c] = v === null ? null : v;
        pending.set[c] = true;
        grid.rows[r][c] = pending.values[c];
        grid.renderRow(r);
        if (move === 'post') { post(); return; }
        if (typeof move === 'number') nextCell(r, c, move);
        return;
      }
      var same = (val === null && cur == null) || (val !== null && cur != null && val === V.format(cur, grid.columns[c]));
      if (same) { if (typeof move === 'number') nextCell(r, c, move); return; }
      var sql = 'UPDATE ' + Q(db.name) + '.' + Q(table.name) + ' SET ' + Q(tc.name) + '=' + literalFor(val, tc) + whereFor(grid.rows[r]) + ';';
      var res = app.gui(sql, { title: 'Edit cell' });
      flashCells = res.ok ? [{ r: r, c: c }] : [];
      load({ selectRow: r, col: c, keepScroll: true });
      if (res.ok && typeof move === 'number') nextCell(r, c, move);
    }
    function setNull() {
      var f = grid.focus;
      if (!f || !table) return;
      var tc = table.columns[K.colIndex(table, grid.columns[f.c].name)];
      commitCell(f.r, f.c, tc, grid.rows[f.r][f.c], null);
    }

    /* ---------- insert / post / cancel ---------- */
    function insertRow() {
      if (!table) return;
      if (pending) { post(); return; }
      var values = table.columns.map(function (tc) { return tc.autoIncrement ? null : K.defaultValue(tc); });
      pending = { values: values, set: table.columns.map(function () { return false; }), r: grid.rows.length };
      grid.rows.push(values);
      var tbody = grid.wrap.querySelector('tbody');
      if (!tbody) { load(); }
      else {
        var tr = D.h('<table><tbody>' + grid.rowHTML(pending.r) + '</tbody></table>').querySelector('tr');
        tbody.appendChild(tr);
        var empty = grid.wrap.querySelector('.grid-empty'); if (empty) empty.remove();
        D.play(tr, 'is-enter');
      }
      grid.selectRows([pending.r]);
      grid.scrollToRow(pending.r);
      renderBar();
      var first = table.columns.findIndex(function (tc) { return !tc.autoIncrement; });
      setTimeout(function () { startEdit(pending.r, first < 0 ? 0 : first); }, 30);
    }
    function post() {
      if (!pending) return;
      var cols = [], vals = [];
      pending.set.forEach(function (isSet, i) {
        if (!isSet) return;
        var tc = table.columns[i];
        cols.push(Q(tc.name));
        vals.push(literalFor(pending.values[i] == null ? null : String(pending.values[i]), tc));
      });
      var sql = 'INSERT INTO ' + Q(db.name) + '.' + Q(table.name) + ' (' + cols.join(', ') + ') VALUES (' + vals.join(', ') + ');';
      if (!cols.length) sql = 'INSERT INTO ' + Q(db.name) + '.' + Q(table.name) + ' () VALUES ();';
      var res = app.gui(sql, { title: 'Insert row' });
      if (!res.ok) { renderBar(); return; }
      pending = null;
      load({ selectLast: !state().sort, keepScroll: true });
      if (state().sort) SOL.toast('Row added');
    }
    function cancel() {
      if (!pending) return;
      var tr = grid.tr(pending.r);
      pending = null;
      if (tr) { tr.classList.add('is-leaving'); setTimeout(function () { load({ keepScroll: true }); }, 180); }
      else load({ keepScroll: true });
    }

    /* ---------- delete ---------- */
    function deleteRows() {
      if (!table) return;
      var rows = grid.selected().filter(function (r) { return !pending || r !== pending.r; });
      if (!rows.length) { SOL.toast('Select the rows to delete first. Click a row, or use the boxes on the left.', 'info'); return; }
      SOL.dialog({
        title: 'Delete ' + rows.length + (rows.length === 1 ? ' row' : ' rows') + '?', icon: 'trash-2', tone: 'danger',
        body: '<p>' + (rows.length === 1 ? 'The selected row' : 'The ' + rows.length + ' selected rows') + ' will be deleted from <b>' + esc(db.name + '.' + table.name) + '</b>. This cannot be undone.</p>',
        buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Delete', value: 'ok', kind: 'danger', icon: 'trash-2' }]
      }).then(function (v) {
        if (v !== 'ok') return;
        var sql = rows.map(function (r) { return 'DELETE FROM ' + Q(db.name) + '.' + Q(table.name) + whereFor(grid.rows[r]) + ';'; }).join('\n');
        var res = app.gui(sql, { title: 'Delete rows' });
        if (res.ok) {
          rows.forEach(function (r) { var tr = grid.tr(r); if (tr) tr.classList.add('is-leaving'); });
          setTimeout(function () { load({ keepScroll: true }); }, D.reducedMotion() ? 0 : 200);
          SOL.toast(rows.length === 1 ? 'Row deleted' : rows.length + ' rows deleted');
        } else load({ keepScroll: true, keepSelection: true });
      });
    }

    function contextMenu(at, r, c) {
      if (!table) return;
      var v = r != null ? grid.rows[r][c] : null, col = c != null ? grid.columns[c] : null;
      var lit = v == null ? null : V.literal(v, col);
      var A = function (where) { return function () { var s = state(); s.where = where; s.quick = ''; showFilter = true; load(); }; };
      var items = [
        { label: 'Insert row', icon: 'plus', kbd: 'Ins', run: insertRow, disabled: !!pending },
        { label: 'Delete selected rows', icon: 'trash-2', kbd: 'Ctrl+Del', danger: true, run: deleteRows, disabled: !grid.selected().length }];
      if (r != null) {
        items.push('-', { label: 'Edit cell', icon: 'square-pen', kbd: 'F2', run: function () { startEdit(r, c); } },
          { label: 'Set NULL', icon: 'eraser', kbd: 'Ctrl+Shift+N', run: setNull, disabled: v == null },
          { label: 'Copy', icon: 'copy', kbd: 'Ctrl+C', run: function () { D.copyText(v == null ? '' : V.format(v, col)).then(function () { SOL.toast('Copied to the clipboard'); }); } },
          { label: 'Quick filter', icon: 'list-filter', sub: v == null ? [
            { label: Q(col.name) + ' IS NULL', run: A(Q(col.name) + ' IS NULL') },
            { label: Q(col.name) + ' IS NOT NULL', run: A(Q(col.name) + ' IS NOT NULL') }] : [
            { label: Q(col.name) + ' = ' + lit, run: A(Q(col.name) + ' = ' + lit) },
            { label: Q(col.name) + ' != ' + lit, run: A(Q(col.name) + ' != ' + lit) },
            { label: Q(col.name) + ' LIKE \'%' + V.format(v, col) + '%\'', run: A(Q(col.name) + ' LIKE ' + V.quoteStr('%' + V.format(v, col) + '%')) },
            { label: Q(col.name) + ' > ' + lit, run: A(Q(col.name) + ' > ' + lit) },
            { label: Q(col.name) + ' < ' + lit, run: A(Q(col.name) + ' < ' + lit) }] });
      }
      if (state().where) items.push({ label: 'Clear filter', icon: 'x', run: clearFilter });
      items.push('-', { label: 'Refresh', icon: 'refresh-cw', kbd: 'F5', run: function () { load({ keepScroll: true }); } });
      SOL.menu.open(items, at);
    }

    return {
      show: function () { load({ keepScroll: true }); },
      refresh: function () { load({ keepScroll: true, keepSelection: true }); },
      insertRow: insertRow, deleteRows: deleteRows,
      hasPending: function () { return !!pending; },
      lastSql: function () { return lastLoadSql; }
    };
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.dataTab = { mount: mount };
})(window.SOL = window.SOL || {});
