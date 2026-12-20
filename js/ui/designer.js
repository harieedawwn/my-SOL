/* My SOL Table tab (table designer), lessons 18-20:
 * columns grid (Name, Datatype, Length/Set, Unsigned, Allow NULL, Default, Comment),
 * indexes (PRIMARY, UNIQUE incl. several columns, KEY), foreign keys with
 * ON UPDATE / ON DELETE (NO ACTION by default), and the CREATE code.
 * Save turns the design into CREATE TABLE or ALTER TABLE, runs it and logs it. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc, V = SOL.values, K = SOL.catalog, Q = V.quoteIdent;
  var uid = 0;
  function nid() { return 'x' + (++uid); }
  var LEN_TYPES = { VARCHAR: '255', CHAR: '10', DECIMAL: '10,2' };
  var INT_TYPES = { INT: 1, TINYINT: 1, SMALLINT: 1, BIGINT: 1, MEDIUMINT: 1 };
  var NUM_TYPES = { INT: 1, TINYINT: 1, SMALLINT: 1, BIGINT: 1, MEDIUMINT: 1, DECIMAL: 1, FLOAT: 1, DOUBLE: 1, REAL: 1 };
  var ACTIONS = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL'];
  var COLLATIONS = ['utf8mb4_general_ci', 'utf8mb4_unicode_ci', 'utf8mb4_0900_ai_ci', 'utf8mb4_bin'];

  /* ---------- draft <-> table ---------- */
  function fromTable(db, t) {
    var byName = {};
    var cols = t.columns.map(function (c) {
      var def;
      if (c.autoIncrement) def = { kind: 'auto', text: '' };
      else if (c.def === undefined) def = c.notNull ? { kind: 'none', text: '' } : { kind: 'null', text: '' };
      else if (c.def.kind === 'null') def = { kind: 'null', text: '' };
      else if (c.def.kind === 'now') def = { kind: 'now', text: '' };
      else def = { kind: 'text', text: V.format(c.def.v, c.type.base === 'DECIMAL' ? { kind: 'dec', scale: c.type.scale } : null) };
      var col = { id: nid(), orig: c.name, name: c.name, type: V.designerName(c.type), len: V.designerLength(c.type), unsigned: !!c.type.unsigned && !c.type.zerofill, allowNull: !c.notNull, def: def, comment: c.comment || '' };
      byName[c.name.toLowerCase()] = col.id;
      return col;
    });
    return {
      isNew: false, db: db.name, origName: t.name, name: t.name, comment: t.comment || '', autoInc: String(t.autoInc || 1), collation: t.collation || db.collation || 'utf8mb4_general_ci',
      cols: cols,
      indexes: t.indexes.map(function (ix) { return { id: nid(), origName: ix.name, name: ix.name, kind: ix.kind, cols: ix.columns.map(function (n) { return byName[n.toLowerCase()]; }) }; }),
      fks: t.fks.map(function (f) { return { id: nid(), origName: f.name, name: f.name, cols: f.columns.map(function (n) { return byName[n.toLowerCase()]; }), refTable: f.refTable, refCols: f.refColumns.slice(), onUpdate: f.onUpdate, onDelete: f.onDelete }; })
    };
  }
  function newDraft(db) {
    return { isNew: true, db: db.name, origName: null, name: '', comment: '', autoInc: '1', collation: db.collation || 'utf8mb4_general_ci', cols: [], indexes: [], fks: [] };
  }
  function colById(d, id) { for (var i = 0; i < d.cols.length; i++) if (d.cols[i].id === id) return d.cols[i]; return null; }
  function colName(d, id) { var c = colById(d, id); return c ? c.name : '?'; }

  function typeSQL(c) {
    var t = c.type.toUpperCase(), s = t;
    var len = String(c.len || '').trim();
    if (len && t !== 'BOOLEAN' && t !== 'DATE' && t !== 'TIME' && t !== 'DATETIME' && t !== 'TEXT' && t !== 'YEAR' && t !== 'REAL') s += '(' + len + ')';
    if (c.unsigned && NUM_TYPES[t]) s += ' UNSIGNED';
    return s;
  }
  function defaultSQL(c) {
    switch (c.def.kind) {
      case 'auto': return ' AUTO_INCREMENT';
      case 'null': return c.allowNull ? ' DEFAULT NULL' : '';
      case 'now': return ' DEFAULT CURRENT_TIMESTAMP';
      case 'text': return ' DEFAULT ' + V.quoteStr(c.def.text);
    }
    return '';
  }
  function colSQL(c) {
    return Q(c.name) + ' ' + typeSQL(c) + (c.allowNull ? ' NULL' : ' NOT NULL') + defaultSQL(c) + (c.comment ? ' COMMENT ' + V.quoteStr(c.comment) : '');
  }
  function indexSQL(d, ix, add) {
    var cols = '(' + ix.cols.map(function (id) { return Q(colName(d, id)); }).join(', ') + ')';
    if (ix.kind === 'PRIMARY') return (add ? 'ADD ' : '') + 'PRIMARY KEY ' + cols;
    return (add ? 'ADD ' : '') + (ix.kind === 'UNIQUE' ? 'UNIQUE INDEX ' : 'INDEX ') + Q(ix.name) + ' ' + cols;
  }
  function fkSQL(d, f, add) {
    return (add ? 'ADD ' : '') + 'CONSTRAINT ' + Q(f.name) + ' FOREIGN KEY (' + f.cols.map(function (id) { return Q(colName(d, id)); }).join(', ') + ') REFERENCES ' + Q(f.refTable) +
      ' (' + f.refCols.map(Q).join(', ') + ') ON UPDATE ' + f.onUpdate + ' ON DELETE ' + f.onDelete;
  }
  function createSQL(d) {
    var lines = d.cols.map(colSQL)
      .concat(d.indexes.filter(function (ix) { return ix.cols.length; }).map(function (ix) { return indexSQL(d, ix, false); }))
      .concat(d.fks.filter(function (f) { return f.cols.length && f.refTable && f.refCols.length; }).map(function (f) { return fkSQL(d, f, false); }));
    var s = 'CREATE TABLE ' + Q(d.name || 'unnamed') + ' (\n\t' + lines.join(',\n\t') + '\n)';
    if (d.comment) s += '\nCOMMENT=' + V.quoteStr(d.comment);
    s += '\nCOLLATE=' + V.quoteStr(d.collation);
    if (+d.autoInc > 1) s += '\nAUTO_INCREMENT=' + (+d.autoInc);
    return s + '\n;';
  }
  function sig(o) { return JSON.stringify(o); }
  function alterSQL(base, d) {
    var parts = [];
    var baseCols = {}, cur = {};
    base.cols.forEach(function (c) { baseCols[c.id] = c; });
    d.cols.forEach(function (c) { cur[c.id] = c; });
    var ixSig = function (dd, ix) { return sig([ix.kind, ix.kind === 'PRIMARY' ? '' : ix.name, ix.cols]); };
    var fkSig = function (f) { return sig([f.name, f.cols, f.refTable.toLowerCase(), f.refCols.map(function (x) { return x.toLowerCase(); }), f.onUpdate, f.onDelete]); };
    var baseIx = {}, baseFk = {};
    base.indexes.forEach(function (ix) { baseIx[ix.id] = ix; });
    base.fks.forEach(function (f) { baseFk[f.id] = f; });
    var curIx = {}, curFk = {};
    d.indexes.forEach(function (ix) { curIx[ix.id] = ix; });
    d.fks.forEach(function (f) { curFk[f.id] = f; });

    if (d.comment !== base.comment) parts.push('COMMENT=' + V.quoteStr(d.comment));
    if (d.autoInc !== base.autoInc && /^\d+$/.test(d.autoInc)) parts.push('AUTO_INCREMENT=' + d.autoInc);
    if (d.collation !== base.collation) parts.push('COLLATE=' + V.quoteStr(d.collation));
    base.fks.forEach(function (f) { var n = curFk[f.id]; if (!n || fkSig(n) !== fkSig(f)) parts.push('DROP FOREIGN KEY ' + Q(f.origName)); });
    base.indexes.forEach(function (ix) { var n = curIx[ix.id]; if (!n || ixSig(d, n) !== ixSig(base, ix)) parts.push(ix.kind === 'PRIMARY' ? 'DROP PRIMARY KEY' : 'DROP INDEX ' + Q(ix.origName)); });
    base.cols.forEach(function (c) { if (!cur[c.id]) parts.push('DROP COLUMN ' + Q(c.orig)); });
    var baseOrder = base.cols.map(function (c) { return c.id; }).filter(function (id) { return cur[id]; });
    var prevBase = {};
    baseOrder.forEach(function (id, i) { prevBase[id] = i ? baseOrder[i - 1] : null; });
    var survivors = d.cols.filter(function (c) { return baseCols[c.id]; }).map(function (c) { return c.id; });
    var prevNew = {};
    survivors.forEach(function (id, i) { prevNew[id] = i ? survivors[i - 1] : null; });
    d.cols.forEach(function (c, i) {
      var pos = i ? ' AFTER ' + Q(d.cols[i - 1].name) : ' FIRST';
      if (!baseCols[c.id]) { parts.push('ADD COLUMN ' + colSQL(c) + pos); return; }
      var b = baseCols[c.id];
      var moved = prevBase[c.id] !== prevNew[c.id];
      if (colSQL(b) !== colSQL(c) || moved) parts.push('CHANGE COLUMN ' + Q(b.orig) + ' ' + colSQL(c) + pos);
    });
    d.indexes.forEach(function (ix) { if (!ix.cols.length) return; var b = baseIx[ix.id]; if (!b || ixSig(d, ix) !== ixSig(base, b)) parts.push(indexSQL(d, ix, true)); });
    d.fks.forEach(function (f) { if (!f.cols.length || !f.refTable || !f.refCols.length) return; var b = baseFk[f.id]; if (!b || fkSig(f) !== fkSig(b)) parts.push(fkSQL(d, f, true)); });
    if (d.name !== base.name) parts.push('RENAME TO ' + Q(d.name));
    if (!parts.length) return null;
    return 'ALTER TABLE ' + Q(base.origName) + '\n\t' + parts.join(',\n\t') + ';';
  }

  /* ---------- the view ---------- */
  function mount(app, el) {
    var draft = null, base = null, sub = SOL.device.isCompact() ? 'columns' : 'basic', selCols = new Set(), anchor = null, focusAfter = null, enterIds = new Set();
    el.innerHTML = '<div class="designer">' +
      '<div class="designer__top"><div class="designer__subtabs"><div class="seg-scroll"><div class="seg" role="tablist"></div></div><span class="compact-only designer__quick"><button class="tool" type="button" data-d="discard" data-tip="Discard changes" aria-label="Discard changes">' + SOL.icon('undo-2', 17) + '</button><button class="btn btn--sm btn--primary" type="button" data-d="save">' + SOL.icon('save', 15) + 'Save</button></span></div><div class="designer__sub"></div></div>' +
      '<div class="designer__cols-bar"></div>' +
      '<div class="grid-wrap" style="min-height:0"><table class="dgrid"><thead></thead><tbody></tbody></table></div>' +
      '<div class="designer__foot"><span class="msg"></span><button class="btn" type="button" data-d="discard">Discard</button><button class="btn btn--primary" type="button" data-d="save">' + SOL.icon('save', 16) + 'Save</button></div></div>';
    var seg = el.querySelector('.seg'), subEl = el.querySelector('.designer__sub'), bar = el.querySelector('.designer__cols-bar');
    var thead = el.querySelector('thead'), tbody = el.querySelector('tbody'), gridWrap = el.querySelector('.grid-wrap');
    var msg = el.querySelector('.msg'), saveBtns = el.querySelectorAll('[data-d="save"]'), discardBtns = el.querySelectorAll('[data-d="discard"]');

    function load(force) {
      var cat = app.engine.cat;
      var db = app.sel.db ? cat.findDb(app.sel.db) : null;
      if (!db) { draft = null; renderAll(); return; }
      if (app.sel.newTable) {
        if (force || !draft || !draft.isNew || draft.db !== db.name) { draft = newDraft(db); base = JSON.parse(JSON.stringify(draft)); selCols = new Set(); sub = 'basic'; }
      } else {
        var t = app.sel.table ? db.tables[app.sel.table.toLowerCase()] : null;
        if (!t) { draft = null; renderAll(); return; }
        if (force || !draft || draft.isNew || draft.origName.toLowerCase() !== t.name.toLowerCase() || draft.db !== db.name) {
          draft = fromTable(db, t); base = JSON.parse(JSON.stringify(draft)); selCols = new Set();
          if (SOL.device.isCompact() && sub === 'basic') sub = 'columns';
        }
      }
      renderAll();
    }
    function dirty() { return !!draft && sig(draft) !== sig(base); }

    function renderAll() { renderSeg(); renderSub(); renderBar(); renderCols(); renderFoot(); }
    function renderSeg() {
      if (!draft) { seg.innerHTML = ''; return; }
      var compact = SOL.device.isCompact();
      if (!compact && sub === 'columns') sub = 'basic';
      var tabs = (compact ? [['columns', 'Columns', draft.cols.length]] : []).concat([['basic', 'Basic'], ['options', 'Options'], ['indexes', 'Indexes', draft.indexes.length], ['fks', 'Foreign keys', draft.fks.length], ['code', 'CREATE code']]);
      el.firstChild.classList.toggle('sub-columns', compact && sub === 'columns');
      seg.innerHTML = tabs.map(function (t) { return '<button type="button" role="tab" data-sub="' + t[0] + '" aria-selected="' + (sub === t[0]) + '">' + t[1] + (t[2] != null ? ' <span class="count">' + t[2] + '</span>' : '') + '</button>'; }).join('');
    }
    function renderSub(animate) {
      if (!draft) { subEl.innerHTML = '<div class="grid-empty"><strong>No table selected</strong><span>Pick a table in the tree, or create a new one.</span></div>'; return; }
      var h = '';
      if (sub === 'basic') {
        h = '<div class="basic"><label class="field"><span>Name</span><input class="input" data-f="name" value="' + esc(draft.name) + '" placeholder="e.g. casi…" spellcheck="false" autocapitalize="off" autocomplete="off"' + (draft.isNew ? ' autofocus' : '') + '></label>' +
          '<label class="field"><span>Comment</span><input class="input" data-f="comment" value="' + esc(draft.comment) + '" placeholder="Optional…" autocomplete="off"></label></div>';
      } else if (sub === 'options') {
        h = '<div class="basic"><label class="field"><span>Auto increment</span><input class="input" data-f="autoInc" inputmode="numeric" value="' + esc(draft.autoInc) + '"></label>' +
          '<label class="field"><span>Default collation</span><select class="select" data-f="collation">' + COLLATIONS.map(function (c) { return '<option' + (c === draft.collation ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label>' +
          '<label class="field"><span>Engine</span><select class="select" disabled><option>InnoDB</option></select></label></div>';
      } else if (sub === 'indexes') {
        h = '<div class="ilist">' + (draft.indexes.length ? draft.indexes.map(indexRow).join('') : '<div class="sub-empty">This table has no indexes yet.</div>') + '</div>' +
          '<div class="sub-actions"><button class="btn btn--sm" type="button" data-d="addIndex">' + SOL.icon('plus', 15) + 'Add index</button></div>';
      } else if (sub === 'fks') {
        var tables = app.engine.cat.listTables(app.engine.cat.findDb(draft.db));
        h = draft.fks.length ? '<div class="fscroll"><div><div class="fhead"><span>Key name</span><span>Column</span><span>Reference table</span><span>Foreign column</span><span>On UPDATE</span><span>On DELETE</span><span style="width:32px"></span></div><div class="ilist">' +
          draft.fks.map(function (f) { return fkRow(f, tables); }).join('') + '</div></div></div>' : '<div class="sub-empty">This table has no foreign keys yet.</div>';
        h += '<div class="sub-actions"><button class="btn btn--sm" type="button" data-d="addFk">' + SOL.icon('plus', 15) + 'Add foreign key</button></div>';
      } else if (sub === 'columns') {
        h = '';
      } else if (sub === 'code') {
        h = '<pre class="code">' + SOL.highlight.html(createSQL(draft)) + '</pre>';
      }
      subEl.innerHTML = h;
      if (animate) D.play(subEl, 'is-entering');
      enterIds.clear();
    }
    function keyIcon(kind) {
      var cls = kind === 'PRIMARY' ? 'k-pk' : kind === 'UNIQUE' ? 'k-uq' : kind === 'FK' ? 'k-fk' : 'k-ix';
      return '<span class="' + cls + '" title="' + (kind === 'PRIMARY' ? 'Primary key' : kind === 'UNIQUE' ? 'Unique index' : kind === 'FK' ? 'Foreign key' : 'Index') + '">' + SOL.icon(kind === 'FK' ? 'link' : 'key-round', 14) + '</span>';
    }
    function indexRow(ix) {
      var avail = draft.cols.filter(function (c) { return ix.cols.indexOf(c.id) < 0; });
      return '<div class="irow' + (enterIds.has(ix.id) ? ' is-enter' : '') + '" data-ix="' + ix.id + '">' + keyIcon(ix.kind) +
        '<select class="select" data-ixf="kind" aria-label="Index type">' + ['PRIMARY', 'UNIQUE', 'KEY'].map(function (k) { return '<option' + (k === ix.kind ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select>' +
        '<input class="input" data-ixf="name" aria-label="Index name" value="' + esc(ix.kind === 'PRIMARY' ? 'PRIMARY' : ix.name) + '"' + (ix.kind === 'PRIMARY' ? ' disabled' : '') + ' spellcheck="false" autocomplete="off">' +
        '<div class="chips">' + ix.cols.map(function (id) { return '<span class="chip">' + esc(colName(draft, id)) + '<button type="button" data-ixrm="' + id + '" aria-label="Remove column">' + SOL.icon('x', 12) + '</button></span>'; }).join('') +
        (avail.length ? '<select class="select" data-ixadd aria-label="Add column to index"><option value="">Add column…</option>' + avail.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('') + '</select>' : '') + '</div>' +
        '<button class="tool" type="button" data-d="rmIndex" data-tip="Remove index" aria-label="Remove index">' + SOL.icon('trash-2', 16) + '</button></div>';
    }
    function fkRow(f, tables) {
      var refT = tables.filter(function (t) { return t.name.toLowerCase() === (f.refTable || '').toLowerCase(); })[0];
      var refCols = refT ? refT.columns.map(function (c) { return c.name; }) : [];
      if (draft.name && (f.refTable || '').toLowerCase() === draft.name.toLowerCase()) refCols = draft.cols.map(function (c) { return c.name; });
      var opt = function (list, cur, blank) { return (blank ? '<option value="">' + blank + '</option>' : '') + list.map(function (x) { return '<option' + (String(x).toLowerCase() === String(cur || '').toLowerCase() ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join(''); };
      var tnames = tables.map(function (t) { return t.name; });
      if (draft.isNew && draft.name && tnames.indexOf(draft.name) < 0) tnames.push(draft.name);
      return '<div class="frow' + (enterIds.has(f.id) ? ' is-enter' : '') + '" data-fk="' + f.id + '">' +
        '<input class="input" data-fkf="name" value="' + esc(f.name) + '" aria-label="Key name" spellcheck="false" autocomplete="off">' +
        '<select class="select" data-fkf="col" aria-label="Column"><option value="">Choose…</option>' + draft.cols.map(function (c) { return '<option value="' + c.id + '"' + (f.cols[0] === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>' +
        '<select class="select" data-fkf="refTable" aria-label="Reference table">' + opt(tnames, f.refTable, 'Choose…') + '</select>' +
        '<select class="select" data-fkf="refCol" aria-label="Foreign column">' + opt(refCols, f.refCols[0], 'Choose…') + '</select>' +
        '<select class="select" data-fkf="onUpdate" aria-label="On UPDATE">' + opt(ACTIONS, f.onUpdate) + '</select>' +
        '<select class="select" data-fkf="onDelete" aria-label="On DELETE">' + opt(ACTIONS, f.onDelete) + '</select>' +
        '<button class="tool" type="button" data-d="rmFk" data-tip="Remove foreign key" aria-label="Remove foreign key">' + SOL.icon('trash-2', 16) + '</button></div>';
    }
    function renderBar() {
      if (!draft) { bar.innerHTML = ''; return; }
      var one = selCols.size === 1, any = selCols.size > 0;
      bar.innerHTML = '<div class="bar__title wide-only">Columns <small>' + draft.cols.length + '</small></div>' +
        '<button class="btn btn--sm" type="button" data-d="addCol" data-tip="Add column" data-key="Ctrl+Ins">' + SOL.icon('plus', 15) + '<span class="wide-only">Add</span></button>' +
        '<button class="tool" type="button" data-d="rmCol" data-tip="Remove column" data-key="Ctrl+Del"' + (any ? '' : ' disabled') + ' aria-label="Remove column">' + SOL.icon('minus', 17) + '</button>' +
        '<button class="tool" type="button" data-d="up" data-tip="Move up"' + (one ? '' : ' disabled') + ' aria-label="Move up">' + SOL.icon('arrow-up', 17) + '</button>' +
        '<button class="tool" type="button" data-d="down" data-tip="Move down"' + (one ? '' : ' disabled') + ' aria-label="Move down">' + SOL.icon('arrow-down', 17) + '</button>' +
        '<span class="bar__spacer"></span>' +
        '<button class="btn btn--sm" type="button" data-d="indexMenu"' + (any ? '' : ' disabled') + ' aria-haspopup="menu">' + SOL.icon('key-round', 15) + 'Create new index' + SOL.icon('chevron-down', 14) + '</button>';
    }
    function keysOf(c) {
      var out = '';
      draft.indexes.forEach(function (ix) { if (ix.cols.indexOf(c.id) >= 0) out += keyIcon(ix.kind); });
      draft.fks.forEach(function (f) { if (f.cols.indexOf(c.id) >= 0) out += keyIcon('FK'); });
      return out;
    }
    function defLabel(c) {
      switch (c.def.kind) {
        case 'auto': return '<span class="defbtn-in is-auto">AUTO_INCREMENT</span>';
        case 'null': return c.allowNull ? '<span>NULL</span>' : '<span class="muted">No default</span>';
        case 'now': return '<span>CURRENT_TIMESTAMP</span>';
        case 'text': return '<span>\'' + esc(c.def.text) + '\'</span>';
      }
      return '<span class="muted">No default</span>';
    }
    function renderCols() {
      if (!draft) { thead.innerHTML = ''; tbody.innerHTML = ''; return; }
      thead.innerHTML = '<tr><th>#</th><th>Name</th><th>Datatype</th><th>Length/Set</th><th>Unsigned</th><th>Allow NULL</th><th>Default</th><th>Comment</th></tr>';
      if (!draft.cols.length) {
        tbody.innerHTML = '<tr><td colspan="8"><div class="grid-empty"><strong>No columns yet</strong><span>A table needs at least one column. Start with the key, for example idCasi INT.</span><button class="btn btn--primary btn--sm" type="button" data-d="addCol">' + SOL.icon('plus', 15) + 'Add column</button></div></td></tr>';
        return;
      }
      tbody.innerHTML = draft.cols.map(function (c, i) {
        var types = V.DESIGNER_TYPES.slice();
        if (types.indexOf(c.type) < 0) types.unshift(c.type);
        var isNum = NUM_TYPES[c.type];
        return '<tr data-col="' + c.id + '" class="' + (selCols.has(c.id) ? 'is-sel' : '') + (enterIds.has(c.id) ? ' is-enter' : '') + '">' +
          '<td class="idx" data-pick="' + c.id + '"><span class="idx-in">' + (i + 1) + '<span class="keyicons">' + keysOf(c) + '</span></span></td>' +
          '<td class="w-name"><input class="cell" data-cf="name" value="' + esc(c.name) + '" aria-label="Column name" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="column_name…"></td>' +
          '<td class="w-type"><select class="cell select" data-cf="type" aria-label="Datatype">' + types.map(function (t) { return '<option' + (t === c.type ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></td>' +
          '<td class="w-len"><input class="cell" data-cf="len" value="' + esc(c.len) + '" aria-label="Length" spellcheck="false" autocomplete="off" inputmode="text"></td>' +
          '<td class="c"><label class="check"><input type="checkbox" data-cf="unsigned"' + (c.unsigned ? ' checked' : '') + (isNum ? '' : ' disabled') + ' aria-label="Unsigned"></label></td>' +
          '<td class="c"><label class="check"><input type="checkbox" data-cf="allowNull"' + (c.allowNull ? ' checked' : '') + ' aria-label="Allow NULL"></label></td>' +
          '<td class="w-def"><button type="button" class="defbtn' + (c.def.kind === 'auto' ? ' is-auto' : '') + '" data-def="' + c.id + '">' + defLabel(c) + '</button></td>' +
          '<td class="w-cmt"><input class="cell" data-cf="comment" value="' + esc(c.comment) + '" aria-label="Comment" autocomplete="off"></td></tr>';
      }).join('');
      if (focusAfter) {
        var inp = tbody.querySelector('tr[data-col="' + focusAfter + '"] [data-cf="name"]');
        focusAfter = null;
        if (inp) { inp.focus(); inp.select(); }
      }
      enterIds.clear();
    }
    function renderFoot() {
      var isDirty = dirty();
      var setDis = function (list, v) { Array.prototype.forEach.call(list, function (b) { b.disabled = v; }); };
      if (!draft) { msg.textContent = ''; setDis(saveBtns, true); setDis(discardBtns, true); return; }
      msg.className = 'msg' + (isDirty ? ' is-dirty' : '');
      msg.textContent = draft.isNew ? 'New table in ' + draft.db : isDirty ? 'Unsaved changes in ' + draft.origName : draft.db + '.' + draft.origName;
      setDis(saveBtns, !isDirty && !draft.isNew);
      setDis(discardBtns, !isDirty);
      app.markDesignerDirty(isDirty);
    }
    function changed(opts) {
      opts = opts || {};
      if (opts.cols) renderCols();
      if (opts.bar) renderBar();
      if (opts.seg) renderSeg();
      if (opts.sub || sub === 'code') renderSub();
      renderFoot();
    }

    /* ---------- events ---------- */
    seg.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; sub = b.dataset.sub; renderSeg(); renderSub(true); });
    el.addEventListener('input', function (e) {
      var t = e.target;
      if (!draft) return;
      if (t.dataset.f) { draft[t.dataset.f] = t.value; changed(); return; }
      if (t.dataset.cf && (t.dataset.cf === 'name' || t.dataset.cf === 'len' || t.dataset.cf === 'comment')) {
        var c = colById(draft, t.closest('tr').dataset.col);
        c[t.dataset.cf] = t.value;
        changed({ sub: t.dataset.cf === 'name' && (sub === 'indexes' || sub === 'fks') });
        return;
      }
      if (t.dataset.ixf === 'name') { var ix = draft.indexes.filter(function (x) { return x.id === t.closest('.irow').dataset.ix; })[0]; ix.name = t.value; changed(); return; }
      if (t.dataset.fkf === 'name') { var f = draft.fks.filter(function (x) { return x.id === t.closest('.frow').dataset.fk; })[0]; f.name = t.value; changed(); }
    });
    el.addEventListener('change', function (e) {
      var t = e.target;
      if (!draft) return;
      if (t.dataset.f === 'collation') { draft.collation = t.value; changed(); return; }
      if (t.dataset.cf === 'type') {
        var c = colById(draft, t.closest('tr').dataset.col);
        var old = c.type; c.type = t.value;
        if (LEN_TYPES[c.type] && (!c.len || !LEN_TYPES[old])) c.len = LEN_TYPES[c.type];
        if (!LEN_TYPES[c.type]) c.len = '';
        if (!NUM_TYPES[c.type]) c.unsigned = false;
        if (c.def.kind === 'auto' && !INT_TYPES[c.type]) c.def = { kind: 'none', text: '' };
        if (c.def.kind === 'now' && c.type !== 'DATETIME') c.def = { kind: c.allowNull ? 'null' : 'none', text: '' };
        changed({ cols: true });
        return;
      }
      if (t.dataset.cf === 'unsigned' || t.dataset.cf === 'allowNull') {
        var cc = colById(draft, t.closest('tr').dataset.col);
        cc[t.dataset.cf] = t.checked;
        if (t.dataset.cf === 'allowNull') {
          if (t.checked && cc.def.kind === 'none') cc.def = { kind: 'null', text: '' };
          if (!t.checked && cc.def.kind === 'null') cc.def = { kind: 'none', text: '' };
        }
        changed({ cols: true });
        return;
      }
      var irow = t.closest('.irow');
      if (irow) {
        var ix = draft.indexes.filter(function (x) { return x.id === irow.dataset.ix; })[0];
        if (t.dataset.ixf === 'kind') {
          if (t.value === 'PRIMARY' && draft.indexes.some(function (x) { return x !== ix && x.kind === 'PRIMARY'; })) { SOL.toast('This table already has a PRIMARY KEY', 'error'); t.value = ix.kind; return; }
          ix.kind = t.value;
          if (ix.kind !== 'PRIMARY' && (!ix.name || ix.name === 'PRIMARY')) ix.name = ix.cols.length ? colName(draft, ix.cols[0]) : 'index';
          if (ix.kind === 'PRIMARY') ix.cols.forEach(function (id) { var col = colById(draft, id); if (col) { col.allowNull = false; if (col.def.kind === 'null') col.def = { kind: 'none', text: '' }; } });
        }
        if (t.hasAttribute('data-ixadd') && t.value) {
          ix.cols.push(t.value);
          if (ix.kind === 'PRIMARY') { var pc = colById(draft, t.value); pc.allowNull = false; if (pc.def.kind === 'null') pc.def = { kind: 'none', text: '' }; }
          if (ix.kind !== 'PRIMARY' && ix.cols.length === 1) ix.name = colName(draft, t.value);
        }
        changed({ sub: true, cols: true, seg: true });
        return;
      }
      var frow = t.closest('.frow');
      if (frow) {
        var f = draft.fks.filter(function (x) { return x.id === frow.dataset.fk; })[0];
        if (t.dataset.fkf === 'col') f.cols = t.value ? [t.value] : [];
        if (t.dataset.fkf === 'refTable') {
          f.refTable = t.value;
          var rt = app.engine.cat.findDb(draft.db).tables[(t.value || '').toLowerCase()];
          var pk = rt ? (K.primaryKey(rt) || {}).columns : null;
          f.refCols = pk && pk.length ? [pk[0]] : [];
          if (!f.name || /^FK_/.test(f.name)) f.name = 'FK_' + (draft.name || 'table') + '_' + t.value;
        }
        if (t.dataset.fkf === 'refCol') f.refCols = t.value ? [t.value] : [];
        if (t.dataset.fkf === 'onUpdate') f.onUpdate = t.value;
        if (t.dataset.fkf === 'onDelete') f.onDelete = t.value;
        changed({ sub: true, cols: true });
      }
    });
    el.addEventListener('click', function (e) {
      if (!draft && !e.target.closest('[data-d]')) return;
      var rm = e.target.closest('[data-ixrm]');
      if (rm) {
        var ix = draft.indexes.filter(function (x) { return x.id === rm.closest('.irow').dataset.ix; })[0];
        ix.cols = ix.cols.filter(function (id) { return id !== rm.dataset.ixrm; });
        changed({ sub: true, cols: true });
        return;
      }
      var pick = e.target.closest('[data-pick]');
      if (pick) { pickRow(pick.dataset.pick, e); return; }
      var defb = e.target.closest('[data-def]');
      if (defb) { openDefault(defb); return; }
      var b = e.target.closest('[data-d]');
      if (!b || b.disabled) return;
      var act = b.dataset.d;
      if (act === 'save') save();
      else if (act === 'discard') discard();
      else if (act === 'addCol') addCol();
      else if (act === 'rmCol') removeCols();
      else if (act === 'up') move(-1);
      else if (act === 'down') move(1);
      else if (act === 'indexMenu') SOL.menu.open(indexMenuItems(), b);
      else if (act === 'addIndex') SOL.menu.open([{ label: 'PRIMARY', icon: 'key-round', run: function () { createIndex('PRIMARY', []); } }, { label: 'UNIQUE', icon: 'key-round', run: function () { createIndex('UNIQUE', []); } }, { label: 'KEY', icon: 'key-round', run: function () { createIndex('KEY', []); } }], b);
      else if (act === 'rmIndex') { var id = b.closest('.irow').dataset.ix; draft.indexes = draft.indexes.filter(function (x) { return x.id !== id; }); changed({ sub: true, cols: true, seg: true }); }
      else if (act === 'addFk') addFk();
      else if (act === 'rmFk') { var fid = b.closest('.frow').dataset.fk; draft.fks = draft.fks.filter(function (x) { return x.id !== fid; }); changed({ sub: true, cols: true, seg: true }); }
    });
    tbody.addEventListener('focusin', function (e) {
      var tr = e.target.closest('tr[data-col]');
      if (tr && !selCols.has(tr.dataset.col)) { selCols = new Set([tr.dataset.col]); anchor = tr.dataset.col; paintSel(); }
    });
    tbody.addEventListener('contextmenu', function (e) {
      var tr = e.target.closest('tr[data-col]');
      if (!tr) return;
      e.preventDefault();
      colMenu(tr, { x: e.clientX, y: e.clientY });
    });
    D.longPress(tbody, 'td.idx', function (e, td) { colMenu(td.parentNode, { x: e.clientX, y: e.clientY }); });
    el.addEventListener('keydown', function (e) {
      if (!draft) return;
      var mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === 'Insert') { e.preventDefault(); addCol(); }
      else if (mod && e.key === 'Delete' && selCols.size && e.target.closest('tbody')) { e.preventDefault(); removeCols(); }
    });

    function pickRow(id, e) {
      if (e && (e.ctrlKey || e.metaKey)) { if (selCols.has(id)) selCols.delete(id); else selCols.add(id); anchor = id; }
      else if (e && e.shiftKey && anchor) {
        var ids = draft.cols.map(function (c) { return c.id; }), a = ids.indexOf(anchor), b = ids.indexOf(id);
        selCols = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
      } else if (SOL.device.isTouch() && selCols.has(id) && selCols.size >= 1) {
        /* on touch, tapping the number toggles, so several columns can be picked for one index */
        selCols.delete(id);
      } else if (SOL.device.isTouch()) { selCols.add(id); anchor = id; }
      else { selCols = new Set([id]); anchor = id; }
      paintSel();
    }
    function paintSel() {
      D.$$('tr[data-col]', tbody).forEach(function (tr) { tr.classList.toggle('is-sel', selCols.has(tr.dataset.col)); });
      renderBar();
    }
    function selectedIds() { return draft.cols.filter(function (c) { return selCols.has(c.id); }).map(function (c) { return c.id; }); }
    function indexMenuItems() {
      var ids = selectedIds();
      var addTo = draft.indexes.map(function (ix) {
        return { label: (ix.kind === 'PRIMARY' ? 'PRIMARY KEY' : ix.kind + ' ' + ix.name) + ' (' + ix.cols.map(function (id) { return colName(draft, id); }).join(', ') + ')', icon: 'key-round',
          run: function () { ids.forEach(function (id) { if (ix.cols.indexOf(id) < 0) ix.cols.push(id); }); changed({ sub: true, cols: true }); } };
      });
      return [{ header: ids.length > 1 ? ids.length + ' columns selected' : colName(draft, ids[0]) },
        { label: 'PRIMARY', icon: 'key-round', run: function () { createIndex('PRIMARY', ids); }, disabled: draft.indexes.some(function (x) { return x.kind === 'PRIMARY'; }) },
        { label: 'UNIQUE', icon: 'key-round', run: function () { createIndex('UNIQUE', ids); } },
        { label: 'KEY', icon: 'key-round', run: function () { createIndex('KEY', ids); } }]
        .concat(addTo.length ? ['-', { label: 'Add to index', icon: 'list-plus', sub: addTo }] : []);
    }
    function colMenu(tr, at) {
      var id = tr.dataset.col;
      if (!selCols.has(id)) { selCols = new Set([id]); anchor = id; paintSel(); }
      SOL.menu.open([{ label: 'Create new index', icon: 'key-round', sub: indexMenuItems().slice(1, 4) }]
        .concat(draft.indexes.length ? [{ label: 'Add to index', icon: 'list-plus', sub: indexMenuItems().slice(-1)[0].sub || [] }] : [])
        .concat(['-', { label: 'Add column', icon: 'plus', kbd: 'Ctrl+Ins', run: addCol }, { label: 'Remove column', icon: 'minus', kbd: 'Ctrl+Del', danger: true, run: removeCols },
          { label: 'Move up', icon: 'arrow-up', run: function () { move(-1); }, disabled: selCols.size !== 1 }, { label: 'Move down', icon: 'arrow-down', run: function () { move(1); }, disabled: selCols.size !== 1 }]), at);
    }
    function createIndex(kind, ids) {
      if (kind === 'PRIMARY' && draft.indexes.some(function (x) { return x.kind === 'PRIMARY'; })) { SOL.toast('This table already has a PRIMARY KEY', 'error'); return; }
      var name = kind === 'PRIMARY' ? 'PRIMARY' : (ids.length ? colName(draft, ids[0]) : (kind === 'UNIQUE' ? 'unique' : 'index'));
      var n = 2, baseName = name;
      while (kind !== 'PRIMARY' && draft.indexes.some(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })) name = baseName + '_' + (n++);
      var ix = { id: nid(), origName: null, name: name, kind: kind, cols: ids.slice() };
      if (kind === 'PRIMARY') { ids.forEach(function (id) { var c = colById(draft, id); c.allowNull = false; if (c.def.kind === 'null') c.def = { kind: 'none', text: '' }; }); draft.indexes.unshift(ix); }
      else draft.indexes.push(ix);
      enterIds.add(ix.id);
      sub = 'indexes';
      changed({ sub: true, cols: true, seg: true });
      D.play(subEl, 'is-entering');
    }
    function addCol() {
      var after = selectedIds().slice(-1)[0];
      var pos = after ? draft.cols.findIndex(function (c) { return c.id === after; }) + 1 : draft.cols.length;
      var first = !draft.cols.length;
      var c = { id: nid(), orig: null, name: first && draft.name ? 'id' + draft.name.charAt(0).toUpperCase() + draft.name.slice(1) : 'column' + (draft.cols.length + 1), type: 'INT', len: '', unsigned: false, allowNull: !first, def: first ? { kind: 'none', text: '' } : { kind: 'null', text: '' }, comment: '' };
      if (!first) { c.type = 'VARCHAR'; c.len = '255'; }
      draft.cols.splice(pos, 0, c);
      selCols = new Set([c.id]); anchor = c.id;
      enterIds.add(c.id);
      focusAfter = c.id;
      changed({ cols: true, bar: true });
      var tr = tbody.querySelector('tr[data-col="' + c.id + '"]');
      if (tr) tr.scrollIntoView({ block: 'nearest' });
    }
    function removeCols() {
      var ids = selectedIds();
      if (!ids.length) return;
      draft.cols = draft.cols.filter(function (c) { return ids.indexOf(c.id) < 0; });
      draft.indexes.forEach(function (ix) { ix.cols = ix.cols.filter(function (id) { return ids.indexOf(id) < 0; }); });
      draft.indexes = draft.indexes.filter(function (ix) { return ix.cols.length || !ix.origName; });
      draft.fks = draft.fks.filter(function (f) { return !f.cols.some(function (id) { return ids.indexOf(id) >= 0; }); });
      selCols = new Set();
      changed({ cols: true, bar: true, sub: true, seg: true });
    }
    function move(d) {
      var ids = selectedIds();
      if (ids.length !== 1) return;
      var i = draft.cols.findIndex(function (c) { return c.id === ids[0]; }), j = i + d;
      if (j < 0 || j >= draft.cols.length) return;
      var c = draft.cols.splice(i, 1)[0];
      draft.cols.splice(j, 0, c);
      changed({ cols: true });
    }
    function addFk() {
      var db = app.engine.cat.findDb(draft.db);
      var other = app.engine.cat.listTables(db).filter(function (t) { return t.name.toLowerCase() !== (draft.origName || '').toLowerCase(); });
      var col = selectedIds()[0] || null;
      var f = { id: nid(), origName: null, name: 'FK_' + (draft.name || 'table') + (other[0] ? '_' + other[0].name : ''), cols: col ? [col] : [], refTable: other[0] ? other[0].name : '', refCols: [], onUpdate: 'NO ACTION', onDelete: 'NO ACTION' };
      if (other[0]) { var pk = K.primaryKey(other[0]); f.refCols = pk ? [pk.columns[0]] : []; }
      var n = 2, b = f.name;
      while (draft.fks.some(function (x) { return x.name.toLowerCase() === f.name.toLowerCase(); })) f.name = b + '_' + (n++);
      draft.fks.push(f);
      enterIds.add(f.id);
      sub = 'fks';
      changed({ sub: true, seg: true, cols: true });
    }
    function openDefault(btn) {
      var c = colById(draft, btn.dataset.def);
      var canAuto = !!INT_TYPES[c.type], canNow = c.type === 'DATETIME';
      var form = D.h('<div>' +
        opt('none', 'No default value') +
        opt('text', 'Custom text') + '<input class="input" data-deftext value="' + esc(c.def.kind === 'text' ? c.def.text : '') + '" placeholder="Value…" autocomplete="off">' +
        opt('null', 'NULL', !c.allowNull) + opt('now', 'CURRENT_TIMESTAMP', !canNow) + opt('auto', 'AUTO_INCREMENT', !canAuto) +
        '<div class="pop__actions"><button class="btn btn--sm btn--primary" type="button" data-ok>Done</button></div></div>');
      function opt(k, label, disabled) {
        return '<label class="opt' + (disabled ? ' is-disabled' : '') + '"><input type="radio" name="defk" value="' + k + '"' + (c.def.kind === k ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' + label + '</label>';
      }
      var text = form.querySelector('[data-deftext]');
      function apply() {
        var k = (form.querySelector('input[name=defk]:checked') || {}).value || 'none';
        c.def = { kind: k, text: k === 'text' ? text.value : '' };
        if (k === 'auto') {
          draft.cols.forEach(function (o) { if (o !== c && o.def.kind === 'auto') o.def = { kind: o.allowNull ? 'null' : 'none', text: '' }; });
          c.allowNull = false;
        }
        changed({ cols: true });
      }
      text.addEventListener('focus', function () { form.querySelector('input[value=text]').checked = true; });
      text.addEventListener('input', function () { form.querySelector('input[value=text]').checked = true; });
      form.addEventListener('change', function (e) { if (e.target.name === 'defk' && e.target.value === 'text') text.focus(); });
      form.querySelector('[data-ok]').addEventListener('click', function () { SOL.popover.close(true); });
      text.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); SOL.popover.close(true); } });
      SOL.popover.open(form, btn, function (commit) { if (commit !== false) apply(); });
      if (c.def.kind === 'text') setTimeout(function () { text.focus(); text.select(); }, 30);
    }

    function validate() {
      if (!draft.name.trim()) return 'Give the table a name first (Basic, Name).';
      if (!draft.cols.length) return 'Add at least one column before saving.';
      var seen = {};
      for (var i = 0; i < draft.cols.length; i++) {
        var n = draft.cols[i].name.trim();
        if (!n) return 'Column ' + (i + 1) + ' has no name.';
        if (seen[n.toLowerCase()]) return 'Two columns are called ' + n + '.';
        seen[n.toLowerCase()] = 1;
      }
      for (var j = 0; j < draft.fks.length; j++) {
        var f = draft.fks[j];
        if (!f.cols.length || !f.refTable || !f.refCols.length) return 'Foreign key ' + f.name + ' needs a column, a reference table and a foreign column.';
      }
      return null;
    }
    function save() {
      if (!draft) return;
      var problem = validate();
      if (problem) { SOL.toast(problem, 'error', 4200); if (/name first/.test(problem)) { sub = 'basic'; renderSeg(); renderSub(); var n = subEl.querySelector('[data-f=name]'); if (n) n.focus(); } return; }
      draft.cols.forEach(function (c) { c.name = c.name.trim(); });
      draft.name = draft.name.trim();
      var sql = draft.isNew ? createSQL(draft) : alterSQL(base, draft);
      if (!sql) { renderFoot(); return; }
      var res = app.gui(sql, { title: draft.isNew ? 'Create table' : 'Alter table' });
      if (!res.ok) return;
      var name = draft.name, wasNew = draft.isNew;
      app.sel.newTable = false;
      draft = null;
      app.selectTable(app.sel.db, name, { stay: true, silent: true });
      load(true);
      SOL.toast(wasNew ? 'Table ' + name + ' created' : 'Table ' + name + ' saved');
      SOL.ui.tree.flash(app.sel.db, name);
    }
    function discard() {
      if (!draft) return;
      draft = JSON.parse(JSON.stringify(base));
      selCols = new Set();
      renderAll();
    }

    SOL.device.onChange(function (changed) { if (changed && draft) { if (SOL.device.isCompact() && sub === 'basic' && !draft.isNew) sub = 'columns'; renderSeg(); renderSub(); } });
    return {
      show: function () { load(false); },
      refresh: function (force) { if (!dirty() || force) load(true); else load(false); },
      isDirty: dirty,
      save: save,
      discard: function () { discard(); },
      reset: function () { draft = null; },
      focusName: function () { sub = 'basic'; renderSeg(); renderSub(); var n = subEl.querySelector('[data-f=name]'); if (n) n.focus(); }
    };
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.designer = { mount: mount, createSQL: createSQL, alterSQL: alterSQL, fromTable: fromTable };
})(window.SOL = window.SOL || {});
