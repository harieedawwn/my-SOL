/* My SOL dialogs: SQL errors, create database, export (lesson 24), confirmations,
 * keyboard shortcuts and About. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc;

  function errorDialog(err, sql, opts) {
    opts = opts || {};
    var body = '<pre class="err-msg">' + esc(err.message) + '</pre>';
    if (err.explain) body += '<div class="err-why"><h3>What this means</h3><p>' + esc(err.explain) + '</p></div>';
    if (sql) {
      if (opts.total > 1) body += '<p class="muted" style="font-size:12px">Statement ' + opts.index + ' of ' + opts.total + ' stopped the run. ' + (opts.index > 1 ? 'The statements before it ran.' : 'Nothing after it ran.') + '</p>';
      body += '<pre class="err-sql">' + SOL.highlight.html(sql) + '</pre>';
    }
    return SOL.dialog({
      title: err.title(), icon: 'circle-x', tone: 'danger', body: body, wide: true,
      buttons: [{ label: 'Copy error', value: 'copy', left: true, icon: 'copy' }, { label: 'OK', value: 'ok', kind: 'primary' }],
      beforeClose: function (v) {
        if (v === 'copy') { D.copyText(err.title() + ': ' + err.message).then(function () { SOL.toast('Error copied'); }); return false; }
      }
    });
  }

  function confirm(o) {
    return SOL.dialog({
      title: o.title, icon: o.icon || 'triangle-alert', tone: o.tone || 'warn', body: o.body,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: o.ok || 'OK', value: 'ok', kind: o.danger ? 'danger' : 'primary', icon: o.okIcon }]
    }).then(function (v) { return v === 'ok'; });
  }

  function createDatabase(app) {
    var form = D.h('<div style="display:grid;gap:14px">' +
      '<label class="field"><span>Name</span><input class="input" name="n" placeholder="e.g. mymusic…" spellcheck="false" autocapitalize="off" autocomplete="off" autofocus></label>' +
      '<label class="field"><span>Collation</span><select class="select" name="c"><option>utf8mb4_general_ci</option><option>utf8mb4_unicode_ci</option><option>utf8mb4_0900_ai_ci</option><option>utf8mb4_bin</option></select></label>' +
      '<div class="field"><span>CREATE code</span><pre class="code" style="min-height:44px"></pre></div></div>');
    var n = form.querySelector('[name=n]'), c = form.querySelector('[name=c]'), code = form.querySelector('pre');
    function sql() { return 'CREATE DATABASE ' + SOL.values.quoteIdent(n.value.trim() || 'new_database') + '\n\t/*!40100 COLLATE \'' + c.value + '\' */;'; }
    function paint() { code.innerHTML = SOL.highlight.html(sql()); }
    n.addEventListener('input', paint); c.addEventListener('change', paint);
    paint();
    return SOL.dialog({
      title: 'Create database', icon: 'database', body: form,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'OK', value: 'ok', kind: 'primary' }],
      beforeClose: function (v) {
        if (v !== 'ok') return true;
        if (!n.value.trim()) { n.focus(); SOL.toast('Type a name for the database', 'error'); return false; }
        var res = app.gui(sql(), { title: 'Create database' });
        if (!res.ok) return false;
        return true;
      }
    }).then(function (v) {
      if (v === 'ok') {
        var name = n.value.trim();
        SOL.ui.tree.expand(name);
        app.selectDb(name);
        SOL.ui.tree.flash(name);
        SOL.toast('Database ' + name + ' created');
      }
    });
  }

  function exportDialog(app, onlyTable) {
    var cat = app.engine.cat;
    var db = app.sel.db ? cat.findDb(app.sel.db) : (cat.listDbs()[0] || null);
    if (!db) { SOL.toast('There is no database to export yet', 'info'); return; }
    var tables = cat.listTables(db);
    var framed = (function () { try { return window.self !== window.top; } catch (e) { return true; } })();
    var inApp = /Zalo|FBAN|FBAV|Instagram|Line\//i.test(navigator.userAgent);
    var defaultOut = framed || inApp ? 'clipboard' : 'file';
    var form = D.h('<div class="cols2">' +
      '<div class="field"><span>Database and tables</span><div class="picklist">' +
      '<label class="check" style="font-weight:600"><input type="checkbox" data-all checked>' + SOL.icon('database', 15) + esc(db.name) + '</label>' +
      tables.map(function (t) { var on = !onlyTable || t.name.toLowerCase() === onlyTable.toLowerCase(); return '<label class="check" style="padding-left:28px"><input type="checkbox" data-t="' + esc(t.name) + '"' + (on ? ' checked' : '') + '>' + SOL.icon('table-2', 15) + esc(t.name) + ' <span class="muted num">' + t.rows.length + '</span></label>'; }).join('') +
      '</div></div>' +
      '<div style="display:grid;gap:10px;align-content:start">' +
      '<div class="optgroup"><h3>Database(s)</h3><div class="row"><label class="check"><input type="checkbox" name="dbDrop"' + (onlyTable ? '' : ' checked') + '>Drop</label><label class="check"><input type="checkbox" name="dbCreate"' + (onlyTable ? '' : ' checked') + '>Create</label></div></div>' +
      '<div class="optgroup"><h3>Table(s)</h3><div class="row"><label class="check"><input type="checkbox" name="tDrop" checked>Drop</label><label class="check"><input type="checkbox" name="tCreate" checked>Create</label></div></div>' +
      '<label class="field"><span>Data</span><select class="select" name="data"><option value="none">No data</option><option value="delete+insert" selected>Delete + insert (truncate existing data)</option><option value="insert">Insert</option></select></label>' +
      '<label class="field"><span>Output</span><select class="select" name="out"><option value="file"' + (defaultOut === 'file' ? ' selected' : '') + '>Single .sql file</option><option value="clipboard"' + (defaultOut === 'clipboard' ? ' selected' : '') + '>Copy to clipboard</option><option value="tab">New query tab</option></select></label>' +
      '<label class="field" data-fname><span>Filename</span><input class="input" name="fname" value="' + esc(db.name + (onlyTable ? '_' + onlyTable : '') + '.sql') + '" spellcheck="false" autocomplete="off"></label>' +
      '</div></div>');
    var all = form.querySelector('[data-all]'), boxes = D.$$('[data-t]', form);
    function syncAll() { var n = boxes.filter(function (b) { return b.checked; }).length; all.checked = n === boxes.length; all.indeterminate = n > 0 && n < boxes.length; }
    all.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = all.checked; }); });
    boxes.forEach(function (b) { b.addEventListener('change', syncAll); });
    syncAll();
    var out = form.querySelector('[name=out]'), fname = form.querySelector('[data-fname]');
    function syncOut() { fname.hidden = out.value !== 'file'; }
    out.addEventListener('change', syncOut); syncOut();
    return SOL.dialog({
      title: 'Export database as SQL', icon: 'download', body: form, wide: true,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Export', value: 'ok', kind: 'primary', icon: 'download' }],
      beforeClose: function (v) {
        if (v !== 'ok') return true;
        var chosen = boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.dataset.t; });
        var whole = chosen.length === boxes.length;
        var opts = {
          dbDrop: form.querySelector('[name=dbDrop]').checked, dbCreate: form.querySelector('[name=dbCreate]').checked,
          tableDrop: form.querySelector('[name=tDrop]').checked, tableCreate: form.querySelector('[name=tCreate]').checked,
          data: form.querySelector('[name=data]').value, tables: whole ? null : chosen
        };
        if (!chosen.length && !opts.dbCreate) { SOL.toast('Tick at least one table', 'error'); return false; }
        var text = SOL.sqlgen.dump(cat, db, opts);
        var what = whole ? 'database ' + db.name : plural(chosen.length, 'table') + ' of ' + db.name;
        if (out.value === 'file') {
          var name = form.querySelector('[name=fname]').value.trim() || db.name + '.sql';
          if (!/\.sql$/i.test(name)) name += '.sql';
          app.saveText(name, text, 'Exported ' + what + ' to ' + name);
          SOL.log.note('Exported ' + what + ' to ' + name);
        } else if (out.value === 'clipboard') {
          D.copyText(text).then(function (ok) {
            if (ok) { SOL.toast('Copied the SQL of ' + what + '. Paste it into a .sql file or a Query tab.'); SOL.log.note('Exported ' + what + ' to the clipboard'); }
            else showText('Export of ' + what, text);
          });
        } else {
          app.openQuery(text, db.name + '.sql');
          SOL.log.note('Exported ' + what + ' to a new query tab');
        }
        return true;
      }
    });
  }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  /* When a download or copy is blocked: show the text with a Copy button. */
  function showText(title, text) {
    var body = D.h('<div style="display:grid;gap:10px"><p>This browser blocked the download. Copy the SQL below and save it as a .sql file.</p><pre class="code" style="max-height:min(50vh,360px)"></pre></div>');
    body.querySelector('pre').innerHTML = SOL.highlight.html(text);
    return SOL.dialog({
      title: title, icon: 'file-code', body: body, wide: true,
      buttons: [{ label: 'Close', value: 'cancel' }, { label: 'Copy SQL', value: 'copy', kind: 'primary', icon: 'copy' }],
      beforeClose: function (v) {
        if (v === 'copy') { D.copyText(text).then(function (ok) { SOL.toast(ok ? 'Copied' : 'Select the text and copy it by hand', ok ? null : 'error'); }); return false; }
      }
    });
  }

  function shortcuts() {
    var k = function (s) { return s.split('+').map(function (x) { return '<kbd>' + esc(x) + '</kbd>'; }).join(' '); };
    var rows = [['F9', 'Run all statements in the Query tab'], ['Ctrl+F9', 'Run the selected text'], ['Ctrl+Space', 'Suggest table and column names'], ['F5', 'Refresh'],
      ['Ctrl+T', 'New query tab'], ['Ctrl+O', 'Load SQL file'], ['Ctrl+S', 'Save SQL file, or save the table design'], ['Insert', 'Insert a row in the Data tab'],
      ['Ctrl+Delete', 'Delete the selected rows'], ['F2 or Enter', 'Edit the selected cell'], ['Ctrl+Shift+N', 'Set the cell to NULL'], ['Esc', 'Cancel editing']];
    return SOL.dialog({
      title: 'Keyboard shortcuts', icon: 'keyboard',
      body: '<div class="shortcuts">' + rows.map(function (r) { return '<span>' + k(r[0]) + '</span><span>' + esc(r[1]) + '</span>'; }).join('') + '</div><p class="muted" style="font-size:12px">On a Mac, Cmd works in place of Ctrl. These are the same keys as in HeidiSQL.</p>'
    });
  }
  function about() {
    return SOL.dialog({
      title: 'About My SOL', icon: 'info',
      body: '<p>My SOL is a practice version of a MySQL server with a HeidiSQL-style window, made for the grade 11 database lessons (Tin học 11, Định hướng Tin học ứng dụng).</p>' +
        '<p>It runs fully in this browser and keeps your databases here. It supports the SQL of the course: CREATE, ALTER, DROP, INSERT, UPDATE, DELETE, SELECT with WHERE, LIKE, ORDER BY, LIMIT, INNER JOIN, AS and AVG (plus COUNT, SUM, MIN, MAX, IN, BETWEEN and IS NULL). Errors use the same codes and wording as MySQL, with an explanation.</p>' +
        '<p class="muted" style="font-size:12px">Fonts: Inter and JetBrains Mono (SIL Open Font License). Icons: Lucide (ISC).</p>'
    });
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.dialogs = { error: errorDialog, confirm: confirm, createDatabase: createDatabase, exportDialog: exportDialog, showText: showText, shortcuts: shortcuts, about: about };
})(window.SOL = window.SOL || {});
