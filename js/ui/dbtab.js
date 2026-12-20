/* My SOL Database tab: the tables of the selected database. */
(function (SOL) {
  'use strict';
  var D = SOL.dom;

  function mount(app, el) {
    el.innerHTML = '<div class="listpane"><div class="bar"><div class="bar__title"></div><span class="bar__spacer"></span>' +
      '<button class="btn btn--sm" type="button" data-action="createTable">' + SOL.icon('plus', 15) + 'Create table</button>' +
      '<button class="tool" type="button" data-action="exportSql" data-tip="Export database as SQL">' + SOL.icon('download', 17) + '</button></div><div style="min-height:0;display:grid"><div></div></div></div>';
    var title = el.querySelector('.bar__title'), wrap = el.querySelector('.listpane > div:last-child > div');
    var tables = [];
    var grid = new SOL.ui.Grid(wrap, {
      emptyRows: '<strong>This database has no tables yet</strong><span>Create the first table, or run CREATE TABLE in a Query tab.</span><button class="btn btn--primary btn--sm" type="button" data-action="createTable">' + SOL.icon('plus', 15) + 'Create table</button>',
      onEdit: function (r) { if (tables[r]) { app.selectTable(app.sel.db, tables[r].name); app.openTab('table'); } },
      onContext: function (at, r) {
        if (r == null || !tables[r]) return;
        app.selectTable(app.sel.db, tables[r].name, { stay: true });
        SOL.menu.open([
          { label: 'Edit table', icon: 'table-properties', run: function () { app.openTab('table'); } },
          { label: 'Show data', icon: 'table-2', run: function () { app.openTab('data'); } },
          { label: 'Export table as SQL…', icon: 'download', run: app.actions.exportTable }, '-',
          { label: 'Empty table…', icon: 'eraser', danger: true, run: app.actions.emptyTable },
          { label: 'Drop…', icon: 'trash-2', danger: true, run: app.actions.drop }], at);
      },
      format: function (v, col, r, c) { if (c === 2) return { text: v, cls: 'n' }; return null; }
    });
    function refresh() {
      var cat = app.engine.cat, db = app.sel.db ? cat.findDb(app.sel.db) : null;
      if (!db) { grid.set([], []); title.textContent = ''; return; }
      tables = cat.listTables(db);
      title.innerHTML = D.esc(db.name) + ' <small>' + tables.length + (tables.length === 1 ? ' table' : ' tables') + '</small>';
      var cols = ['Name', 'Rows', 'Size', 'Created', 'Updated', 'Engine', 'Comment'].map(function (n, i) { return { name: n, kind: i === 1 ? 'int' : 'str', icon: i === 0 ? { name: 'table-2' } : null }; });
      cols[0].icon = null;
      grid.set(cols, tables.map(function (t) {
        var size = 16384 + t.rows.reduce(function (n, r) { return n + JSON.stringify(r).length; }, 0);
        return [t.name, t.rows.length, SOL.ui.hostTab.fmtSize(size), t.created || null, t.updated || null, t.engine || 'InnoDB', t.comment || ''];
      }), { keepScroll: true });
      var i = app.sel.table ? tables.findIndex(function (t) { return t.name.toLowerCase() === app.sel.table.toLowerCase(); }) : -1;
      if (i >= 0) grid.selectRows([i]);
    }
    return { show: refresh, refresh: refresh };
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.dbTab = { mount: mount };
})(window.SOL = window.SOL || {});
