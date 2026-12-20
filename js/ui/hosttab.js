/* My SOL Host tab: the list of databases on the server and server variables. */
(function (SOL) {
  'use strict';
  var D = SOL.dom;

  function sizeOfDb(d) {
    var b = 0;
    Object.keys(d.tables).forEach(function (k) { var t = d.tables[k]; b += 16384 + t.rows.reduce(function (n, r) { return n + JSON.stringify(r).length; }, 0); });
    return b;
  }
  function fmtSize(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MiB' : (b / 1024).toFixed(1) + ' KiB'; }

  function mount(app, el) {
    var view = 'databases';
    el.innerHTML = '<div class="listpane"><div class="bar"><div class="seg" role="tablist"></div><span class="bar__spacer"></span>' +
      '<button class="btn btn--sm" type="button" data-action="createDb">' + SOL.icon('plus', 15) + 'Create database</button></div><div class="host-body" style="min-height:0;display:grid"></div></div>';
    var seg = el.querySelector('.seg'), body = el.querySelector('.host-body');
    var wrap = document.createElement('div');
    body.appendChild(wrap);
    var dbs = [];
    var grid = new SOL.ui.Grid(wrap, {
      emptyRows: '<strong>No databases yet</strong><span>Load the sample database, or create your own.</span><button class="btn btn--primary btn--sm" type="button" data-action="loadSample">' + SOL.icon('database', 15) + 'Load sample mymusic</button>',
      onEdit: function (r) { if (view === 'databases' && dbs[r]) { app.selectDb(dbs[r].name); app.openTab('db'); } },
      onFocusRow: function () {},
      onContext: function (at, r) {
        if (view !== 'databases' || r == null || !dbs[r]) return;
        app.selectDb(dbs[r].name);
        SOL.menu.open([
          { label: 'Open', icon: 'database', run: function () { app.openTab('db'); } },
          { label: 'Create new table', icon: 'plus', run: app.actions.createTable },
          { label: 'Export database as SQL…', icon: 'download', run: app.actions.exportSql }, '-',
          { label: 'Drop…', icon: 'trash-2', danger: true, run: app.actions.drop }], at);
      }
    });
    seg.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) { view = b.dataset.v; refresh(); } });

    function refresh() {
      var cat = app.engine.cat;
      dbs = cat.listDbs();
      seg.innerHTML = '<button type="button" role="tab" data-v="databases" aria-selected="' + (view === 'databases') + '">Databases <span class="count">' + dbs.length + '</span></button>' +
        '<button type="button" role="tab" data-v="variables" aria-selected="' + (view === 'variables') + '">Variables</button>';
      if (view === 'databases') {
        var cols = ['Database', 'Size', 'Items', 'Last modification', 'Tables', 'Default collation'].map(function (n, i) { return { name: n, kind: i === 2 || i === 4 ? 'int' : 'str' }; });
        grid.set(cols, dbs.map(function (d) {
          var tables = cat.listTables(d);
          var last = tables.reduce(function (m, t) { var x = t.updated || t.created; return x > m ? x : m; }, d.created || '');
          return [d.name, fmtSize(sizeOfDb(d)), tables.length, last || null, tables.length, d.collation];
        }));
        grid.o.format = function (v, col, r, c) { if (c === 1) return { text: v, cls: 'n' }; return null; };
      } else {
        grid.o.format = null;
        var names = Object.keys(SOL.catalog.SYS_DEFAULTS).sort();
        grid.set([{ name: 'Variable', kind: 'str' }, { name: 'Value', kind: 'str' }], names.map(function (n) { return [n, String(cat.sysVar(n))]; }));
      }
    }
    return { show: refresh, refresh: refresh };
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.hostTab = { mount: mount, fmtSize: fmtSize };
})(window.SOL = window.SOL || {});
