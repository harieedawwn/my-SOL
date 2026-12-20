/* My SOL application controller: wires the engine to the window
 * (tree, tabs, SQL log, toolbar, menus, keyboard shortcuts, saving). */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc, Q = SOL.values.quoteIdent;
  var mod = D.isMac() ? 'Cmd' : 'Ctrl';

  var app = {
    engine: null,
    sel: { db: null, table: null, newTable: false },
    queries: [],
    qSeq: 0,
    connectedAt: null,
    designerDirty: false,
    ui: { sidebarW: null, logH: null, logOpen: true, sidebarOpen: true }
  };
  SOL.app = app;

  /* ---------------- persistence ---------------- */
  app.persist = function () {
    if (!app.engine) return;
    SOL.store.save(function () {
      return {
        v: 1, state: app.engine.getState(), sel: { db: app.sel.db, table: app.sel.table },
        queries: app.queries.map(function (q) { return { id: q.id, title: q.title, text: q.text, split: q.split }; }), qSeq: app.qSeq,
        active: SOL.ui.tabs.active(), ui: app.ui, log: SOL.log.save(), expanded: SOL.ui.tree.getExpanded()
      };
    });
  };

  /* ---------------- running SQL ----------------
   * run(sql, { source: 'query' | 'gui', silent }) -> engine.run() result, with every
   * statement written to the SQL log and the window refreshed after changes. */
  app.run = function (sql, opts) {
    opts = opts || {};
    var out = app.engine.run(sql);
    var logs = [], schema = false, data = {}, used = null;
    out.items.forEach(function (it) {
      logs.push({ k: 'sql', text: /;\s*$/.test(it.sql) ? it.sql : it.sql + ';' });
      if (it.error) { logs.push({ k: 'error', text: '/* ' + it.error.title() + ': ' + it.error.message + ' */' }); return; }
      var r = it.result;
      if (r.simulated) logs.push({ k: 'note', text: '/* ' + r.note + ' */' });
      else if (r.note && opts.source === 'query') logs.push({ k: 'note', text: '/* Note: ' + r.note + ' */' });
      if (opts.source === 'query' && !opts.silent) {
        var found = r.kind === 'rows' ? r.rows.length : 0;
        logs.push({ k: 'note', text: '/* Affected rows: ' + (r.affected || 0) + '  Found rows: ' + found + '  Warnings: ' + (r.warnings || 0) + '  Duration for 1 query: ' + ((r.ms || 0) / 1000).toFixed(3) + ' sec. */' });
      }
      var ch = r.changed || {};
      if (ch.schema) schema = true;
      (ch.data || []).forEach(function (k) { data[k.toLowerCase()] = true; });
      if (ch.use) used = ch.use;
      if (ch.droppedDb && app.sel.db && app.sel.db.toLowerCase() === ch.droppedDb.toLowerCase()) { app.sel = { db: null, table: null, newTable: false }; }
      if (ch.dropped && app.sel.table) {
        ch.dropped.forEach(function (n) { if (app.sel.db && (app.sel.db + '.' + app.sel.table).toLowerCase() === n.toLowerCase()) { app.sel.table = null; } });
      }
      if (ch.renamedFrom && app.sel.table && (app.sel.db + '.' + app.sel.table).toLowerCase() === ch.renamedFrom.toLowerCase()) app.sel.table = ch.altered.split('.').slice(1).join('.');
    });
    SOL.log.batch(logs);
    if (opts.source === 'query') brandPulse(!out.error);
    if (used && (!app.sel.db || app.sel.db.toLowerCase() !== used.toLowerCase())) { app.sel = { db: used, table: null, newTable: false }; SOL.ui.tree.expand(used); }
    var cur = app.engine.currentDbName();
    if (app.sel.db && !app.engine.cat.findDb(app.sel.db)) app.sel = { db: cur, table: null, newTable: false };
    if (app.sel.table && app.sel.db) {
      var d = app.engine.cat.findDb(app.sel.db);
      if (!d || !d.tables[app.sel.table.toLowerCase()]) app.sel.table = null;
    }
    if (schema || Object.keys(data).length || used) app.afterChange({ schema: schema, data: data, source: opts.source });
    app.persist();
    return out;
  };
  /* The sun in the logo hops when a query runs well. */
  function brandPulse(ok) {
    var m = D.$('.brand__mark');
    if (!m || D.reducedMotion()) return;
    var cls = ok ? 'is-hop' : 'is-dip';
    m.classList.remove('is-hop', 'is-dip'); void m.getBoundingClientRect(); m.classList.add(cls);
    setTimeout(function () { m.classList.remove(cls); }, 700);
  }
  /* A GUI action: run, and show an error dialog when it fails. */
  app.gui = function (sql, opts) {
    var out = app.run(sql, Object.assign({ source: 'gui' }, opts || {}));
    if (out.error) { app.showError(out.error, out.items[out.items.length - 1].sql, { index: out.items.length, total: out.count }); return { ok: false, error: out.error, out: out }; }
    return { ok: true, out: out, result: out.items.length ? out.items[out.items.length - 1].result : null };
  };
  app.showError = function (err, sql, opts) { return SOL.ui.dialogs.error(err, sql, opts); };

  app.afterChange = function (ch) {
    SOL.ui.tree.render();
    SOL.ui.tabs.render();
    var active = SOL.ui.tabs.active();
    SOL.ui.tabs.each(function (id, m) {
      if (!m || !m.refresh) return;
      if (id === active && ch.source !== 'gui' && (id === 'data' || id === 'table' || id === 'db' || id === 'host')) m.refresh();
      else if (id !== active && id !== 'data') m.refresh();
      else if (id === active && ch.source === 'gui' && (id === 'db' || id === 'host')) m.refresh();
    });
    renderStatus();
  };

  /* ---------------- selection ---------------- */
  function leaveDesigner() {
    var des = SOL.ui.tabs.panel('table');
    if (!des || !des.isDirty || !des.isDirty()) return Promise.resolve(true);
    return SOL.dialog({
      title: 'Save changes to the table?', icon: 'save',
      body: '<p>The table design has changes that are not saved yet.</p>',
      buttons: [{ label: 'Discard', value: 'discard', left: true }, { label: 'Cancel', value: 'cancel' }, { label: 'Save', value: 'save', kind: 'primary' }]
    }).then(function (v) {
      if (v === 'cancel') return false;
      if (v === 'save') { des.save(); return !des.isDirty(); }
      des.discard(); return true;
    });
  }
  app.selectHost = function () {
    leaveDesigner().then(function (ok) {
      if (!ok) return;
      app.sel = { db: null, table: null, newTable: false };
      SOL.ui.tree.render(); SOL.ui.tabs.render();
      app.openTab('host');
      renderStatus(); app.persist();
    });
  };
  function useDb(name) {
    var cur = app.engine.currentDbName();
    if (!cur || cur.toLowerCase() !== name.toLowerCase()) app.run('USE ' + Q(name) + ';', { source: 'gui' });
  }
  app.selectDb = function (name, opts) {
    opts = opts || {};
    leaveDesigner().then(function (ok) {
      if (!ok) return;
      var d = app.engine.cat.findDb(name);
      if (!d) return;
      useDb(d.name);
      app.sel = { db: d.name, table: null, newTable: false };
      SOL.ui.tree.expand(d.name);
      SOL.ui.tree.render(); SOL.ui.tabs.render();
      var a = SOL.ui.tabs.active();
      if (!opts.stay && (a === 'host' || a === 'table' || a === 'data' || !a)) app.openTab('db');
      else { var p = SOL.ui.tabs.panel(a); if (p && p.refresh && a === 'db') p.refresh(); }
      renderStatus(); app.persist();
    });
  };
  app.selectTable = function (dbName, table, opts) {
    opts = opts || {};
    var same = app.sel.db && app.sel.table && app.sel.db.toLowerCase() === dbName.toLowerCase() && app.sel.table.toLowerCase() === table.toLowerCase() && !app.sel.newTable;
    var proceed = same || opts.silent ? Promise.resolve(true) : leaveDesigner();
    proceed.then(function (ok) {
      if (!ok) return;
      var d = app.engine.cat.findDb(dbName);
      if (!d || !d.tables[table.toLowerCase()]) return;
      useDb(d.name);
      app.sel = { db: d.name, table: d.tables[table.toLowerCase()].name, newTable: false };
      SOL.ui.tree.expand(d.name);
      SOL.ui.tree.render(); SOL.ui.tabs.render();
      var a = SOL.ui.tabs.active();
      if (!opts.stay && (a === 'host' || a === 'db' || !a)) app.openTab('table');
      else if (a === 'data' || a === 'table') { var p = SOL.ui.tabs.panel(a); if (p && p.show && !same) p.show(); }
      renderStatus(); app.persist();
    });
  };

  /* ---------------- tabs ---------------- */
  app.tabList = function () {
    var t = [{ id: 'host', icon: 'server', label: 'Host: 127.0.0.1', short: 'Host' }];
    if (app.sel.db) t.push({ id: 'db', icon: 'database', label: 'Database: ' + app.sel.db, short: app.sel.db });
    if (app.sel.table || app.sel.newTable) t.push({ id: 'table', icon: 'table-properties', label: 'Table: ' + (app.sel.newTable ? 'Unnamed' : app.sel.table), short: app.sel.newTable ? 'New table' : app.sel.table });
    if (app.sel.table) t.push({ id: 'data', icon: 'table-2', label: 'Data', short: 'Data' });
    app.queries.forEach(function (q, i) {
      var label = q.title || (i === 0 ? 'Query' : 'Query #' + (i + 1));
      t.push({ id: q.id, icon: 'terminal', label: label, short: label.length > 14 ? label.slice(0, 13) + '…' : label, closable: app.queries.length > 1 });
    });
    return t;
  };
  app.mountPanel = function (id, el) {
    if (id === 'host') return SOL.ui.hostTab.mount(app, el);
    if (id === 'db') return SOL.ui.dbTab.mount(app, el);
    if (id === 'table') return SOL.ui.designer.mount(app, el);
    if (id === 'data') return SOL.ui.dataTab.mount(app, el);
    var q = app.queries.filter(function (x) { return x.id === id; })[0];
    return SOL.ui.queryTab.mount(app, el, q);
  };
  app.openTab = function (id) {
    if (id === 'data' && !app.sel.table) return;
    SOL.ui.tabs.render();
    SOL.ui.tabs.activate(id);
  };
  app.onTab = function () { renderStatus(); };
  app.markDesignerDirty = function (d) { app.designerDirty = d; };
  app.openQuery = function (text, title) {
    app.qSeq++;
    var q = { id: 'q' + app.qSeq, title: title || null, text: text || '' };
    app.queries.push(q);
    SOL.ui.tabs.render();
    SOL.ui.tabs.activate(q.id);
    app.persist();
    return q;
  };
  app.closeQuery = function (id) {
    if (app.queries.length < 2) return;
    var i = app.queries.findIndex(function (q) { return q.id === id; });
    if (i < 0) return;
    var q = app.queries[i];
    var go = function () {
      app.queries.splice(i, 1);
      SOL.ui.tabs.dropPanel(id);
      var wasActive = SOL.ui.tabs.active() === id;
      SOL.ui.tabs.render();
      if (wasActive) SOL.ui.tabs.activate(app.queries[Math.max(0, i - 1)].id);
      app.persist();
    };
    if ((q.text || '').trim().length > 40) {
      SOL.ui.dialogs.confirm({ title: 'Close this query tab?', body: '<p>The SQL in this tab will be lost.</p>', ok: 'Close tab' }).then(function (ok) { if (ok) go(); });
    } else go();
  };
  function activeQuery() {
    var a = SOL.ui.tabs.active();
    if (a && a.charAt(0) === 'q') return SOL.ui.tabs.panel(a);
    return null;
  }
  app.schemaForEditor = function () {
    var cat = app.engine.cat;
    return {
      current: app.engine.currentDbName(),
      dbs: cat.listDbs().map(function (d) {
        return { name: d.name, tables: cat.listTables(d).map(function (t) { return { name: t.name, rows: t.rows.length, columns: t.columns.map(function (c) { return { name: c.name, type: SOL.values.typeToSQL(c.type) }; }) }; }) };
      })
    };
  };

  /* ---------------- files ---------------- */
  app.saveText = function (name, text, okMsg) {
    var framed = (function () { try { return window.self !== window.top; } catch (e) { return true; } })();
    var inApp = /Zalo|FBAN|FBAV|Instagram|Line\//i.test(navigator.userAgent);
    if (framed || inApp || !D.download(name, text)) { SOL.ui.dialogs.showText(name, text); return; }
    SOL.toast(okMsg || 'Saved ' + name);
  };
  function loadFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { SOL.toast('That file is bigger than 5 MB. Pick a smaller .sql file.', 'error'); return; }
    var r = new FileReader();
    r.onload = function () {
      var text = String(r.result || '').replace(/^\uFEFF/, '');
      var q = activeQuery();
      var cur = q ? q.getText() : '';
      if (q && !cur.trim()) {
        q.setText(text);
        var meta = app.queries.filter(function (x) { return x.id === SOL.ui.tabs.active(); })[0];
        if (meta) { meta.title = file.name; SOL.ui.tabs.render(); }
      } else app.openQuery(text, file.name);
      SOL.log.note('Loaded SQL file ' + file.name + ' (' + text.split('\n').length + ' lines). Press F9 to run it.');
      SOL.toast('Loaded ' + file.name + '. Press F9 to run it, then F5 to refresh.', 'info', 4200);
    };
    r.onerror = function () { SOL.toast('Could not read that file', 'error'); };
    r.readAsText(file);
  }

  /* ---------------- actions ---------------- */
  var A = app.actions = {
    session: function () { SOL.dialog({ title: 'Session manager', icon: 'plug', body: '<p>You are connected to the practice server at <b>127.0.0.1</b> as <b>root</b>, port 3306.</p><p>Connected for ' + esc(uptime()) + '.</p>', buttons: [{ label: 'OK', value: 'ok', kind: 'primary' }] }); },
    refresh: function () {
      SOL.ui.tree.render(); SOL.ui.tabs.render();
      var a = SOL.ui.tabs.active(), p = SOL.ui.tabs.panel(a);
      if (p && p.refresh) p.refresh(true);
      SOL.ui.tabs.each(function (id, m) { if (id !== a && m && m.refresh && id !== 'data' && id !== 'table') m.refresh(); });
      renderStatus();
      SOL.toast('Refreshed', 'info', 1200);
    },
    newQuery: function () { app.openQuery(''); },
    loadSql: function () { var f = D.$('#fileInput'); f.value = ''; f.click(); },
    saveSql: function () {
      var a = SOL.ui.tabs.active();
      if (a === 'table') { var d = SOL.ui.tabs.panel('table'); if (d) d.save(); return; }
      var q = activeQuery();
      if (q) q.save(); else { app.openTab(app.queries[0].id); SOL.toast('Open a query tab to save its SQL', 'info'); }
    },
    run: function (selection) {
      var q = activeQuery();
      if (!q) { app.openTab(app.queries[app.queries.length - 1].id); q = activeQuery(); }
      if (q) q.run(!!selection);
    },
    runSelection: function () { A.run(true); },
    insertRow: function () { if (!app.sel.table) return; app.openTab('data'); var p = SOL.ui.tabs.panel('data'); if (p) p.insertRow(); },
    deleteRows: function () { var p = SOL.ui.tabs.panel('data'); if (p && SOL.ui.tabs.active() === 'data') p.deleteRows(); },
    exportSql: function () { SOL.ui.dialogs.exportDialog(app, null); },
    exportTable: function () { SOL.ui.dialogs.exportDialog(app, app.sel.table); },
    createDb: function () { SOL.ui.dialogs.createDatabase(app); },
    createTable: function () {
      if (!app.sel.db) { SOL.toast('Select a database first, then create a table in it', 'info'); return; }
      leaveDesigner().then(function (ok) {
        if (!ok) return;
        app.sel = { db: app.sel.db, table: null, newTable: true };
        SOL.ui.tree.render(); SOL.ui.tabs.render();
        var des = SOL.ui.tabs.panel('table');
        if (des) des.reset();
        app.openTab('table');
        var d2 = SOL.ui.tabs.panel('table');
        if (d2) { d2.show(); setTimeout(function () { d2.focusName(); }, 60); }
      });
    },
    createMenu: function (e, btn) {
      SOL.menu.open([{ label: 'Database…', icon: 'database', run: A.createDb }, { label: 'Table', icon: 'table-2', run: A.createTable, disabled: !app.sel.db }], btn || D.$('#createBtn'));
    },
    drop: function () {
      var s = app.sel;
      if (!s.db) return;
      var isTable = !!s.table;
      var name = isTable ? s.db + '.' + s.table : s.db;
      var n = isTable ? 0 : Object.keys(app.engine.cat.findDb(s.db).tables).length;
      SOL.ui.dialogs.confirm({
        title: 'Drop ' + (isTable ? 'table' : 'database') + ' ' + (isTable ? s.table : s.db) + '?', icon: 'trash-2', tone: 'danger', danger: true, ok: 'Drop', okIcon: 'trash-2',
        body: '<p>' + (isTable ? 'The table <b>' + esc(name) + '</b> and all its rows will be deleted.' : 'The database <b>' + esc(name) + '</b> and its ' + n + (n === 1 ? ' table' : ' tables') + ' will be deleted.') + ' This cannot be undone. Export it first if you may need it again.</p>'
      }).then(function (ok) {
        if (!ok) return;
        var sql = isTable ? 'DROP TABLE ' + Q(s.table) + ';' : 'DROP DATABASE ' + Q(s.db) + ';';
        if (isTable) useDb(s.db);
        var res = app.gui(sql, { title: 'Drop' });
        if (res.ok) {
          if (isTable) { app.sel = { db: s.db, table: null, newTable: false }; SOL.ui.tabs.render(); app.openTab('db'); }
          else { app.sel = { db: null, table: null, newTable: false }; SOL.ui.tabs.render(); app.openTab('host'); }
          SOL.ui.tree.render();
          SOL.toast((isTable ? 'Table ' : 'Database ') + name + ' dropped');
        }
      });
    },
    emptyTable: function () {
      var s = app.sel;
      if (!s.table) return;
      SOL.ui.dialogs.confirm({ title: 'Empty table ' + s.table + '?', icon: 'eraser', tone: 'danger', danger: true, ok: 'Empty table', body: '<p>All rows of <b>' + esc(s.db + '.' + s.table) + '</b> will be deleted. The table itself stays.</p>' })
        .then(function (ok) { if (ok) { var r = app.gui('TRUNCATE ' + Q(s.db) + '.' + Q(s.table) + ';'); if (r.ok) SOL.toast('Table ' + s.table + ' is now empty'); } });
    },
    loadSample: function () {
      var exists = app.engine.cat.findDb('mymusic');
      var go = function () {
        var sql = (exists ? 'DROP DATABASE `mymusic`;\n' : '') + SOL.samples.mymusic.sql.join('\n');
        var res = app.gui(sql, { title: 'Load sample' });
        if (!res.ok) return;
        SOL.ui.tree.expand('mymusic');
        app.sel = { db: 'mymusic', table: 'nhacsi', newTable: false };
        SOL.ui.tree.render(); SOL.ui.tabs.render();
        app.openTab('data');
        SOL.ui.tree.flash('mymusic');
        SOL.toast('Loaded mymusic: 5 tables with the lesson data');
      };
      if (exists) SOL.ui.dialogs.confirm({ title: 'Replace mymusic?', icon: 'database', tone: 'warn', ok: 'Replace', body: '<p>A database called <b>mymusic</b> already exists. Loading the sample drops it and creates it again with the lesson data. Your changes to it will be lost.</p>' }).then(function (ok) { if (ok) go(); });
      else go();
    },
    reset: function () {
      SOL.ui.dialogs.confirm({ title: 'Reset My SOL?', icon: 'rotate-ccw', tone: 'danger', danger: true, ok: 'Reset everything', body: '<p>All databases, query tabs and the SQL log in this browser will be deleted, and My SOL starts fresh.</p>' })
        .then(function (ok) { if (!ok) return; SOL.store.clear(); app.persist = function () {}; location.reload(); });
    },
    dismissRotate: function () {
      document.documentElement.classList.add('rotate-ok');
      sessionStorageSet('mysol.rotateOk', '1');
    },
    fullscreen: function () {
      closeFsAsk(false);
      SOL.device.toggleFullscreen().then(function (r) {
        if (r === 'focus-on') {
          app.setSidebar(false); app.ui.logOpen = false; applyUi();
          if (!sessionStorageGet('mysol.focusTip')) { SOL.toast('Focus mode: this browser has no full screen, so My SOL hides its extra bars. Add it to your Home Screen for full screen.', 'info', 5200); sessionStorageSet('mysol.focusTip', '1'); }
        }
        if (r === 'focus-off') { app.setSidebar(true); }
        paintFs();
      });
    },
    toggleSidebar: function () { app.setSidebar(D.$('#app').dataset.sidebar !== 'open'); },
    closeSidebar: function () { app.setSidebar(false); },
    toggleLog: function () { app.toggleLog(); },
    logCopy: function () { D.copyText(SOL.log.text()).then(function (ok) { SOL.toast(ok ? 'SQL log copied' : 'Copy is blocked in this browser', ok ? null : 'error'); }); },
    logClear: function () { SOL.log.clear(); },
    shortcuts: function () { SOL.ui.dialogs.shortcuts(); },
    about: function () { SOL.ui.dialogs.about(); },
    menu: function (e, btn) { SOL.menu.open([{ label: 'File', icon: 'file-code', sub: menus.file() }, { label: 'Query', icon: 'terminal', sub: menus.query() }, { label: 'Tools', icon: 'settings', sub: menus.tools() }, { label: 'Help', icon: 'circle-help', sub: menus.help() }], btn); }
  };
  function sessionStorageGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function sessionStorageSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  var menus = {
    file: function () {
      return [{ label: 'Session manager', icon: 'plug', run: A.session }, '-',
        { label: 'New query tab', icon: 'file-plus-2', kbd: mod + '+T', run: A.newQuery },
        { label: 'Load SQL file…', icon: 'file-up', kbd: mod + '+O', run: A.loadSql },
        { label: 'Save SQL file…', icon: 'save', kbd: mod + '+S', run: A.saveSql }, '-',
        { label: 'Reset My SOL…', icon: 'rotate-ccw', danger: true, run: A.reset }];
    },
    query: function () {
      return [{ label: 'Run', icon: 'play', kbd: 'F9', run: function () { A.run(false); } },
        { label: 'Run selection', icon: 'text-cursor-input', kbd: mod + '+F9', run: A.runSelection }, '-',
        { label: 'Examples from the lessons', icon: 'list', sub: SOL.ui.queryTab.EXAMPLES.map(function (ex) { return ex === '-' ? '-' : { label: ex.label, icon: 'terminal', run: function () { app.openQuery(ex.sql, null); } }; }) }];
    },
    tools: function () {
      return [{ label: 'Create database…', icon: 'database', run: A.createDb },
        { label: 'Create table', icon: 'table-2', run: A.createTable, disabled: !app.sel.db },
        { label: 'Load sample mymusic', icon: 'download', run: A.loadSample }, '-',
        { label: 'Export database as SQL…', icon: 'download', run: A.exportSql, disabled: !app.engine.cat.listDbs().length },
        { label: 'Refresh', icon: 'refresh-cw', kbd: 'F5', run: A.refresh }, '-',
        { label: SOL.device.isFullscreen() ? 'Exit full screen' : 'Full screen', icon: SOL.device.isFullscreen() ? 'minimize' : 'maximize', run: A.fullscreen }];
    },
    help: function () { return [{ label: 'Keyboard shortcuts', icon: 'keyboard', run: A.shortcuts }, { label: 'About My SOL', icon: 'info', run: A.about }]; }
  };

  /* ---------------- chrome: toolbar, status bar, splitters ---------------- */
  function tool(action, icon, tip, key, extra) {
    return '<button class="tool' + (extra && extra.cls ? ' ' + extra.cls : '') + '" type="button" data-action="' + action + '" data-tip="' + esc(tip) + '"' + (key ? ' data-key="' + esc(key) + '"' : '') + ' aria-label="' + esc(tip) + '"' + (extra && extra.id ? ' id="' + extra.id + '"' : '') + '>' + SOL.icon(icon, 18) + (extra && extra.label ? '<span class="tool__label">' + esc(extra.label) + '</span>' : '') + (extra && extra.kbd ? '<kbd class="wide-only">' + esc(extra.kbd) + '</kbd>' : '') + '</button>';
  }
  function buildToolbar() {
    var tb = D.$('#toolbar');
    /* Few buttons, each used often. The rest lives in the File / Query / Tools menus,
       in the Data tab's own bar and in right-click menus, as in HeidiSQL. */
    tb.innerHTML =
      tool('toggleSidebar', 'panel-left', 'Show or hide the tree', null, { cls: 'compact-only', id: 'sideBtn' }) +
      '<span class="toolbar__sep wide-only"></span>' +
      tool('refresh', 'refresh-cw', 'Refresh', 'F5') +
      tool('newQuery', 'file-plus-2', 'New query tab', mod + '+T') +
      tool('loadSql', 'file-up', 'Load SQL file', mod + '+O', { cls: 'narrow-hide' }) +
      tool('saveSql', 'save', 'Save SQL file', mod + '+S', { cls: 'narrow-hide' }) +
      tool('run', 'play', 'Run', 'F9', { cls: 'tool--run', label: 'Run', kbd: 'F9' }) +
      tool('exportSql', 'download', 'Export database as SQL', null, { cls: 'narrow-hide' }) +
      '<span class="toolbar__spacer compact-only"></span>' +
      tool('toggleLog', 'scroll-text', 'SQL log', null, { cls: 'compact-only' }) +
      tool('fullscreen', 'maximize', 'Full screen', null, { cls: 'compact-only', id: 'fsTool' }) +
      tool('menu', 'ellipsis', 'Menu', null, { cls: 'compact-only' });
    D.$('#createBtn').innerHTML = SOL.icon('plus', 18);
    D.$('#sideFoot').innerHTML = '<button class="btn btn--sm" type="button" data-action="loadSample">' + SOL.icon('database', 15) + 'Load sample mymusic</button>';
    paintFs();
  }
  function paintFs() {
    var on = SOL.device.isFullscreen() || document.documentElement.classList.contains('is-focus');
    var ic = SOL.icon(on ? 'minimize' : 'maximize', 18);
    ['#fsTop', '#fsTool'].forEach(function (s) { var b = D.$(s); if (b) { b.innerHTML = ic; b.dataset.tip = on ? 'Exit full screen' : 'Full screen'; b.setAttribute('aria-label', b.dataset.tip); } });
  }
  function uptime() {
    if (!app.connectedAt) return '0 min';
    var s = Math.floor((Date.now() - app.connectedAt) / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ' h ' : '') + m + ' min';
  }
  function renderStatus() {
    var st = D.$('#status');
    if (!st || !app.engine) return;
    var cat = app.engine.cat, d = app.sel.db ? cat.findDb(app.sel.db) : null;
    var t = d && app.sel.table ? d.tables[app.sel.table.toLowerCase()] : null;
    st.innerHTML = '<span>' + SOL.icon('plug', 13) + 'Connected: <b>' + esc(uptime()) + '</b></span>' +
      '<span>MySQL <b>8.0</b> (My SOL)</span>' +
      (d ? '<span>' + SOL.icon('database', 13) + '<b>' + esc(d.name) + '</b>' + (t ? '.' + esc(t.name) + ' <b class="num">' + t.rows.length + '</b> rows' : ' ' + Object.keys(d.tables).length + ' tables') + '</span>' : '') +
      '<span class="statusbar__spacer"></span>' +
      saveStatus();
  }
  function saveStatus() {
    var s = SOL.store.status();
    if (s === 'saved') return '<span>' + SOL.icon('check', 13) + 'Saved in this browser</span>';
    var text = s === 'blocked' ? 'Not saved: this browser blocks storage' : s === 'failed' ? 'Not saved: browser storage is full' : 'Not saved: changed in another tab';
    return '<span class="statusbar__warn">' + SOL.icon('triangle-alert', 13) + text + '</span>';
  }
  setInterval(function () { if (app.connectedAt) renderStatus(); }, 60000);

  function applyUi() {
    var el = D.$('#app');
    el.dataset.sidebar = app.ui.sidebarOpen === false ? 'closed' : 'open';
    if (SOL.device.isNarrow() && !app._userOpenedDrawer) el.dataset.sidebar = 'closed';
    el.dataset.log = app.ui.logOpen === false || (SOL.device.isCompact() && !app._logSheet) ? 'closed' : 'open';
    if (app.ui.sidebarW) el.style.setProperty('--sidebar-w', app.ui.sidebarW + 'px');
    if (app.ui.logH) D.$('#log').style.setProperty('--log-h', app.ui.logH + 'px');
    var sb = D.$('#sideBtn'); if (sb) sb.setAttribute('aria-pressed', el.dataset.sidebar === 'open');
    var lt = D.$('#logToggle'); if (lt) lt.innerHTML = SOL.icon(el.dataset.log === 'open' ? 'chevron-down' : 'chevron-up', 16);
    requestAnimationFrame(function () { var ink = SOL.ui.tabs; if (ink) window.dispatchEvent(new Event('resize')); });
  }
  app.setSidebar = function (open) {
    if (SOL.device.isNarrow()) { app._userOpenedDrawer = open; D.$('#app').dataset.sidebar = open ? 'open' : 'closed'; var sb = D.$('#sideBtn'); if (sb) sb.setAttribute('aria-pressed', open); return; }
    app.ui.sidebarOpen = open; applyUi(); app.persist();
  };
  app.toggleLog = function () {
    if (SOL.device.isCompact()) { app._logSheet = !app._logSheet; app.ui.logOpen = true; applyUi(); if (app._logSheet) { var b = D.$('#logBody'); b.scrollTop = b.scrollHeight; } return; }
    app.ui.logOpen = !(app.ui.logOpen !== false); applyUi(); app.persist();
  };
  function splitters() {
    D.drag(D.$('#splitSide'), function () { return D.$('#sidebar').getBoundingClientRect().width; }, function (dx, dy, base) {
      var w = Math.max(170, Math.min(Math.round(window.innerWidth * 0.45), base + dx));
      app.ui.sidebarW = w; D.$('#app').style.setProperty('--sidebar-w', w + 'px');
    }, function () { app.persist(); window.dispatchEvent(new Event('resize')); });
    D.drag(D.$('#splitLog'), function () { return D.$('#log').getBoundingClientRect().height; }, function (dx, dy, base) {
      var h = Math.max(80, Math.min(Math.round(window.innerHeight * 0.6), base - dy));
      app.ui.logH = h; app.ui.logOpen = true; D.$('#log').style.setProperty('--log-h', h + 'px'); D.$('#app').dataset.log = 'open';
    }, function () { app.persist(); });
  }

  /* ---------------- keyboard ---------------- */
  function keys(e) {
    var m = e.ctrlKey || e.metaKey;
    if (SOL.dialogOpen()) return;
    if (e.key === 'F9') { e.preventDefault(); if (m || e.shiftKey) A.runSelection(); else A.run(false); return; }
    if (e.key === 'F5' && !m) { e.preventDefault(); A.refresh(); return; }
    if (m && !e.shiftKey && !e.altKey) {
      var k = e.key.toLowerCase();
      if (k === 'o') { e.preventDefault(); A.loadSql(); return; }
      if (k === 's') { e.preventDefault(); A.saveSql(); return; }
      if (k === 't' && !D.isMac()) { e.preventDefault(); A.newQuery(); return; }
      if (k === 'enter') { var q = activeQuery(); if (q) { e.preventDefault(); A.run(false); } return; }
    }
    if (e.key === 'Escape' && D.$('#app').dataset.sidebar === 'open' && SOL.device.isNarrow()) app.setSidebar(false);
    if (e.key === 'Escape' && app._logSheet) { app._logSheet = false; applyUi(); }
  }

  /* ---------------- menubar ---------------- */
  function menubar() {
    var bar = D.$('.menubar'), openBtn = null;
    function openFor(btn, kb) {
      D.$$('button', bar).forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
      btn.setAttribute('aria-expanded', 'true');
      openBtn = btn;
      SOL.menu.open(menus[btn.dataset.menu](), btn, {
        keyboard: kb, returnFocus: btn,
        onClose: function () { btn.setAttribute('aria-expanded', 'false'); if (openBtn === btn) openBtn = null; },
        onArrow: function (d) { var all = D.$$('button', bar), i = all.indexOf(btn); openFor(all[(i + d + all.length) % all.length], true); }
      });
    }
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-menu]');
      if (!b) return;
      if (openBtn === b) { SOL.menu.close(); return; }
      openFor(b, e.detail === 0);
    });
    bar.addEventListener('pointerover', function (e) {
      var b = e.target.closest('button[data-menu]');
      if (b && openBtn && openBtn !== b) openFor(b, false);
    });
  }

  /* ---------------- start ---------------- */
  /* A small card in the corner, once per visit, offering full screen. */
  var fsAsk = null;
  function askFullscreen() {
    if (fsAsk || !SOL.device.canFullscreen() || SOL.device.isFullscreen()) return;
    if (sessionStorageGet('mysol.fsAsked')) return;
    var until = +(localGet('mysol.fsSnooze') || 0);
    if (until > Date.now()) return;
    sessionStorageSet('mysol.fsAsked', '1');
    fsAsk = D.h('<div class="fsask" role="dialog" aria-labelledby="fsAskT">' +
      '<span class="fsask__ic">' + SOL.icon('maximize', 18) + '</span>' +
      '<div class="fsask__text"><b id="fsAskT">Use full screen?</b><span>More room for your tables and queries.</span></div>' +
      '<div class="fsask__btns"><button class="btn btn--sm btn--ghost" type="button" data-fs="no">Not now</button>' +
      '<button class="btn btn--sm btn--primary" type="button" data-action="fullscreen">Full screen</button></div></div>');
    document.body.appendChild(fsAsk);
    fsAsk.querySelector('[data-fs="no"]').addEventListener('click', function () {
      localSet('mysol.fsSnooze', String(Date.now() + 3 * 864e5));   /* ask again in 3 days */
      closeFsAsk(true);
    });
    fsAsk._t = setTimeout(function () { closeFsAsk(true); }, 14000);
  }
  function closeFsAsk() {
    if (!fsAsk) return;
    var el = fsAsk; fsAsk = null; clearTimeout(el._t);
    D.leave(el, 'is-leaving', 220);
  }
  function localGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function localSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  app.connect = function () {
    D.$('#app').dataset.connected = 'true';
    setTimeout(askFullscreen, 1400);
    if (!app.connectedAt) app.connectedAt = Date.now();
    SOL.log.note('Connected to 127.0.0.1 as root. Server: MySQL 8.0 compatible (My SOL practice server).');
    renderStatus();
    var a = SOL.ui.tabs.active();
    setTimeout(function () { var p = SOL.ui.tabs.panel(a); if (p && p.show && a !== 'data') p.show(); }, 30);
  };

  /* Open the saved work. If it cannot be opened, keep it aside and fall back to the
     previous visit's copy, then to a fresh start, and say what happened. */
  function openSaved(saved) {
    app.engine = new SOL.Engine(saved && saved.state ? saved.state : undefined);
    app.engine.run('SELECT 1;');
    if (saved && saved.ui) app.ui = Object.assign(app.ui, saved.ui);
    else if (window.innerWidth < 800) app.ui.sidebarOpen = false;
    app.queries = saved && Array.isArray(saved.queries) && saved.queries.length ? saved.queries.filter(function (q) { return q && typeof q.id === 'string'; }) : [];
    if (!app.queries.length) app.queries = [{ id: 'q1', title: null, text: '' }];
    app.qSeq = saved && saved.qSeq ? saved.qSeq : app.queries.length;
    app.sel = { db: null, table: null, newTable: false };
    if (saved && saved.sel && saved.sel.db && app.engine.cat.findDb(saved.sel.db)) {
      app.sel.db = app.engine.cat.findDb(saved.sel.db).name;
      var d = app.engine.cat.findDb(saved.sel.db);
      if (saved.sel.table && d.tables[saved.sel.table.toLowerCase()]) app.sel.table = d.tables[saved.sel.table.toLowerCase()].name;
    }
  }

  /* Saved data can have the right databases but odd leftovers (queries, tabs, layout of
     the wrong type). Coerce those to safe shapes so one bad field cannot stop the app. */
  function cleanSaved(d) {
    if (!d || typeof d !== 'object') return d;
    var isObj = function (x) { return x && typeof x === 'object' && !Array.isArray(x); };
    d.queries = (Array.isArray(d.queries) ? d.queries : []).filter(function (q) { return q && typeof q.id === 'string'; })
      .map(function (q) { return { id: q.id, title: typeof q.title === 'string' ? q.title : null, text: typeof q.text === 'string' ? q.text : '' }; });
    d.expanded = Array.isArray(d.expanded) ? d.expanded.filter(function (k) { return typeof k === 'string'; }) : [];
    if (!isObj(d.ui)) delete d.ui;
    if (!isObj(d.sel)) delete d.sel;
    if (typeof d.active !== 'string') delete d.active;
    if (!Array.isArray(d.log)) delete d.log;
    if (typeof d.qSeq !== 'number') delete d.qSeq;
    return d;
  }
  /* Starting up failed with data that looked valid: keep it aside, put the previous
     visit's copy back (or start fresh), and reload once. */
  function recoverAndReload(saved) {
    var backup = SOL.store.reject(saved), note = 'started-fresh';
    try {
      if (backup) { localStorage.setItem('mysol.v1', JSON.stringify(backup)); note = 'restored-backup'; }
      else localStorage.removeItem('mysol.v1');
      sessionStorage.setItem('mysol.recovering', note);
    } catch (e) { return false; }
    location.reload();
    return true;
  }

  function boot() {
    if (sessionStorageGet('mysol.rotateOk')) document.documentElement.classList.add('rotate-ok');
    var loaded = SOL.store.load(), saved = cleanSaved(loaded.data), notice = loaded.problem;
    var recovered = sessionStorageGet('mysol.recovering');
    if (recovered) { try { sessionStorage.removeItem('mysol.recovering'); } catch (e) { /* ignore */ } notice = recovered; }
    try { openSaved(saved); }
    catch (err) {
      var backup = saved ? SOL.store.reject(saved) : null;
      try { openSaved(backup); notice = backup ? 'restored-backup' : 'started-fresh'; saved = backup; }
      catch (err2) { openSaved(null); notice = 'started-fresh'; saved = null; }
    }
    try {
      if (saved && saved.expanded) SOL.ui.tree.setExpanded(saved.expanded);

      buildToolbar();
      SOL.log.init(app);
      if (saved && saved.log) { try { SOL.log.restore(saved.log); } catch (e) { /* the log is only a record */ } }
      SOL.ui.tree.init(app);
      SOL.ui.tabs.init(app);
      SOL.ui.tree.render();
      if (saved && saved.active) SOL.ui.tabs.setActive(saved.active);
      SOL.ui.tabs.render();
      applyUi();
      splitters();
      menubar();
      renderStatus();
    } catch (err) {
      if (saved && !recovered && recoverAndReload(saved)) return;
      throw err;
    }

    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-action]');
      if (!b || b.disabled) return;
      var fn = A[b.dataset.action];
      if (fn) { e.preventDefault(); fn(e, b); }
    });
    document.addEventListener('keydown', keys);
    D.$('#fileInput').addEventListener('change', function (e) { loadFile(e.target.files && e.target.files[0]); });
    document.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
    document.addEventListener('drop', function (e) { var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) { e.preventDefault(); loadFile(f); } });
    document.addEventListener('fullscreenchange', paintFs);
    document.addEventListener('webkitfullscreenchange', paintFs);
    SOL.device.onChange(function (changed) { if (changed) applyUi(); paintFs(); });
    window.addEventListener('beforeunload', function () { SOL.store.flush(); });

    SOL.store.onStatus(renderStatus);
    SOL.store.onConflict(conflict);
    if (saved) app.connect(); else SOL.ui.session.open(app);
    if (notice === 'restored-backup') SOL.toast('Your saved work could not be opened, so My SOL opened the copy from your previous visit. The unreadable copy was kept in this browser.', 'error', 9000);
    else if (notice === 'started-fresh') SOL.toast('Your saved work could not be opened, so My SOL started fresh. The unreadable copy was kept in this browser.', 'error', 9000);
  }

  /* Another tab saved newer work: ask instead of overwriting it. */
  var conflictOpen = false;
  function conflict() {
    if (conflictOpen) return;
    conflictOpen = true;
    SOL.dialog({
      title: 'My SOL changed in another tab', icon: 'copy',
      body: '<p>You have My SOL open in more than one tab, and the other tab saved newer work. Load the newer work here, or keep this tab\'s version and replace the other one.</p>',
      buttons: [{ label: 'Keep this tab', value: 'keep' }, { label: 'Load newer work', value: 'load', kind: 'primary' }]
    }).then(function (v) {
      conflictOpen = false;
      if (v === 'load') { SOL.store.freeze(); location.reload(); }
      else if (v === 'keep') SOL.store.overwrite();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window.SOL = window.SOL || {});
