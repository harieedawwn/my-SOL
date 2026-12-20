/* My SOL engine: INSERT, UPDATE, DELETE, TRUNCATE with PRIMARY KEY, UNIQUE,
 * NOT NULL and FOREIGN KEY checks (strict mode, like MySQL 8 defaults). */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values, K = SOL.catalog, X = SOL.evaluator;
  var lc = K.lc;

  function okResult(affected, extra) {
    return Object.assign({ kind: 'ok', affected: affected }, extra || {});
  }

  /* Fill in AUTO_INCREMENT and check NOT NULL for a new row. */
  function finishNewRow(table, row, given, rowNo) {
    table.columns.forEach(function (col, i) {
      if (col.autoIncrement && (row[i] == null || row[i] === 0)) {
        row[i] = table.autoInc;
        table.autoInc++;
        return;
      }
      if (col.autoIncrement && typeof row[i] === 'number' && row[i] >= table.autoInc) table.autoInc = Math.floor(row[i]) + 1;
      if (row[i] == null && col.notNull) {
        if (given[i]) throw E.cannotBeNull(col.name);
        throw E.noDefault(col.name);
      }
    });
    void rowNo;
  }

  function insert(cat, node) {
    var res = cat.resolve(node.db, node.table), db = res.db, table = res.table;
    var cols;
    if (node.columns) {
      var seen = {};
      cols = node.columns.map(function (n) {
        var i = K.colIndex(table, n);
        if (i < 0) throw E.unknownColumn(n, 'field list');
        if (seen[i]) throw E.columnTwice(table.columns[i].name);
        seen[i] = true;
        return i;
      });
    } else cols = table.columns.map(function (c, i) { return i; });
    var scope = { cat: cat, sources: [], clause: 'field list', aggs: [], allowAgg: false };
    var added = [], warnings = 0, firstId = null;
    node.rows.forEach(function (vals, r) {
      var rowNo = r + 1;
      if (vals.length !== cols.length) throw E.columnCount(rowNo);
      var row = table.columns.map(function (col) { return K.defaultValue(col); });
      var given = table.columns.map(function () { return false; });
      try {
        vals.forEach(function (v, j) {
          var ci = cols[j], col = table.columns[ci];
          given[ci] = true;
          if (v.k === 'default') { row[ci] = K.defaultValue(col); if (row[ci] == null && col.notNull && !col.autoIncrement) throw E.noDefault(col.name); return; }
          var val = X.compile(v, scope).f({ row: [] });
          row[ci] = V.coerce(val, col, rowNo);
        });
        finishNewRow(table, row, given, rowNo);
        cat.checkUnique(db, table, row, table.rows.concat(added));
        cat.checkChildRow(db, table, row);
      } catch (e) {
        if (node.ignore && e instanceof SOL.SqlError && (e.code === 1062 || e.code === 1452)) { warnings++; return; }
        throw e;
      }
      if (firstId == null) {
        var ai = table.columns.findIndex(function (c) { return c.autoIncrement; });
        if (ai >= 0) firstId = row[ai];
      }
      added.push(row);
    });
    added.forEach(function (row) { table.rows.push(row); });
    if (added.length) table.updated = K.nowString();
    if (firstId != null) cat.state.lastInsertId = firstId;
    return okResult(added.length, { warnings: warnings, changed: { data: [db.name + '.' + table.name] }, insertId: firstId });
  }

  function singleTableScope(cat, db, table, alias, clause) {
    return { cat: cat, sources: [{ alias: alias, db: db, table: table }], clause: clause, aggs: [], allowAgg: false };
  }

  /* Rows matching WHERE, in ORDER BY order, cut by LIMIT. */
  function matchingRows(cat, db, table, node) {
    var rows = table.rows.slice();
    if (node.where) {
      var w = X.compile(node.where, singleTableScope(cat, db, table, node.alias, 'where clause')).f;
      rows = rows.filter(function (r) { return V.truthy(w({ row: [r] })) === true; });
    }
    if (node.orderBy && node.orderBy.length) {
      var keys = node.orderBy.map(function (o) { return { f: X.compile(o.expr, singleTableScope(cat, db, table, node.alias, 'order clause')).f, desc: o.desc }; });
      rows = rows.map(function (r, i) { return { r: r, i: i, k: keys.map(function (k) { return k.f({ row: [r] }); }) }; })
        .sort(function (a, b) {
          for (var j = 0; j < keys.length; j++) { var c = V.sortCompare(a.k[j], b.k[j]); if (c) return keys[j].desc ? -c : c; }
          return a.i - b.i;
        }).map(function (x) { return x.r; });
    }
    if (node.limit) rows = rows.slice(node.limit.offset || 0, (node.limit.offset || 0) + node.limit.count);
    return rows;
  }

  function update(cat, node) {
    var res = cat.resolve(node.db, node.table), db = res.db, table = res.table;
    var scope = singleTableScope(cat, db, table, node.alias, 'field list');
    var sets = node.sets.map(function (s) {
      var c = s.col;
      if (c.table && lc(c.table) !== lc(node.alias || table.name)) throw E.unknownColumn((c.table ? c.table + '.' : '') + c.name, 'field list');
      var ci = K.colIndex(table, c.name);
      if (ci < 0) throw E.unknownColumn((c.table ? c.table + '.' : '') + c.name, 'field list');
      return { ci: ci, isDefault: s.expr.k === 'default', f: s.expr.k === 'default' ? null : X.compile(s.expr, scope).f };
    });
    var targets = matchingRows(cat, db, table, node);
    var changedCount = 0, rowNo = 0;
    var fkCols = {};
    table.fks.forEach(function (fk) { fk.columns.forEach(function (c) { fkCols[lc(c)] = true; }); });
    targets.forEach(function (row) {
      rowNo++;
      var before = row.slice();
      var work = row.slice();
      sets.forEach(function (s) {
        var col = table.columns[s.ci];
        var v = s.isDefault ? K.defaultValue(col) : s.f({ row: [work] });
        v = V.coerce(v, col, rowNo);
        if (v == null && col.notNull) throw E.cannotBeNull(col.name);
        work[s.ci] = v;
      });
      var diff = work.some(function (v, i) { return v !== before[i]; });
      if (!diff) return;
      table.columns.forEach(function (col, i) {
        if (col.autoIncrement && typeof work[i] === 'number' && work[i] >= table.autoInc) table.autoInc = work[i] + 1;
      });
      cat.checkUnique(db, table, work, table.rows, new Set([row]));
      var touchedFks = table.fks.filter(function (fk) { return fk.columns.some(function (c) { var i = K.colIndex(table, c); return V.compare(work[i], before[i]) !== 0 || (work[i] == null) !== (before[i] == null); }); });
      cat.checkChildRow(db, table, work, touchedFks);
      cat.parentChanging(db, table, before, work, 0);
      for (var i = 0; i < row.length; i++) row[i] = work[i];
      changedCount++;
    });
    if (changedCount) table.updated = K.nowString();
    return okResult(changedCount, { matched: targets.length, changed: { data: [db.name + '.' + table.name] } });
  }

  function del(cat, node) {
    var res = cat.resolve(node.db, node.table), db = res.db, table = res.table;
    var targets = matchingRows(cat, db, table, node);
    var gone = new Set(targets);
    targets.forEach(function (row) { cat.parentChanging(db, table, row, null, 0, gone); });
    table.rows = table.rows.filter(function (r) { return !gone.has(r); });
    if (targets.length) table.updated = K.nowString();
    return okResult(targets.length, { changed: { data: [db.name + '.' + table.name] } });
  }

  function truncate(cat, node) {
    var res = cat.resolve(node.db, node.table), db = res.db, table = res.table;
    if (cat.fkChecks()) {
      var refs = cat.referencingFks(db, table).filter(function (r) { return r.table !== table; });
      if (refs.length) throw E.truncateReferenced(refs[0].db.name, table.name, refs[0].table.name, refs[0].fk.name);
    }
    table.rows = [];
    table.autoInc = 1;
    table.updated = K.nowString();
    return okResult(0, { changed: { data: [db.name + '.' + table.name] } });
  }

  SOL.dml = { insert: insert, update: update, del: del, truncate: truncate };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
