/* My SOL data grid: header sorting, row selection (click, Ctrl/Shift+click, or the
 * row boxes on touch), keyboard navigation and in-place cell editing hooks.
 * Used by the Data tab, query results and the Host/Database lists. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc, V = SOL.values;

  function Grid(wrap, opts) {
    this.wrap = wrap;
    this.o = opts || {};
    this.columns = [];
    this.rows = [];
    this.sel = new Set();
    this.anchor = null;
    this.focus = null; /* { r, c } */
    this.editing = null;
    wrap.classList.add('grid-wrap');
    wrap.tabIndex = 0;
    var self = this;
    wrap.addEventListener('mousedown', function (e) { self.onDown(e); });
    wrap.addEventListener('click', function (e) { self.onClick(e); });
    wrap.addEventListener('dblclick', function (e) {
      var td = e.target.closest('td[data-c]');
      if (td && self.o.onEdit && !self.editing) self.o.onEdit(+td.parentNode.dataset.r, +td.dataset.c);
    });
    wrap.addEventListener('keydown', function (e) { self.onKey(e); });
    wrap.addEventListener('contextmenu', function (e) {
      var td = e.target.closest('td, th');
      if (!td || !self.o.onContext) return;
      e.preventDefault();
      self.contextAt(td, { x: e.clientX, y: e.clientY });
    });
    D.longPress(wrap, 'td', function (e, td) { self.contextAt(td, { x: e.clientX, y: e.clientY }); });
  }
  var G = Grid.prototype;

  G.contextAt = function (td, at) {
    if (td.tagName === 'TH' || !td.parentNode.dataset.r) { if (this.o.onContext) this.o.onContext(at, null, null); return; }
    var r = +td.parentNode.dataset.r, c = td.dataset.c != null ? +td.dataset.c : 0;
    if (!this.sel.has(r)) { this.sel = new Set([r]); this.anchor = r; }
    this.focus = { r: r, c: c };
    this.paintSelection();
    if (this.o.onContext) this.o.onContext(at, r, c);
  };

  G.set = function (columns, rows, extra) {
    this.columns = columns;
    this.rows = rows;
    if (!extra || !extra.keepSelection) { this.sel = new Set(); this.anchor = null; this.focus = null; }
    else {
      var n = rows.length;
      this.sel = new Set(Array.from(this.sel).filter(function (r) { return r < n; }));
      if (this.focus && this.focus.r >= n) this.focus = n ? { r: n - 1, c: this.focus.c } : null;
    }
    this.render(extra);
  };

  G.cellHTML = function (r, c) {
    var v = this.rows[r][c], col = this.columns[c];
    var f = this.o.format ? this.o.format(v, col, r, c) : null;
    var cls = [], text, extra = '';
    if (f) { text = f.text; if (f.cls) cls.push(f.cls); extra = f.extra || ''; }
    else if (v == null) { text = '(NULL)'; cls.push('null'); }
    else { text = V.format(v, col); if (typeof v === 'number') cls.push('n'); }
    if (v != null && typeof v === 'number' && cls.indexOf('n') < 0 && (!f || !f.cls)) cls.push('n');
    if (this.focus && this.focus.r === r && this.focus.c === c) cls.push('is-focus');
    var title = text && text.length > 40 ? ' title="' + esc(text) + '"' : '';
    return '<td data-c="' + c + '"' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') + title + '>' + esc(text) + extra + '</td>';
  };
  G.rowHTML = function (r) {
    var cls = [];
    if (this.sel.has(r)) cls.push('is-sel');
    if (this.o.rowClass) { var rc = this.o.rowClass(r); if (rc) cls.push(rc); }
    var h = '<tr data-r="' + r + '"' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') + '>';
    if (this.o.gutter) h += '<td class="gut"><button type="button" class="rowpick" aria-label="Select row ' + (r + 1) + '"><span class="rowbox">' + SOL.icon('check', 12) + '</span></button></td>';
    for (var c = 0; c < this.columns.length; c++) h += this.cellHTML(r, c);
    return h + '<td class="fill" aria-hidden="true"></td></tr>';
  };
  G.render = function (extra) {
    var self = this, cols = this.columns;
    if (!cols.length) { this.wrap.innerHTML = this.o.empty ? '<div class="grid-empty">' + this.o.empty + '</div>' : ''; return; }
    var head = '<thead><tr>' + (this.o.gutter ? '<th class="gut"><button type="button" class="rowpick" data-all="1" aria-label="Select all rows"><span class="rowbox">' + SOL.icon('check', 12) + '</span></button></th>' : '') +
      cols.map(function (col, c) {
        var sort = self.o.sort && self.o.sort.c === c ? (self.o.sort.dir === 'DESC' ? 'descending' : 'ascending') : null;
        var icon = col.icon ? SOL.icon(col.icon.name, 13, col.icon.cls) : '';
        var tip = col.title ? ' title="' + esc(col.title) + '"' : '';
        return '<th data-c="' + c + '"' + (self.o.onSort ? ' class="is-sortable"' : '') + (sort ? ' aria-sort="' + sort + '"' : '') + tip + '><span class="th">' + icon + esc(col.name) +
          (self.o.onSort ? '<span class="sort">' + SOL.icon('arrow-up', 12) + '</span>' : '') + '</span></th>';
      }).join('') + '<th class="fill" aria-hidden="true"></th></tr></thead>';
    var body = [];
    for (var r = 0; r < this.rows.length; r++) body.push(this.rowHTML(r));
    var empty = !this.rows.length && this.o.emptyRows ? '<div class="grid-empty">' + this.o.emptyRows + '</div>' : '';
    var st = this.wrap.scrollTop, sl = this.wrap.scrollLeft;
    this.wrap.innerHTML = '<table class="grid' + (this.o.gutter ? ' has-gut' : '') + '">' + head + '<tbody>' + body.join('') + '</tbody></table>' + empty;
    if (extra && extra.keepScroll) { this.wrap.scrollTop = st; this.wrap.scrollLeft = sl; }
    this.paintAllBox();
    if (extra && extra.arrive) this.arrive();
  };
  /* New rows fade in one after another (the first 24; the rest are already there). */
  G.arrive = function () {
    if (D.reducedMotion()) return;
    var tb = this.wrap.querySelector('tbody');
    if (!tb) return;
    var trs = tb.children;
    for (var i = 0; i < trs.length && i < 24; i++) trs[i].style.setProperty('--i', i);
    tb.classList.add('is-arriving');
    setTimeout(function () { tb.classList.remove('is-arriving'); }, 800);
  };
  G.tr = function (r) { return this.wrap.querySelector('tr[data-r="' + r + '"]'); };
  G.td = function (r, c) { var tr = this.tr(r); return tr ? tr.querySelector('td[data-c="' + c + '"]') : null; };
  G.renderRow = function (r) {
    var tr = this.tr(r);
    if (!tr) return;
    var n = D.h('<table><tbody>' + this.rowHTML(r) + '</tbody></table>').querySelector('tr');
    tr.replaceWith(n);
    return n;
  };
  G.paintSelection = function () {
    var self = this;
    D.$$('tbody tr', this.wrap).forEach(function (tr) {
      var r = +tr.dataset.r;
      tr.classList.toggle('is-sel', self.sel.has(r));
      D.$$('td.is-focus', tr).forEach(function (td) { td.classList.remove('is-focus'); });
    });
    if (this.focus) { var td = this.td(this.focus.r, this.focus.c); if (td) td.classList.add('is-focus'); }
    this.paintAllBox();
    if (this.o.onSelect) this.o.onSelect(this.selected());
  };
  G.paintAllBox = function () {
    var all = this.wrap.querySelector('thead .rowpick');
    if (all) all.parentNode.parentNode.classList.toggle('is-sel', this.rows.length > 0 && this.sel.size === this.rows.length);
  };
  G.selected = function () { return Array.from(this.sel).sort(function (a, b) { return a - b; }); };
  G.selectRows = function (list) { this.sel = new Set(list); this.paintSelection(); };
  G.scrollToRow = function (r) {
    var tr = this.tr(r);
    if (!tr) return;
    var wr = this.wrap, top = tr.offsetTop, h = tr.offsetHeight, head = (wr.querySelector('thead') || { offsetHeight: 0 }).offsetHeight;
    if (top - head < wr.scrollTop) wr.scrollTop = top - head;
    else if (top + h > wr.scrollTop + wr.clientHeight) wr.scrollTop = top + h - wr.clientHeight;
  };

  G.onDown = function (e) {
    if (e.button !== 0 || this.editing) return;
    var td = e.target.closest('td[data-c]');
    if (!td) return;
    var r = +td.parentNode.dataset.r, c = +td.dataset.c;
    if (e.shiftKey && this.anchor != null) {
      e.preventDefault();
      var a = Math.min(this.anchor, r), b = Math.max(this.anchor, r), s = new Set();
      for (var i = a; i <= b; i++) s.add(i);
      this.sel = s;
    } else if (e.ctrlKey || e.metaKey) {
      if (this.sel.has(r)) this.sel.delete(r); else this.sel.add(r);
      this.anchor = r;
    } else { this.sel = new Set([r]); this.anchor = r; }
    this.focus = { r: r, c: c };
    if (this.o.onFocusRow) this.o.onFocusRow(r);
    this.paintSelection();
  };
  G.onClick = function (e) {
    var th = e.target.closest('th[data-c]');
    if (th && this.o.onSort && !this.editing) { this.o.onSort(+th.dataset.c); return; }
    var pick = e.target.closest('.rowpick');
    if (pick) {
      if (pick.dataset.all) {
        if (this.sel.size === this.rows.length) this.sel = new Set();
        else { var s = new Set(); for (var i = 0; i < this.rows.length; i++) s.add(i); this.sel = s; }
      } else {
        var r = +pick.closest('tr').dataset.r;
        if (e.shiftKey && this.anchor != null) {
          var a = Math.min(this.anchor, r), b = Math.max(this.anchor, r);
          for (var j = a; j <= b; j++) this.sel.add(j);
        } else if (this.sel.has(r)) this.sel.delete(r); else this.sel.add(r);
        this.anchor = r;
      }
      this.paintSelection();
    }
  };
  G.onKey = function (e) {
    if (this.editing || e.target !== this.wrap) return;
    var mod = e.ctrlKey || e.metaKey, f = this.focus, n = this.rows.length, m = this.columns.length;
    if (this.o.onKey && this.o.onKey(e) === true) return;
    if (!n && !(e.key === 'Insert')) return;
    var move = function (self, dr, dc) {
      e.preventDefault();
      var cur = f || { r: 0, c: 0 };
      var r = Math.max(0, Math.min(n - 1, cur.r + dr)), c = Math.max(0, Math.min(m - 1, cur.c + dc));
      if (!f) { r = 0; c = 0; }
      self.focus = { r: r, c: c };
      if (e.shiftKey && dr) { if (self.anchor == null) self.anchor = cur.r; var a = Math.min(self.anchor, r), b = Math.max(self.anchor, r), s = new Set(); for (var i = a; i <= b; i++) s.add(i); self.sel = s; }
      else if (dr || !self.sel.size) { self.sel = new Set([r]); self.anchor = r; }
      self.paintSelection();
      self.scrollToRow(r);
      var td = self.td(r, c);
      if (td) { var wl = self.wrap.scrollLeft, gut = self.o.gutter ? 40 : 0; if (td.offsetLeft - gut < wl) self.wrap.scrollLeft = td.offsetLeft - gut; else if (td.offsetLeft + td.offsetWidth > wl + self.wrap.clientWidth) self.wrap.scrollLeft = td.offsetLeft + td.offsetWidth - self.wrap.clientWidth; }
      if (self.o.onFocusRow) self.o.onFocusRow(r);
    };
    switch (e.key) {
      case 'ArrowDown': move(this, 1, 0); break;
      case 'ArrowUp': move(this, -1, 0); break;
      case 'ArrowRight': move(this, 0, 1); break;
      case 'ArrowLeft': move(this, 0, -1); break;
      case 'Home': move(this, 0, -m); break;
      case 'End': move(this, 0, m); break;
      case 'PageDown': move(this, 10, 0); break;
      case 'PageUp': move(this, -10, 0); break;
      case 'Enter': case 'F2': if (f && this.o.onEdit) { e.preventDefault(); this.o.onEdit(f.r, f.c); } break;
      case 'a': case 'A': if (mod) { e.preventDefault(); var s = new Set(); for (var i = 0; i < n; i++) s.add(i); this.sel = s; this.paintSelection(); } break;
      case 'c': case 'C':
        if (mod && f) {
          e.preventDefault();
          var self = this, text;
          if (this.sel.size > 1) text = this.selected().map(function (r) { return self.rows[r].map(function (v, c) { return v == null ? '' : V.format(v, self.columns[c]); }).join('\t'); }).join('\n');
          else { var v = this.rows[f.r][f.c]; text = v == null ? '' : V.format(v, this.columns[f.c]); }
          D.copyText(text).then(function () { SOL.toast('Copied to the clipboard'); });
        }
        break;
      case 'Escape': if (this.sel.size) { this.sel = new Set(); this.paintSelection(); } break;
    }
  };

  /* Put an editor element into a cell. done(commit, value) is called by the caller. */
  G.startEdit = function (r, c, editor) {
    var td = this.td(r, c);
    if (!td) return null;
    this.editing = { r: r, c: c };
    this.focus = { r: r, c: c };
    td.classList.add('is-editing');
    td.classList.remove('null', 'n');
    td.innerHTML = '';
    td.appendChild(editor);
    return td;
  };
  G.endEdit = function () {
    if (!this.editing) return;
    var r = this.editing.r;
    this.editing = null;
    this.renderRow(r);
    this.wrap.focus({ preventScroll: true });
  };

  SOL.ui = SOL.ui || {};
  SOL.ui.Grid = Grid;
})(window.SOL = window.SOL || {});
