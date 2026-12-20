/* My SOL engine: the public API.
 *   var eng = new SOL.Engine(savedState?);
 *   eng.run(sqlText)  -> { items: [{ sql, line, result | error }], error: SqlError|null }
 *   eng.exec1(sqlText) -> result of a single statement (throws SqlError)
 * Every statement is atomic: if it fails, nothing it did stays (like InnoDB). */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values, K = SOL.catalog, X = SOL.evaluator, G = SOL.sqlgen;
  var lc = K.lc;

  function clone(o) {
    if (typeof structuredClone === 'function') return structuredClone(o);
    return JSON.parse(JSON.stringify(o));
  }
  function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  function Engine(state) {
    this.cat = new SOL.Catalog(state || K.newState());
  }
  var P = Engine.prototype;

  P.getState = function () { return this.cat.state; };
  P.setState = function (s) { this.cat.state = s; };

  function strCol(name) { return { name: name, kind: 'str' }; }
  function rowsResult(names, rows) { return { kind: 'rows', columns: names.map(strCol), rows: rows }; }

  P.show = function (node) {
    var cat = this.cat, matchLike = function (n) { return node.like == null || V.like(n, node.like) === 1; };
    switch (node.what) {
      case 'databases':
        return rowsResult(['Database'], cat.listDbs().filter(function (d) { return matchLike(d.name); }).map(function (d) { return [d.name]; }));
      case 'tables': {
        var db = cat.dbFor(node.db);
        return rowsResult(['Tables_in_' + db.name], cat.listTables(db).filter(function (t) { return matchLike(t.name); }).map(function (t) { return [t.name]; }));
      }
      case 'createTable': {
        var r = cat.resolve(node.db, node.table);
        return rowsResult(['Table', 'Create Table'], [[r.table.name, G.createTableSQL(r.db, r.table)]]);
      }
      case 'createDatabase': {
        var d = cat.getDb(node.name);
        return rowsResult(['Database', 'Create Database'], [[d.name, G.createDatabaseSQL(d)]]);
      }
      case 'index': {
        var ri = cat.resolve(node.db, node.table), rows = [];
        ri.table.indexes.forEach(function (ix) {
          ix.columns.forEach(function (c, i) {
            rows.push([ri.table.name, ix.kind === 'KEY' ? 1 : 0, ix.name, i + 1, c, ix.kind === 'PRIMARY' ? 'NO' : (ri.table.columns[K.colIndex(ri.table, c)].notNull ? '' : 'YES')]);
          });
        });
        var res = rowsResult(['Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name', 'Null'], rows);
        res.columns[1].kind = 'int'; res.columns[3].kind = 'int';
        return res;
      }
      case 'variables': {
        var names = Object.keys(K.SYS_DEFAULTS).sort().filter(matchLike);
        return rowsResult(['Variable_name', 'Value'], names.map(function (n) { return [n, String(cat.sysVar(n))]; }));
      }
      case 'grants':
        return rowsResult(['Grants for root@localhost'], [['GRANT ALL PRIVILEGES ON *.* TO `root`@`localhost` WITH GRANT OPTION']]);
    }
  };

  P.describe = function (node) {
    var r = this.cat.resolve(node.db, node.table), t = r.table;
    var rows = t.columns.map(function (c) {
      var def = c.def && c.def.kind === 'value' ? V.format(c.def.v, c.type.base === 'DECIMAL' ? { kind: 'dec', scale: c.type.scale } : null) : (c.def && c.def.kind === 'now' ? 'CURRENT_TIMESTAMP' : null);
      return [c.name, V.typeToSQL(c.type).toLowerCase(), c.notNull ? 'NO' : 'YES', K.colKind(t, c.name), def, c.autoIncrement ? 'auto_increment' : ''];
    });
    return rowsResult(['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'], rows);
  };

  P.set = function (node) {
    var cat = this.cat;
    node.items.forEach(function (it) {
      var v = X.compile(it.expr, { cat: cat, sources: [], clause: 'field list', aggs: [], allowAgg: false }).f({ row: [] });
      if (it.kind === 'user') cat.state.user[lc(it.name)] = v;
      else cat.setSysVar(it.name, v, it.isDefault);
    });
    return { kind: 'ok', affected: 0, changed: { vars: true } };
  };

  P.simulated = function (node) {
    var what = node.what;
    var note = {
      GRANT: 'My SOL has no real user accounts, so no privileges were changed. On a real MySQL server this GRANT would give the listed privileges to that user.',
      REVOKE: 'My SOL has no real user accounts, so no privileges were changed. On a real MySQL server this REVOKE would take the listed privileges away from that user.'
    }[what] || ('My SOL has no real user accounts, so this ' + what + ' statement was only checked, not carried out.');
    return { kind: 'ok', affected: 0, simulated: true, note: note };
  };

  /* Execute one parsed statement. */
  P.dispatch = function (node) {
    var cat = this.cat;
    switch (node.type) {
      case 'select': return SOL.query.select(cat, node);
      case 'insert': return SOL.dml.insert(cat, node);
      case 'update': return SOL.dml.update(cat, node);
      case 'delete': return SOL.dml.del(cat, node);
      case 'truncate': return SOL.dml.truncate(cat, node);
      case 'createDatabase': return SOL.ddl.createDatabase(cat, node);
      case 'dropDatabase': return SOL.ddl.dropDatabase(cat, node);
      case 'alterDatabase': return SOL.ddl.alterDatabase(cat, node);
      case 'use': return SOL.ddl.use(cat, node);
      case 'createTable': return SOL.ddl.createTable(cat, node);
      case 'dropTable': return SOL.ddl.dropTable(cat, node);
      case 'alterTable': return SOL.ddl.alterTable(cat, node);
      case 'renameTable': return SOL.ddl.renameTable(cat, node);
      case 'show': return this.show(node);
      case 'describe': return this.describe(node);
      case 'set': return this.set(node);
      case 'simulated': return this.simulated(node);
      case 'noop': return node.note ? { kind: 'ok', affected: 0, note: node.note } : { kind: 'ok', affected: 0 };
    }
    throw E.syntax('', 1);
  };

  var READ_ONLY = { select: 1, show: 1, describe: 1, use: 1, set: 1, simulated: 1, noop: 1 };

  /* Run one statement object from lexer.split(). */
  P.execStatement = function (stmt) {
    var t0 = now();
    var node = SOL.parser.parse(stmt);
    var snapshot = READ_ONLY[node.type] ? null : clone(this.cat.state.databases);
    try {
      var res = this.dispatch(node);
      res.type = node.type;
      res.ms = now() - t0;
      return res;
    } catch (e) {
      if (snapshot) {
        /* keep AUTO_INCREMENT counters that a failed INSERT used up, like InnoDB does */
        var keep = {};
        if (node.type === 'insert') {
          try { var r = this.cat.resolve(node.db, node.table); keep[lc(r.db.name) + '.' + lc(r.table.name)] = r.table.autoInc; } catch (ignore) { /* table missing */ }
        }
        this.cat.state.databases = snapshot;
        Object.keys(keep).forEach(function (k) {
          var p = k.split('.'), d = snapshot[p[0]], tb = d && d.tables[p[1]];
          if (tb && keep[k] > tb.autoInc) tb.autoInc = keep[k];
        });
      }
      throw e;
    }
  };

  /* Run a whole script. Stops at the first error. */
  P.run = function (sql) {
    var stmts = SOL.lexer.split(sql), items = [], error = null;
    for (var i = 0; i < stmts.length; i++) {
      var s = stmts[i];
      try {
        items.push({ sql: s.text, line: s.line, result: this.execStatement(s) });
      } catch (e) {
        if (!(e instanceof SOL.SqlError)) {
          var wrapped = new SOL.SqlError(1105, 'Unknown error: ' + (e && e.message ? e.message : String(e)), 'My SOL hit a problem it did not expect while running this statement. Your data was not changed.');
          wrapped.cause = e;
          e = wrapped;
        }
        error = e;
        items.push({ sql: s.text, line: s.line, error: e });
        break;
      }
    }
    return { items: items, error: error, count: stmts.length };
  };

  /* Run exactly one statement and return its result (throws on error). */
  P.exec1 = function (sql) {
    var r = this.run(sql);
    if (r.error) throw r.error;
    return r.items.length ? r.items[r.items.length - 1].result : { kind: 'ok', affected: 0 };
  };

  P.currentDbName = function () { var d = this.cat.currentDb(); return d ? d.name : null; };

  SOL.Engine = Engine;
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
