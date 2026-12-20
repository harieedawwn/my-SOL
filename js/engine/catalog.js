/* My SOL engine: the server state (databases, tables, rows) and the integrity
 * checks shared by DML and DDL: PRIMARY KEY / UNIQUE and FOREIGN KEY rules.
 *
 * state = { databases: { lowerName: Db }, current: lowerName|null, sys: {}, user: {} }
 * Db    = { name, charset, collation, created, tables: { lowerName: Table } }
 * Table = { name, columns: [Col], indexes: [Index], fks: [Fk], rows: [[value...]],
 *           autoInc, comment, engine, collation, created, updated }
 * Col   = { name, type, notNull, def, autoIncrement, comment }
 *         def: undefined (no default) | {kind:'null'} | {kind:'value', v} | {kind:'now'}
 * Index = { name, kind: 'PRIMARY'|'UNIQUE'|'KEY', columns: [colName] }
 * Fk    = { name, columns, refDb (null = same database), refTable, refColumns, onDelete, onUpdate } */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values;

  function lc(s) { return String(s).toLowerCase(); }
  function nowString() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function newState() {
    return { databases: {}, current: null, sys: {}, user: {} };
  }

  var SYS_DEFAULTS = {
    foreign_key_checks: 1, unique_checks: 1, autocommit: 1, sql_notes: 1, sql_safe_updates: 0, sql_quote_show_create: 1,
    sql_mode: 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION',
    time_zone: 'SYSTEM', character_set_client: 'utf8mb4', character_set_results: 'utf8mb4', character_set_connection: 'utf8mb4',
    character_set_server: 'utf8mb4', collation_connection: 'utf8mb4_general_ci', collation_server: 'utf8mb4_general_ci',
    version: '8.0.36-MySOL', version_comment: 'My SOL practice server', hostname: 'localhost', port: 3306,
    max_allowed_packet: 67108864, net_buffer_length: 16384, lower_case_table_names: 1, div_precision_increment: 4,
    auto_increment_increment: 1, auto_increment_offset: 1, default_storage_engine: 'InnoDB', old_alter_table: 0, sql_log_bin: 1, names: 'utf8mb4'
  };

  function Catalog(state) { this.state = state || newState(); }
  var C = Catalog.prototype;

  C.sysVar = function (name) {
    var n = lc(name);
    if (Object.prototype.hasOwnProperty.call(this.state.sys, n)) return this.state.sys[n];
    if (Object.prototype.hasOwnProperty.call(SYS_DEFAULTS, n)) return SYS_DEFAULTS[n];
    throw E.unknownSystemVariable(name);
  };
  C.setSysVar = function (name, v, isDefault) {
    var n = lc(name);
    if (!Object.prototype.hasOwnProperty.call(SYS_DEFAULTS, n)) throw E.unknownSystemVariable(name);
    if (isDefault) { delete this.state.sys[n]; return; }
    if (typeof SYS_DEFAULTS[n] === 'number' && typeof v === 'string') {
      var u = v.toUpperCase();
      v = u === 'ON' ? 1 : u === 'OFF' ? 0 : V.toNumber(v);
    }
    this.state.sys[n] = v;
  };
  C.fkChecks = function () { return !!V.toNumber(this.sysVar('foreign_key_checks')); };

  C.currentDb = function () { return this.state.current ? this.state.databases[this.state.current] : null; };
  C.getDb = function (name) {
    var d = this.state.databases[lc(name)];
    if (!d) throw E.unknownDatabase(name);
    return d;
  };
  C.findDb = function (name) { return this.state.databases[lc(name)] || null; };
  /* Resolve db.table (db may be null = current). Returns { db, table } or throws. */
  C.resolve = function (dbName, tableName) {
    var db;
    if (dbName) db = this.getDb(dbName);
    else { db = this.currentDb(); if (!db) throw E.noDatabase(); }
    var t = db.tables[lc(tableName)];
    if (!t) throw E.noTable(db.name, tableName);
    return { db: db, table: t };
  };
  C.dbFor = function (dbName) {
    if (dbName) return this.getDb(dbName);
    var db = this.currentDb();
    if (!db) throw E.noDatabase();
    return db;
  };
  C.listDbs = function () {
    var s = this.state.databases;
    return Object.keys(s).sort().map(function (k) { return s[k]; });
  };
  C.listTables = function (db) {
    return Object.keys(db.tables).sort().map(function (k) { return db.tables[k]; });
  };

  /* ---------- table helpers ---------- */
  function colIndex(table, name) {
    var n = lc(name);
    for (var i = 0; i < table.columns.length; i++) if (lc(table.columns[i].name) === n) return i;
    return -1;
  }
  function primaryKey(table) {
    for (var i = 0; i < table.indexes.length; i++) if (table.indexes[i].kind === 'PRIMARY') return table.indexes[i];
    return null;
  }
  function colKind(table, name) {
    /* 'PRI', 'UNI' or 'MUL' like DESCRIBE's Key column */
    var n = lc(name), k = '';
    table.indexes.forEach(function (ix) {
      if (lc(ix.columns[0]) !== n) return;
      if (ix.kind === 'PRIMARY') k = 'PRI';
      else if (ix.kind === 'UNIQUE' && ix.columns.length === 1 && k !== 'PRI') k = 'UNI';
      else if (!k) k = 'MUL';
    });
    return k;
  }
  function defaultValue(col) {
    if (!col.def || col.def.kind === 'null') return null;
    if (col.def.kind === 'now') {
      var s = nowString();
      return V.family(col.type) === 'date' ? s.slice(0, 10) : V.family(col.type) === 'time' ? s.slice(11) : s;
    }
    return col.def.v;
  }
  /* The value MySQL uses for existing rows when a NOT NULL column without a default is added. */
  function implicitDefault(col) {
    var f = V.family(col.type);
    if (f === 'int' || f === 'dec' || f === 'real' || f === 'year') return 0;
    if (f === 'str' || f === 'text') return '';
    if (f === 'date') return '0000-00-00';
    if (f === 'time') return '00:00:00';
    return '0000-00-00 00:00:00';
  }

  /* All foreign keys (in any database) that point at db.table. */
  C.referencingFks = function (db, table) {
    var out = [], tn = lc(table.name), dn = lc(db.name);
    this.listDbs().forEach(function (d) {
      Object.keys(d.tables).forEach(function (k) {
        var child = d.tables[k];
        child.fks.forEach(function (fk) {
          var rdb = fk.refDb ? lc(fk.refDb) : lc(d.name);
          if (rdb === dn && lc(fk.refTable) === tn) out.push({ db: d, table: child, fk: fk });
        });
      });
    });
    return out;
  };
  C.fkParent = function (childDb, fk) {
    var d = fk.refDb ? this.findDb(fk.refDb) : childDb;
    if (!d) return null;
    var t = d.tables[lc(fk.refTable)];
    return t ? { db: d, table: t } : null;
  };

  function fkText(fk, db, childDb) {
    var cols = fk.columns.map(V.quoteIdent).join(', ');
    var ref = (fk.refDb && lc(fk.refDb) !== lc(childDb.name) ? V.quoteIdent(fk.refDb) + '.' : '') + V.quoteIdent(fk.refTable);
    var s = 'CONSTRAINT ' + V.quoteIdent(fk.name) + ' FOREIGN KEY (' + cols + ') REFERENCES ' + ref + ' (' + fk.refColumns.map(V.quoteIdent).join(', ') + ')';
    if (fk.onDelete !== 'RESTRICT' && fk.onDelete !== 'NO ACTION') s += ' ON DELETE ' + fk.onDelete;
    if (fk.onUpdate !== 'RESTRICT' && fk.onUpdate !== 'NO ACTION') s += ' ON UPDATE ' + fk.onUpdate;
    return s;
  }

  function showVal(v) { return v == null ? 'NULL' : typeof v === 'string' ? "'" + v + "'" : V.numToString(v); }

  /* ---------- UNIQUE / PRIMARY KEY ---------- */
  /* rows: the table rows to check against; skip: Set of row objects to ignore (the row itself). */
  C.checkUnique = function (db, table, row, rows, skip) {
    for (var x = 0; x < table.indexes.length; x++) {
      var ix = table.indexes[x];
      if (ix.kind !== 'PRIMARY' && ix.kind !== 'UNIQUE') continue;
      var idx = ix.columns.map(function (c) { return colIndex(table, c); });
      var vals = idx.map(function (i) { return row[i]; });
      if (vals.some(function (v) { return v == null; })) continue;
      for (var r = 0; r < rows.length; r++) {
        var other = rows[r];
        if (other === row || (skip && skip.has(other))) continue;
        var same = true;
        for (var j = 0; j < idx.length; j++) { if (V.compare(other[idx[j]], vals[j]) !== 0) { same = false; break; } }
        if (same) {
          var entry = vals.map(function (v) { return V.format(v); }).join('-');
          var desc = ix.columns.map(function (c, j) { return c + ' = ' + showVal(vals[j]); }).join(' and ');
          var detail = ix.kind === 'PRIMARY'
            ? 'Table ' + V.quoteIdent(table.name) + ' already has a row with ' + desc + '. The PRIMARY KEY must be different in every row. Leave an AUTO_INCREMENT key empty and My SOL picks the next number.'
            : 'Table ' + V.quoteIdent(table.name) + ' already has a row with ' + desc + '. The UNIQUE index ' + V.quoteIdent(ix.name) + ' does not allow the same ' + (ix.columns.length > 1 ? 'combination' : 'value') + ' twice.';
          throw E.duplicateEntry(entry, table.name, ix.name, detail);
        }
      }
    }
  };

  /* ---------- FOREIGN KEY: child side ---------- */
  C.checkChildRow = function (db, table, row, onlyFks) {
    if (!this.fkChecks()) return;
    var self = this;
    (onlyFks || table.fks).forEach(function (fk) {
      var vals = fk.columns.map(function (c) { return row[colIndex(table, c)]; });
      if (vals.some(function (v) { return v == null; })) return;
      var parent = self.fkParent(db, fk);
      if (!parent) return;
      var pidx = fk.refColumns.map(function (c) { return colIndex(parent.table, c); });
      var found = parent.table.rows.some(function (pr) {
        for (var j = 0; j < pidx.length; j++) if (V.compare(pr[pidx[j]], vals[j]) !== 0) return false;
        return true;
      });
      if (!found) {
        var desc = fk.columns.map(function (c, j) { return V.quoteIdent(c) + ' = ' + showVal(vals[j]); }).join(', ');
        var detail = 'The value ' + desc + ' does not exist in the parent table ' + V.quoteIdent(parent.table.name) +
          ' (column ' + fk.refColumns.map(V.quoteIdent).join(', ') + '). A foreign key may only use a value that is already there. Add that row to ' +
          V.quoteIdent(parent.table.name) + ' first, or pick a value that exists.';
        throw E.fkChildFails(db.name, table.name, fkText(fk, db, db), detail);
      }
    });
  };

  /* ---------- FOREIGN KEY: parent side ----------
   * Called before parent rows are deleted (newRow null) or their key changes.
   * Applies CASCADE / SET NULL, or throws 1451 for RESTRICT / NO ACTION. */
  C.parentChanging = function (db, table, oldRow, newRow, depth, deleting) {
    if (!this.fkChecks()) return;
    depth = depth || 0;
    if (depth > 15) throw new SOL.SqlError(3008, 'Foreign key cascade delete/update exceeds max depth of 15.', 'The ON DELETE CASCADE chain is too long.');
    var self = this;
    this.referencingFks(db, table).forEach(function (ref) {
      var fk = ref.fk;
      var pidx = fk.refColumns.map(function (c) { return colIndex(table, c); });
      var oldVals = pidx.map(function (i) { return oldRow[i]; });
      if (oldVals.some(function (v) { return v == null; })) return;
      if (newRow) {
        var changed = pidx.some(function (i) { return V.compare(oldRow[i], newRow[i]) !== 0 || (newRow[i] == null); });
        if (!changed) return;
      }
      var cidx = fk.columns.map(function (c) { return colIndex(ref.table, c); });
      var children = ref.table.rows.filter(function (cr) {
        if (deleting && deleting.has(cr)) return false;
        for (var j = 0; j < cidx.length; j++) if (V.compare(cr[cidx[j]], oldVals[j]) !== 0) return false;
        return true;
      });
      if (!children.length) return;
      var action = newRow ? fk.onUpdate : fk.onDelete;
      if (action === 'CASCADE') {
        if (newRow) {
          children.forEach(function (cr) {
            var before = cr.slice();
            cidx.forEach(function (ci, j) { cr[ci] = newRow[pidx[j]]; });
            self.parentChanging(ref.db, ref.table, before, cr, depth + 1);
          });
        } else {
          var gone = new Set(children);
          children.forEach(function (cr) { self.parentChanging(ref.db, ref.table, cr, null, depth + 1, gone); });
          ref.table.rows = ref.table.rows.filter(function (cr) { return !gone.has(cr); });
        }
        ref.table.updated = nowString();
        return;
      }
      if (action === 'SET NULL') {
        children.forEach(function (cr) { cidx.forEach(function (ci) { cr[ci] = null; }); });
        ref.table.updated = nowString();
        return;
      }
      var desc = fk.refColumns.map(function (c, j) { return c + ' = ' + showVal(oldVals[j]); }).join(', ');
      var verb = newRow ? 'change' : 'delete';
      var detail = 'You tried to ' + verb + ' the row of ' + V.quoteIdent(table.name) + ' with ' + desc + ', but ' + children.length +
        ' row' + (children.length > 1 ? 's' : '') + ' in ' + V.quoteIdent(ref.table.name) + ' still point' + (children.length > 1 ? '' : 's') + ' to it through ' +
        fk.columns.map(V.quoteIdent).join(', ') + '. ' + (newRow ? 'Change' : 'Delete') + ' or change those rows in ' + V.quoteIdent(ref.table.name) + ' first, then try again.';
      throw E.fkParentFails(ref.db.name, ref.table.name, fkText(fk, db, ref.db), detail);
    });
  };

  SOL.Catalog = Catalog;
  SOL.catalog = {
    newState: newState, lc: lc, colIndex: colIndex, primaryKey: primaryKey, colKind: colKind,
    defaultValue: defaultValue, implicitDefault: implicitDefault, fkText: fkText, nowString: nowString, SYS_DEFAULTS: SYS_DEFAULTS
  };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
