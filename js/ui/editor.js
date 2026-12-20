/* My SOL SQL editor: a textarea over a highlighted copy of the text, line numbers,
 * auto-indent, and HeidiSQL-style completion: typing "bannhac." lists its columns;
 * typing two letters suggests tables, columns and keywords (Ctrl+Space to ask). */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc;
  var IDENT = /[A-Za-z0-9_$\u0080-\uFFFF]/;

  function Editor(host, opts) {
    this.o = opts || {};
    var el = D.h('<div class="editor"><div class="editor__gutter" aria-hidden="true"></div><div class="editor__area">' +
      '<pre class="editor__hl" aria-hidden="true"></pre>' +
      '<textarea class="editor__input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="SQL query"></textarea></div></div>');
    host.appendChild(el);
    this.el = el;
    this.ta = el.querySelector('textarea');
    this.hl = el.querySelector('pre');
    this.gut = el.querySelector('.editor__gutter');
    this.area = el.querySelector('.editor__area');
    this.ac = null;
    this.ta.placeholder = this.o.placeholder || '';
    this.ta.value = this.o.value || '';
    var self = this;
    this.ta.addEventListener('input', function (e) { self.paint(); self.changed(); self.maybeComplete(e); });
    this.ta.addEventListener('scroll', function () { self.sync(); self.closeAc(); });
    this.ta.addEventListener('keydown', function (e) { self.key(e); });
    this.ta.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== self.ta) self.closeAc(); }, 120); });
    this.ta.addEventListener('click', function () { self.closeAc(); self.markLine(); });
    this.ta.addEventListener('keyup', function () { self.markLine(); });
    this.paint();
  }
  var E = Editor.prototype;

  E.changed = function () { if (this.o.onChange) this.o.onChange(this.ta.value); };
  E.getValue = function () { return this.ta.value; };
  E.setValue = function (v) { this.ta.value = v; this.paint(); this.changed(); };
  E.getSelection = function () { return this.ta.value.slice(this.ta.selectionStart, this.ta.selectionEnd); };
  E.focus = function () { try { this.ta.focus({ preventScroll: true }); } catch (e) { /* ignore */ } };
  E.paint = function () {
    var v = this.ta.value;
    this.hl.innerHTML = SOL.highlight.html(v) + '\n';
    var lines = v.split('\n').length, g = '';
    for (var i = 1; i <= lines; i++) g += '<div>' + i + '</div>';
    this.gut.innerHTML = g;
    this.markLine();
    this.sync();
  };
  E.markLine = function () {
    var line = this.ta.value.slice(0, this.ta.selectionStart).split('\n').length;
    var prev = this.gut.querySelector('.is-cur');
    if (prev) prev.classList.remove('is-cur');
    var cur = this.gut.children[line - 1];
    if (cur) cur.classList.add('is-cur');
  };
  E.sync = function () {
    this.hl.scrollTop = this.ta.scrollTop;
    this.hl.scrollLeft = this.ta.scrollLeft;
    this.gut.scrollTop = this.ta.scrollTop;
  };
  E.insert = function (text, replaceFrom) {
    var ta = this.ta;
    if (replaceFrom != null) ta.setSelectionRange(replaceFrom, ta.selectionEnd);
    ta.focus();
    var ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (!ok) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); this.paint(); this.changed(); }
  };

  E.key = function (e) {
    var ta = this.ta;
    if (this.ac) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.moveAc(e.key === 'ArrowDown' ? 1 : -1); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.acceptAc(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeAc(); return; }
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === ' ' || e.code === 'Space')) { e.preventDefault(); this.complete(true); return; }
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      var s = ta.selectionStart, en = ta.selectionEnd, v = ta.value;
      if (s !== en && v.slice(s, en).indexOf('\n') >= 0 || e.shiftKey) {
        var ls = v.lastIndexOf('\n', s - 1) + 1, block = v.slice(ls, en);
        var nb = e.shiftKey ? block.replace(/^( {1,2}|\t)/gm, '') : block.replace(/^/gm, '  ');
        ta.setSelectionRange(ls, en);
        this.insert(nb);
        ta.setSelectionRange(ls, ls + nb.length);
      } else this.insert('  ');
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      var pos = ta.selectionStart, before = ta.value.slice(0, pos);
      var lineStart = before.lastIndexOf('\n') + 1, indent = before.slice(lineStart).match(/^[ \t]*/)[0];
      if (indent) { e.preventDefault(); this.insert('\n' + indent); }
    }
  };

  /* ---------- completion ---------- */
  E.maybeComplete = function (e) {
    if (e && e.inputType && e.inputType.indexOf('delete') === 0) { if (this.ac) this.complete(false, true); return; }
    this.complete(false);
  };
  E.context = function () {
    var ta = this.ta, pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return null;
    var before = ta.value.slice(0, pos);
    var toks = SOL.highlight.tokens(before.slice(-2000));
    var last = toks[toks.length - 1];
    if (last && (last[0] === 'cmt' || (last[0] === 'str' && !/^(['"]).*\1$/.test(last[1]) ) || (last[0] === 'str' && last[1].length === 1))) return null;
    var m = before.match(/(`[^`]+`|[A-Za-z0-9_$\u0080-\uFFFF]+)\.([A-Za-z0-9_$\u0080-\uFFFF]*)$/);
    if (m) return { qual: m[1].replace(/`/g, ''), word: m[2], from: pos - m[2].length };
    var w = before.match(/[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_$\u0080-\uFFFF]*$/);
    if (w) return { qual: null, word: w[0], from: pos - w[0].length };
    return { qual: null, word: '', from: pos };
  };
  E.statementAround = function () {
    var v = this.ta.value, pos = this.ta.selectionStart;
    var s = v.lastIndexOf(';', pos - 1) + 1, e = v.indexOf(';', pos);
    return v.slice(s, e < 0 ? v.length : e);
  };
  E.complete = function (forced, keepOpenOnly) {
    var ctx = this.context();
    if (!ctx) { this.closeAc(); return; }
    if (!forced && !ctx.qual && ctx.word.length < 2) { this.closeAc(); return; }
    if (keepOpenOnly && !this.ac) return;
    var schema = this.o.schema ? this.o.schema() : { dbs: [], current: null };
    var items = suggestions(ctx, this.statementAround(), schema);
    if (!items.length || (items.length === 1 && items[0].text.toLowerCase() === ctx.word.toLowerCase() && !forced)) { this.closeAc(); return; }
    this.openAc(items, ctx);
  };
  function needsQuote(n) { return !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(n) || SOL.parser.RESERVED[n.toUpperCase()]; }
  function suggestions(ctx, stmt, schema) {
    var word = ctx.word.toLowerCase(), out = [], seen = {};
    var cur = schema.current;
    function push(text, kind, detail, insert) {
      var k = kind + ':' + text.toLowerCase();
      if (seen[k]) return;
      if (word && text.toLowerCase().indexOf(word) !== 0) return;
      seen[k] = 1;
      out.push({ text: text, kind: kind, detail: detail || '', insert: insert || (kind === 'col' || kind === 'table' || kind === 'db' ? (needsQuote(text) ? '`' + text + '`' : text) : text) });
    }
    function tableOf(db, name) {
      for (var i = 0; i < schema.dbs.length; i++) {
        var d = schema.dbs[i];
        if (db ? d.name.toLowerCase() !== db.toLowerCase() : (cur ? d.name.toLowerCase() !== cur.toLowerCase() : false)) continue;
        for (var j = 0; j < d.tables.length; j++) if (d.tables[j].name.toLowerCase() === name.toLowerCase()) return d.tables[j];
      }
      return null;
    }
    /* tables named in the statement, with aliases */
    var refs = [], rx = /\b(?:FROM|JOIN|UPDATE|INTO|TABLE)\s+(`[^`]+`|[\w\u0080-\uFFFF]+)(?:\s*\.\s*(`[^`]+`|[\w\u0080-\uFFFF]+))?(?:\s+(?:AS\s+)?(?!ON\b|WHERE\b|INNER\b|JOIN\b|SET\b|ORDER\b|LIMIT\b|VALUES\b|LEFT\b|\()([\w\u0080-\uFFFF]+))?/gi, m;
    while ((m = rx.exec(stmt))) {
      var a = m[1].replace(/`/g, ''), b = m[2] ? m[2].replace(/`/g, '') : null;
      var t = b ? tableOf(a, b) : tableOf(null, a);
      if (t) refs.push({ table: t, alias: m[3] || null });
    }
    if (ctx.qual) {
      var q = ctx.qual.toLowerCase();
      var hit = refs.filter(function (r) { return (r.alias && r.alias.toLowerCase() === q) || r.table.name.toLowerCase() === q; })[0];
      var table = hit ? hit.table : tableOf(null, ctx.qual);
      if (table) table.columns.forEach(function (c) { push(c.name, 'col', c.type); });
      schema.dbs.forEach(function (d) { if (d.name.toLowerCase() === q) d.tables.forEach(function (t) { push(t.name, 'table', t.rows + ' rows'); }); });
      return out;
    }
    var colTables = refs.length ? refs.map(function (r) { return r.table; }) : [];
    colTables.forEach(function (t) { t.columns.forEach(function (c) { push(c.name, 'col', t.name + ' · ' + c.type); }); }); // slop-ok: separator inside a small hint
    schema.dbs.forEach(function (d) {
      if (!cur || d.name.toLowerCase() === cur.toLowerCase()) d.tables.forEach(function (t) { push(t.name, 'table', t.rows + ' rows'); });
    });
    if (!refs.length && cur) schema.dbs.forEach(function (d) { if (d.name.toLowerCase() === cur.toLowerCase()) d.tables.forEach(function (t) { t.columns.forEach(function (c) { push(c.name, 'col', t.name + ' · ' + c.type); }); }); }); // slop-ok: hint
    schema.dbs.forEach(function (d) { push(d.name, 'db', 'database'); });
    SOL.highlight.FUNCTIONS.forEach(function (f) { push(f, 'fn', 'function', f + '('); });
    SOL.highlight.KEYWORDS.concat(SOL.highlight.TYPES).forEach(function (k) { if (k.length > 1) push(k, 'kw', ''); });
    return out.slice(0, 60);
  }

  E.caretXY = function () {
    var ta = this.ta, before = ta.value.slice(0, ta.selectionStart).split('\n');
    var lineIdx = before.length - 1, col = 0, txt = before[lineIdx];
    for (var i = 0; i < txt.length; i++) col += txt[i] === '\t' ? 4 - (col % 4) : 1;
    var cs = getComputedStyle(ta);
    if (!this.charW) {
      var probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:' + cs.font + ';font-variant-ligatures:none';
      probe.textContent = 'MMMMMMMMMM';
      document.body.appendChild(probe);
      this.charW = probe.getBoundingClientRect().width / 10;
      probe.remove();
    }
    var lh = parseFloat(cs.lineHeight) || 20, pl = parseFloat(cs.paddingLeft), pt = parseFloat(cs.paddingTop);
    return { x: pl + col * this.charW - ta.scrollLeft, y: pt + (lineIdx + 1) * lh - ta.scrollTop, lh: lh };
  };
  var KIND_ICON = { col: 'columns-3', table: 'table-2', db: 'database', fn: 'square-pen', kw: 'terminal' };
  E.openAc = function (items, ctx) {
    var self = this;
    if (!this.ac) {
      this.ac = { el: D.h('<div class="ac" role="listbox"></div>') };
      this.area.appendChild(this.ac.el);
      this.ac.el.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        var it = e.target.closest('.ac__item');
        if (it) { self.ac.active = +it.dataset.i; self.acceptAc(); }
      });
    }
    this.ac.items = items; this.ac.ctx = ctx; this.ac.active = 0;
    this.ac.el.innerHTML = items.map(function (it, i) {
      var wl = ctx.word.length;
      return '<div class="ac__item' + (i === 0 ? ' is-active' : '') + '" role="option" data-i="' + i + '">' + SOL.icon(KIND_ICON[it.kind], 14) +
        '<span><b>' + esc(it.text.slice(0, wl)) + '</b>' + esc(it.text.slice(wl)) + '</span>' + (it.detail ? '<small>' + esc(it.detail) + '</small>' : '') + '</div>';
    }).join('');
    var p = this.caretXY(), aw = this.area.clientWidth, ah = this.area.clientHeight;
    var el = this.ac.el;
    el.style.left = '0px'; el.style.top = '0px';
    var w = el.offsetWidth, h = el.offsetHeight;
    var x = Math.max(4, Math.min(p.x - 6, aw - w - 4)), y = p.y + 2;
    if (y + h > ah && p.y - p.lh - h > 0) y = p.y - p.lh - h - 2;
    el.style.left = x + 'px'; el.style.top = y + 'px';
  };
  E.moveAc = function (d) {
    var a = this.ac, n = a.items.length;
    a.active = (a.active + d + n) % n;
    var nodes = a.el.children;
    for (var i = 0; i < nodes.length; i++) nodes[i].classList.toggle('is-active', i === a.active);
    var cur = nodes[a.active];
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  };
  E.acceptAc = function () {
    var a = this.ac;
    if (!a) return;
    var it = a.items[a.active];
    this.closeAc();
    if (!it) return;
    var ins = it.insert;
    if (it.kind === 'kw') ins = it.text.toUpperCase();
    this.insert(ins, a.ctx.from);
  };
  E.closeAc = function () { if (this.ac) { this.ac.el.remove(); this.ac = null; } };

  SOL.ui = SOL.ui || {};
  SOL.ui.Editor = Editor;
})(window.SOL = window.SOL || {});
