/* My SOL Query tab (lessons 14, 21, 23): SQL editor with highlighting and column
 * completion, Run (F9) for the whole text or Run selection (Ctrl+F9), several
 * statements split by ';', a result tab per SELECT, and clear error messages. */
(function (SOL) {
  'use strict';
  var D = SOL.dom, esc = D.esc, V = SOL.values;

  var EXAMPLES = [
    { label: 'Lesson 17: all composers', sql: 'SELECT * FROM nhacsi;' },
    { label: 'Lesson 21: LIKE and ORDER BY', sql: "SELECT idNhacsi, tenNhacsi\nFROM nhacsi\nWHERE tenNhacsi LIKE 'P%'\nORDER BY tenNhacsi;" },
    { label: 'Lesson 21: AND, OR and brackets', sql: "SELECT *\nFROM nhacsi\nWHERE tenNhacsi LIKE 'P%' AND (idNhacsi = 2 OR idNhacsi = 6);" },
    { label: 'Lesson 23: join 2 tables with AS', sql: 'SELECT bannhac.tenBannhac, bannhac.idNhacsi AS idNS_BN, nhacsi.idNhacsi AS idNS_NS, nhacsi.tenNhacsi\nFROM bannhac\nINNER JOIN nhacsi ON bannhac.idNhacsi = nhacsi.idNhacsi;' },
    { label: 'Lesson 23: join 3 tables', sql: 'SELECT banthuam.idBanthuam, bannhac.tenBannhac, casi.tenCasi\nFROM banthuam\nINNER JOIN bannhac ON banthuam.idBannhac = bannhac.idBannhac\nINNER JOIN casi ON banthuam.idCasi = casi.idCasi;' },
    { label: 'Lesson 23: join 5 tables', sql: 'SELECT banthuam.idBanthuam, bannhac.tenBannhac, theloai.tenTheloai, nhacsi.tenNhacsi, casi.tenCasi\nFROM banthuam\nINNER JOIN bannhac ON banthuam.idBannhac = bannhac.idBannhac\nINNER JOIN theloai ON bannhac.idTheloai = theloai.idTheloai\nINNER JOIN nhacsi ON bannhac.idNhacsi = nhacsi.idNhacsi\nINNER JOIN casi ON banthuam.idCasi = casi.idCasi;' },
    { label: 'Lesson 23: join with WHERE', sql: "SELECT banthuam.idBanthuam, bannhac.tenBannhac, nhacsi.tenNhacsi AS tenTacgia, casi.tenCasi\nFROM banthuam\nINNER JOIN bannhac ON banthuam.idBannhac = bannhac.idBannhac\nINNER JOIN theloai ON bannhac.idTheloai = theloai.idTheloai\nINNER JOIN nhacsi ON bannhac.idNhacsi = nhacsi.idNhacsi\nINNER JOIN casi ON banthuam.idCasi = casi.idCasi\nWHERE casi.tenCasi = 'Lê Dung' AND theloai.tenTheloai = 'Nhạc cách mạng';" },
    '-',
    { label: 'Lesson 14: average with AVG', sql: 'SELECT AVG(idNhacsi) AS trungBinh FROM nhacsi;' },
    { label: 'Lesson 14: INSERT, UPDATE, DELETE', sql: "INSERT INTO casi (tenCasi) VALUES ('Thu Hiền');\nUPDATE casi SET tenCasi = 'NSND Thu Hiền' WHERE tenCasi = 'Thu Hiền';\nSELECT * FROM casi;" },
    { label: 'Lesson 14: GRANT and REVOKE', sql: "GRANT SELECT, INSERT ON mymusic.* TO 'hocsinh'@'localhost';\nREVOKE INSERT ON mymusic.* FROM 'hocsinh'@'localhost';" },
    '-',
    { label: 'Lesson 22: delete a parent row (error 1451)', sql: 'DELETE FROM nhacsi WHERE idNhacsi = 2;' },
    { label: 'Lesson 22: unknown parent (error 1452)', sql: "INSERT INTO bannhac (tenBannhac, idNhacsi, idTheloai) VALUES ('Bài mới', 999, 1);" },
    { label: 'Lesson 20: same song twice (error 1062)', sql: "INSERT INTO bannhac (tenBannhac, idNhacsi, idTheloai) VALUES ('Trường ca sông Lô', 2, 1);" }
  ];

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  function mount(app, el, q) {
    el.innerHTML = '<div class="qpane">' +
      '<div class="bar">' +
      '<button class="btn btn--sm btn--run" type="button" data-q="run" data-tip="Run all statements" data-key="F9">' + SOL.icon('play', 15) + 'Run</button>' +
      '<button class="tool" type="button" data-q="runSel" data-tip="Run selection" data-key="Ctrl+F9" aria-label="Run selection">' + SOL.icon('text-cursor-input', 17) + '<span class="tool__label wide-only">Run selection</span></button>' +
      '<span class="bar__sep"></span>' +
      '<button class="tool" type="button" data-action="loadSql" data-tip="Load SQL file" data-key="Ctrl+O" aria-label="Load SQL file">' + SOL.icon('file-up', 17) + '</button>' +
      '<button class="tool" type="button" data-q="save" data-tip="Save SQL file" data-key="Ctrl+S" aria-label="Save SQL file">' + SOL.icon('save', 17) + '</button>' +
      '<button class="tool" type="button" data-q="clear" data-tip="Clear query" aria-label="Clear query">' + SOL.icon('eraser', 17) + '</button>' +
      '<span class="bar__spacer"></span>' +
      '<button class="btn btn--sm btn--ghost" type="button" data-q="examples" aria-haspopup="menu">' + SOL.icon('list', 15) + '<span>Examples</span>' + SOL.icon('chevron-down', 14) + '</button>' +
      '</div>' +
      '<div class="ed-host" style="min-height:0;display:grid"></div>' +
      '<div class="splitter splitter--h" role="separator" aria-orientation="horizontal" aria-label="Resize editor"></div>' +
      '<div class="results"><div class="results__tabs" role="tablist"></div><div class="res-host" style="min-height:0;display:grid"></div><div class="results__msg"></div></div></div>';
    var pane = el.querySelector('.qpane');
    var editor = new SOL.ui.Editor(el.querySelector('.ed-host'), {
      value: q.text || '',
      placeholder: 'Type SQL here, for example SELECT * FROM nhacsi;   Run with F9',
      onChange: function (v) { q.text = v; app.persist(); },
      schema: function () { return app.schemaForEditor(); }
    });
    var rtabs = el.querySelector('.results__tabs'), resHost = el.querySelector('.res-host'), msgEl = el.querySelector('.results__msg');
    var gridEl = document.createElement('div');
    resHost.appendChild(gridEl);
    var results = [], active = 0, sort = null;
    var grid = new SOL.ui.Grid(gridEl, {
      onSort: function (c) {
        if (!sort || sort.c !== c) sort = { c: c, dir: 'ASC' }; else if (sort.dir === 'ASC') sort.dir = 'DESC'; else sort = null;
        showResult();
      },
      emptyRows: '<strong>Empty result</strong><span>The query ran, but no rows matched.</span>'
    });
    if (q.split) pane.style.setProperty('--q-edit', q.split);
    D.drag(el.querySelector('.splitter'), function () { return el.querySelector('.ed-host').getBoundingClientRect().height; }, function (dx, dy, base) {
      var total = pane.getBoundingClientRect().height - 44;
      var pct = Math.max(15, Math.min(85, (base + dy) / total * 100));
      q.split = pct.toFixed(1) + '%';
      pane.style.setProperty('--q-edit', q.split);
    }, function () { app.persist(); });

    var maxBtnHtml = function () { return '<span class="grow"></span><button class="tool" type="button" data-max data-tip="' + (pane.classList.contains('is-max') ? 'Show the editor' : 'Results only') + '" aria-label="' + (pane.classList.contains('is-max') ? 'Show the editor' : 'Results only') + '">' + SOL.icon(pane.classList.contains('is-max') ? 'minimize' : 'maximize', 16) + '</button>'; };
    function setMax(on) {
      pane.classList.toggle('is-max', on);
      var b = rtabs.querySelector('[data-max]');
      if (b) b.outerHTML = maxBtnHtml().replace('<span class="grow"></span>', '');
      if (!on) editor.focus();
    }
    function idle() {
      pane.classList.remove('is-max');
      rtabs.innerHTML = '';
      gridEl.innerHTML = '<div class="results__idle"><span>Results show up here.</span><div class="keys"><span><kbd>F9</kbd> Run</span><span><kbd>Ctrl</kbd><kbd>F9</kbd> Run selection</span><span><kbd>Ctrl</kbd><kbd>Space</kbd> Suggest names</span></div></div>';
      msgEl.innerHTML = '';
      msgEl.className = 'results__msg';
    }
    idle();

    function showResult() {
      var r = results[active];
      rtabs.querySelectorAll('.rtab').forEach(function (b, i) { b.setAttribute('aria-selected', i === active); });
      if (!r) return;
      var rows = r.rows.slice();
      if (sort && sort.c < r.columns.length) {
        rows = rows.map(function (x, i) { return { x: x, i: i }; }).sort(function (a, b) { var c = V.sortCompare(a.x[sort.c], b.x[sort.c]); if (c) return sort.dir === 'DESC' ? -c : c; return a.i - b.i; }).map(function (o) { return o.x; });
      }
      grid.o.sort = sort;
      grid.set(r.columns, rows, { arrive: true });
    }
    rtabs.addEventListener('click', function (e) { if (e.target.closest('[data-max]')) { setMax(!pane.classList.contains('is-max')); return; } var b = e.target.closest('.rtab'); if (!b) return; active = +b.dataset.i; sort = null; showResult(); });

    function run(selectionOnly) {
      var text = selectionOnly ? editor.getSelection() : editor.getValue();
      if (selectionOnly && !text.trim()) { SOL.toast('Select some SQL first, then run the selection', 'info'); return; }
      if (!text.trim()) { SOL.toast('Type a SQL statement first, for example SELECT * FROM nhacsi;', 'info'); editor.focus(); return; }
      var t0 = performance.now();
      var out = app.run(text, { source: 'query' });
      var ms = performance.now() - t0;
      results = [];
      var affected = 0, found = 0, notes = [];
      out.items.forEach(function (it) {
        if (!it.result) return;
        if (it.result.kind === 'rows') { results.push({ columns: it.result.columns, rows: it.result.rows, sql: it.sql }); found += it.result.rows.length; }
        else { affected += it.result.affected || 0; if (it.result.note) notes.push(it.result.note); }
      });
      sort = null;
      active = 0;
      if (results.length) {
        rtabs.innerHTML = results.map(function (r, i) {
          return '<button type="button" class="rtab" role="tab" data-i="' + i + '" aria-selected="' + (i === 0) + '">Result #' + (i + 1) + ' <small class="num">' + r.rows.length + 'r × ' + r.columns.length + 'c</small></button>';
        }).join('') + maxBtnHtml();
        if (SOL.device.isCompact()) setMax(true);
        showResult();
        D.play(resHost, 'is-entering');
      } else {
        rtabs.innerHTML = '';
        pane.classList.remove('is-max');
        gridEl.innerHTML = '<div class="results__idle"><span>' + (out.error ? 'No result to show.' : notes.length ? esc(notes[notes.length - 1]) : 'Done. This statement does not return rows.') + '</span></div>';
      }
      var done = out.items.filter(function (it) { return it.result; }).length;
      var secs = (ms / 1000).toFixed(3);
      if (out.error) {
        msgEl.className = 'results__msg is-error';
        msgEl.innerHTML = SOL.icon('circle-x', 15) + '<span>' + esc(out.error.title() + ': ' + out.error.message) + '</span>';
        app.showError(out.error, out.items[out.items.length - 1].sql, { index: out.items.length, total: out.count });
      } else {
        msgEl.className = 'results__msg is-fresh';
        msgEl.innerHTML = SOL.icon('circle-check', 15) + '<span class="num">' + esc(plural(done, 'query', 'queries') + ' run. Affected rows: ' + affected + '. Found rows: ' + found + '. Duration: ' + secs + ' sec.') + '</span>';
      }
    }

    function save() {
      var name = (q.title && /\.sql$/i.test(q.title) ? q.title : (q.title || 'query').replace(/[^\w#-]+/g, '_') + '.sql');
      app.saveText(name, editor.getValue());
    }
    el.querySelector('.bar').addEventListener('click', function (e) {
      var b = e.target.closest('[data-q]');
      if (!b) return;
      var x = b.dataset.q;
      if (x === 'run') run(false);
      else if (x === 'runSel') run(true);
      else if (x === 'save') save();
      else if (x === 'clear') { editor.setValue(''); idle(); editor.focus(); }
      else if (x === 'examples') {
        SOL.menu.open(EXAMPLES.map(function (ex) {
          if (ex === '-') return '-';
          return { label: ex.label, icon: 'terminal', run: function () { insertExample(ex.sql); } };
        }), b);
      }
    });
    function insertExample(sql) {
      var v = editor.getValue();
      editor.setValue(v.trim() ? v.replace(/\s*$/, '') + '\n\n' + sql : sql);
      editor.focus();
      editor.ta.setSelectionRange(editor.ta.value.length, editor.ta.value.length);
      editor.ta.scrollTop = editor.ta.scrollHeight;
      if (!app.engine.cat.findDb('mymusic')) SOL.toast('These examples use the mymusic sample database. Load it from the tree first.', 'info', 4200);
    }

    return {
      show: function () { setTimeout(function () { if (!SOL.device.isTouch()) editor.focus(); }, 30); },
      refresh: function () {},
      run: run, save: save,
      setText: function (t) { editor.setValue(t); },
      getText: function () { return editor.getValue(); },
      focus: function () { editor.focus(); }
    };
  }

  SOL.ui = SOL.ui || {};
  SOL.ui.queryTab = { mount: mount, EXAMPLES: EXAMPLES };
})(window.SOL = window.SOL || {});
