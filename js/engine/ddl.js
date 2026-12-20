/* My SOL engine: CREATE / DROP / ALTER for databases and tables,
 * including PRIMARY KEY, UNIQUE (single and composite) and FOREIGN KEY rules. */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values, K = SOL.catalog;
  var lc = K.lc;

  function ok(extra) { return Object.assign({ kind: 'ok', affected: 0 }, extra || {}); }
  function checkName(n, kind) {
    if (!n || /\s$/.test(n)) throw kind === 'db' ? E.wrongDbName(n) : kind === 'table' ? E.wrongTableName(n) : E.wrongColumnName(n);
  }

  /* ---------- databases ---------- */
  function createDatabase(cat, node) {
    checkName(node.name, 'db');
    if (cat.findDb(node.name)) {
      if (node.ifNotExists) return ok({ warnings: 1, note: 'Database ' + node.name + ' already exists, so nothing changed.' });
      throw E.dbExists(node.name);
    }
    cat.state.databases[lc(node.name)] = {
      name: node.name, charset: node.charset || 'utf8mb4', collation: node.collation || 'utf8mb4_general_ci',
      created: K.nowString(), tables: {}
    };
    return ok({ affected: 1, changed: { schema: true } });
  }
  function dropDatabase(cat, node) {
    var d = cat.findDb(node.name);
    if (!d) {
      if (node.ifExists) return ok({ warnings: 1, note: 'Database ' + node.name + ' does not exist, so nothing changed.' });
      throw E.dbNotExists(node.name);
    }
    var n = Object.keys(d.tables).length;
    delete cat.state.databases[lc(node.name)];
    if (cat.state.current === lc(node.name)) cat.state.current = null;
    return ok({ affected: n, changed: { schema: true, droppedDb: d.name } });
  }
  function alterDatabase(cat, node) {
    var d = node.name ? cat.getDb(node.name) : cat.currentDb();
    if (!d) throw E.noDatabase();
    if (node.charset) d.charset = node.charset;
    if (node.collation) d.collation = node.collation;
    return ok({ affected: 1, changed: { schema: true } });
  }
  function use(cat, node) {
    var d = cat.getDb(node.name);
    cat.state.current = lc(d.name);
    return ok({ changed: { use: d.name } });
  }

  /* ---------- columns ---------- */
  function makeCol(def) {
    checkName(def.name, 'col');
    var t = def.type, fam = V.family(t);
    if (t.base === 'VARCHAR' && t.len > 16383) throw E.varcharLength(def.name);
    if (t.base === 'CHAR' && t.len > 255) throw new SOL.SqlError(1074, 'Column length too big for column \'' + def.name + '\' (max = 255); use BLOB or TEXT instead', 'CHAR can hold at most 255 characters. Use VARCHAR for longer text.');
    var col = { name: def.name, type: t, notNull: def.notNull === true, def: undefined, autoIncrement: !!def.autoIncrement, comment: def.comment || '' };
    if (def.notNull === false) col._explicitNull = true;
    if (col.autoIncrement && fam !== 'int' && fam !== 'real' && fam !== 'dec') {
      throw new SOL.SqlError(1063, 'Incorrect column specifier for column \'' + def.name + '\'', 'AUTO_INCREMENT only works on number columns such as INT.');
    }
    if (def.def !== undefined) {
      var d = def.def;
      if (col.autoIncrement) throw E.invalidDefault(def.name);
      if (fam === 'text' && d.kind !== 'null') throw E.blobDefault(def.name);
      if (d.kind === 'null') {
        if (col.notNull) throw E.invalidDefault(def.name);
        col.def = { kind: 'null' };
      } else if (d.kind === 'now') {
        if (fam !== 'datetime') throw E.invalidDefault(def.name);
        col.def = { kind: 'now' };
      } else {
        try { col.def = { kind: 'value', v: V.coerce(d.v, col, 1) }; }
        catch (e) { throw E.invalidDefault(def.name); }
      }
    }
    return col;
  }

  function findIndex(list, name) {
    for (var i = 0; i < list.length; i++) if (lc(list[i].name) === lc(name)) return i;
    return -1;
  }
  function uniqueIndexName(work, base) {
    var name = base, n = 2;
    while (findIndex(work.indexes, name) >= 0 || lc(name) === 'primary') name = base + '_' + (n++);
    return name;
  }
  function addIndex(work, kind, name, cols) {
    var real = cols.map(function (c) {
      var i = K.colIndex(work, c);
      if (i < 0) throw E.keyColumnMissing(c);
      return work.columns[i].name;
    });
    if (kind === 'PRIMARY') {
      if (findIndex(work.indexes, 'PRIMARY') >= 0) throw E.multiplePK();
      real.forEach(function (c) {
        var col = work.columns[K.colIndex(work, c)];
        if (col._explicitNull) throw E.pkNullable();
        col.notNull = true;
      });
      work.indexes.unshift({ name: 'PRIMARY', kind: 'PRIMARY', columns: real });
      return;
    }
    if (name) {
      if (lc(name) === 'primary') throw new SOL.SqlError(1280, 'Incorrect index name \'' + name + '\'', 'PRIMARY is reserved for the primary key. Choose another index name.');
      if (findIndex(work.indexes, name) >= 0) throw E.dupKeyName(name);
    } else name = uniqueIndexName(work, real[0]);
    var ix = { name: name, kind: kind, columns: real };
    /* MySQL lists UNIQUE indexes before plain ones */
    if (kind === 'UNIQUE') {
      var pos = work.indexes.findIndex(function (x) { return x.kind === 'KEY'; });
      if (pos < 0) work.indexes.push(ix); else work.indexes.splice(pos, 0, ix);
    } else work.indexes.push(ix);
  }
  function indexSupports(ix, cols) {
    if (ix.columns.length < cols.length) return false;
    for (var i = 0; i < cols.length; i++) if (lc(ix.columns[i]) !== lc(cols[i])) return false;
    return true;
  }
  function typesCompatible(a, b) {
    var fa = V.family(a), fb = V.family(b);
    if ((fa === 'str' || fa === 'text') && (fb === 'str' || fb === 'text')) return true;
    if (fa !== fb) return false;
    if (fa === 'int') return a.base === b.base && a.unsigned === b.unsigned;
    if (fa === 'dec') return a.len === b.len && a.scale === b.scale;
    return a.base === b.base;
  }

  /* Add a FOREIGN KEY to a table under construction (work). */
  function addFk(cat, db, work, def) {
    var checks = cat.fkChecks();
    var name = def.name;
    if (!name) {
      var max = 0, rx = new RegExp('^' + work.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_ibfk_(\\d+)$', 'i');
      work.fks.forEach(function (f) { var m = f.name.match(rx); if (m) max = Math.max(max, +m[1]); });
      name = work.name + '_ibfk_' + (max + 1);
    }
    /* constraint names are unique per database */
    Object.keys(db.tables).forEach(function (k) {
      var t = db.tables[k];
      if (lc(t.name) === lc(work.origName || work.name)) return;
      t.fks.forEach(function (f) { if (lc(f.name) === lc(name)) throw new SOL.SqlError(1826, 'Duplicate foreign key constraint name \'' + name + '\'', 'Another table in this database already has a foreign key called ' + V.quoteIdent(name) + '. Foreign key names must be different.'); });
    });
    if (work.fks.some(function (f) { return lc(f.name) === lc(name); })) throw new SOL.SqlError(1826, 'Duplicate foreign key constraint name \'' + name + '\'', 'This table already has a foreign key called ' + V.quoteIdent(name) + '.');
    var cols = def.columns.map(function (c) {
      var i = K.colIndex(work, c);
      if (i < 0) throw E.keyColumnMissing(c);
      return work.columns[i];
    });
    if (def.refColumns.length !== def.columns.length) throw E.fkCountMismatch(name);
    var sameDb = !def.refDb || lc(def.refDb) === lc(db.name);
    var parent = null, pdb = sameDb ? db : cat.findDb(def.refDb);
    if (sameDb && (lc(def.refTable) === lc(work.name) || lc(def.refTable) === lc(work.origName || ''))) parent = work;
    else if (pdb) parent = pdb.tables[lc(def.refTable)] || null;
    var refCols = def.refColumns.slice(), refTableName = def.refTable;
    if (!parent) {
      if (checks) throw E.fkNoRefTable((sameDb ? db.name : def.refDb) + '.' + def.refTable);
    } else {
      refTableName = parent === work ? work.name : parent.name;
      refCols = def.refColumns.map(function (c) {
        var i = K.colIndex(parent, c);
        if (i < 0) throw E.fkMissingColumn(c, name, parent.name);
        return parent.columns[i].name;
      });
      if (!parent.indexes.some(function (ix) { return indexSupports(ix, refCols); })) throw E.fkMissingIndex(name, parent.name);
      cols.forEach(function (c, i) {
        var pc = parent.columns[K.colIndex(parent, refCols[i])];
        if (!typesCompatible(c.type, pc.type)) throw E.fkIncompatible(c.name, pc.name, name);
      });
    }
    var fk = {
      name: name, columns: cols.map(function (c) { return c.name; }), refDb: sameDb ? null : def.refDb, refTable: refTableName,
      refColumns: refCols, onDelete: def.onDelete || 'NO ACTION', onUpdate: def.onUpdate || 'NO ACTION'
    };
    [['onDelete', fk.onDelete], ['onUpdate', fk.onUpdate]].forEach(function (p) {
      if (p[1] === 'SET NULL') cols.forEach(function (c) { if (c.notNull) throw E.fkSetNullNotNull(c.name, name); });
    });
    if (!work.indexes.some(function (ix) { return indexSupports(ix, fk.columns); })) {
      var iname = def.indexName || def.name || fk.columns[0];
      if (findIndex(work.indexes, iname) >= 0) iname = uniqueIndexName(work, iname);
      work.indexes.push({ name: iname, kind: 'KEY', columns: fk.columns.slice() });
    }
    work.fks.push(fk);
    return fk;
  }

  function validateAutoInc(work) {
    var autos = work.columns.filter(function (c) { return c.autoIncrement; });
    if (autos.length > 1) throw E.autoIncKey();
    if (autos.length === 1) {
      var n = lc(autos[0].name);
      if (!work.indexes.some(function (ix) { return lc(ix.columns[0]) === n; })) throw E.autoIncKey();
    }
  }
  function cleanCols(work) { work.columns.forEach(function (c) { delete c._explicitNull; }); }

  /* ---------- CREATE TABLE ---------- */
  function createTable(cat, node) {
    var db = cat.dbFor(node.db);
    checkName(node.table, 'table');
    if (db.tables[lc(node.table)]) {
      if (node.ifNotExists) return ok({ warnings: 1, note: 'Table ' + node.table + ' already exists, so nothing changed.' });
      throw E.tableExists(node.table);
    }
    if (!node.columns.length) throw E.tableMustHaveColumns();
    var work = {
      name: node.table, columns: [], indexes: [], fks: [], rows: [], autoInc: 1, comment: node.options.comment || '',
      engine: node.options.engine || 'InnoDB', collation: node.options.collation || db.collation, created: K.nowString(), updated: null
    };
    node.columns.forEach(function (d) {
      if (K.colIndex(work, d.name) >= 0) throw E.dupColumn(d.name);
      work.columns.push(makeCol(d));
    });
    var pkInline = node.columns.filter(function (d) { return d.primaryKey; });
    var pkTable = node.constraints.filter(function (c) { return c.kind === 'primary'; });
    if (pkInline.length + pkTable.length > 1) throw E.multiplePK();
    if (pkInline.length) addIndex(work, 'PRIMARY', null, [pkInline[0].name]);
    node.columns.forEach(function (d) { if (d.unique) addIndex(work, 'UNIQUE', null, [d.name]); });
    node.constraints.forEach(function (c) {
      if (c.kind === 'primary') addIndex(work, 'PRIMARY', null, c.columns);
      else if (c.kind === 'unique') addIndex(work, 'UNIQUE', c.name, c.columns);
      else if (c.kind === 'index') addIndex(work, 'KEY', c.name, c.columns);
    });
    node.constraints.forEach(function (c) { if (c.kind === 'foreign') addFk(cat, db, work, c); });
    validateAutoInc(work);
    cleanCols(work);
    if (node.options.autoIncrement) work.autoInc = node.options.autoIncrement;
    db.tables[lc(work.name)] = work;
    return ok({ changed: { schema: true, created: db.name + '.' + work.name } });
  }

  /* ---------- DROP TABLE ---------- */
  function dropTable(cat, node) {
    var list = [], missing = [], warnings = 0;
    node.tables.forEach(function (tn) {
      var db = cat.dbFor(tn.db), t = db.tables[lc(tn.table)];
      if (!t) { if (node.ifExists) warnings++; else missing.push(db.name + '.' + tn.table); return; }
      list.push({ db: db, table: t });
    });
    if (missing.length) throw E.unknownTable(missing[0].split('.')[0], missing.map(function (m) { return m.split('.').slice(1).join('.'); }).join(','));
    if (cat.fkChecks()) {
      var dropping = new Set(list.map(function (x) { return x.table; }));
      list.forEach(function (x) {
        cat.referencingFks(x.db, x.table).forEach(function (r) {
          if (!dropping.has(r.table)) throw E.fkDropTable(x.table.name, r.fk.name, r.table.name);
        });
      });
    }
    list.forEach(function (x) { delete x.db.tables[lc(x.table.name)]; });
    return ok({ warnings: warnings, changed: { schema: true, dropped: list.map(function (x) { return x.db.name + '.' + x.table.name; }) } });
  }

  /* ---------- ALTER TABLE ---------- */
  function cloneDef(t) {
    return {
      name: t.name, origName: t.name, columns: t.columns.map(function (c) { return Object.assign({}, c); }),
      indexes: t.indexes.map(function (ix) { return { name: ix.name, kind: ix.kind, columns: ix.columns.slice() }; }),
      fks: t.fks.map(function (f) { return Object.assign({}, f, { columns: f.columns.slice(), refColumns: f.refColumns.slice() }); }),
      autoInc: t.autoInc, comment: t.comment, engine: t.engine, collation: t.collation, rows: t.rows
    };
  }
  function placeColumn(work, src, col, srcIndex, position, existingAt) {
    if (existingAt != null) { work.columns.splice(existingAt, 1); src.splice(existingAt, 1); }
    var at = work.columns.length;
    if (position && position.first) at = 0;
    else if (position && position.after) {
      var a = K.colIndex(work, position.after);
      if (a < 0) throw E.unknownColumn(position.after, work.name);
      at = a + 1;
    } else if (existingAt != null) at = existingAt;
    work.columns.splice(at, 0, col);
    src.splice(at, 0, srcIndex);
  }

  function alterTable(cat, node) {
    var res = cat.resolve(node.db, node.table), db = res.db, table = res.table;
    var work = cloneDef(table);
    var src = table.columns.map(function (c, i) { return i; });
    var changedType = {};
    var newFks = [], renames = [], renameTo = null;
    var autoIncOption = null;

    node.actions.forEach(function (a) {
      switch (a.op) {
        case 'noop': break;
        case 'addColumns':
          a.cols.forEach(function (c) { applyAdd(c, null); });
          break;
        case 'addColumn': applyAdd(a.col, a.position); break;
        case 'dropColumn': {
          var i = K.colIndex(work, a.name);
          if (i < 0) throw E.cantDropKey(a.name);
          var cname = work.columns[i].name;
          work.fks.forEach(function (f) { if (f.columns.some(function (c) { return lc(c) === lc(cname); })) throw E.fkDropColumn(cname, f.name); });
          cat.referencingFks(db, table).forEach(function (r) {
            if (r.table === table) return;
            if (r.fk.refColumns.some(function (c) { return lc(c) === lc(cname); })) throw E.fkDropColumn(cname, r.fk.name, r.table.name);
          });
          work.indexes.forEach(function (ix) { ix.columns = ix.columns.filter(function (c) { return lc(c) !== lc(cname); }); });
          work.indexes = work.indexes.filter(function (ix) { return ix.columns.length; });
          work.columns.splice(i, 1); src.splice(i, 1);
          if (!work.columns.length) throw E.dropAllColumns();
          break;
        }
        case 'changeColumn': {
          var oi = K.colIndex(work, a.oldName);
          if (oi < 0) throw E.unknownColumn(a.oldName, work.name);
          var old = work.columns[oi];
          var other = K.colIndex(work, a.col.name);
          if (other >= 0 && other !== oi) throw E.dupColumn(a.col.name);
          var col = makeCol(a.col);
          if (old.notNull && a.col.notNull == null && work.indexes.some(function (ix) { return ix.kind === 'PRIMARY' && ix.columns.some(function (c) { return lc(c) === lc(old.name); }); })) col.notNull = true;
          if (V.typeToSQL(old.type) !== V.typeToSQL(col.type)) changedType[src[oi]] = true;
          if (old.notNull !== col.notNull) changedType[src[oi]] = true;
          if (lc(old.name) !== lc(col.name) || old.name !== col.name) renameRefs(old.name, col.name);
          placeColumn(work, src, col, src[oi], a.position, oi);
          if (a.col.primaryKey) addIndex(work, 'PRIMARY', null, [col.name]);
          if (a.col.unique) addIndex(work, 'UNIQUE', null, [col.name]);
          break;
        }
        case 'renameColumn': {
          var ri = K.colIndex(work, a.from);
          if (ri < 0) throw E.unknownColumn(a.from, work.name);
          var o2 = K.colIndex(work, a.to);
          if (o2 >= 0 && o2 !== ri) throw E.dupColumn(a.to);
          var fromName = work.columns[ri].name;
          work.columns[ri].name = a.to;
          renameRefs(fromName, a.to);
          break;
        }
        case 'addConstraint': {
          var c = a.constraint;
          if (c.kind === 'primary') addIndex(work, 'PRIMARY', null, c.columns);
          else if (c.kind === 'unique') addIndex(work, 'UNIQUE', c.name, c.columns);
          else if (c.kind === 'index') addIndex(work, 'KEY', c.name, c.columns);
          else if (c.kind === 'foreign') newFks.push(addFk(cat, db, work, c));
          break;
        }
        case 'dropPrimary': {
          var pi = findIndex(work.indexes, 'PRIMARY');
          if (pi < 0) throw E.cantDropKey('PRIMARY');
          guardIndexDrop(work.indexes[pi]);
          work.indexes.splice(pi, 1);
          break;
        }
        case 'dropIndex': {
          var xi = findIndex(work.indexes, a.name);
          if (xi < 0) throw E.cantDropKey(a.name);
          guardIndexDrop(work.indexes[xi]);
          work.indexes.splice(xi, 1);
          break;
        }
        case 'dropForeign': {
          var fi = findIndex(work.fks, a.name);
          if (fi < 0) throw E.cantDropKey(a.name);
          work.fks.splice(fi, 1);
          break;
        }
        case 'dropConstraint': {
          var f2 = findIndex(work.fks, a.name);
          if (f2 >= 0) { work.fks.splice(f2, 1); break; }
          var x2 = findIndex(work.indexes, a.name);
          if (x2 >= 0 && work.indexes[x2].kind !== 'KEY') { guardIndexDrop(work.indexes[x2]); work.indexes.splice(x2, 1); break; }
          throw new SOL.SqlError(3940, 'Constraint \'' + a.name + '\' does not exist.', 'This table has no constraint called ' + V.quoteIdent(a.name) + '.');
        }
        case 'renameIndex': {
          var ii = findIndex(work.indexes, a.from);
          if (ii < 0) throw E.cantDropKey(a.from);
          if (findIndex(work.indexes, a.to) >= 0) throw E.dupKeyName(a.to);
          work.indexes[ii].name = a.to;
          break;
        }
        case 'rename': {
          var tdb = a.to.db ? cat.getDb(a.to.db) : db;
          if (tdb !== db) throw E.notSupported('moving tables between databases');
          if (tdb.tables[lc(a.to.table)] && tdb.tables[lc(a.to.table)] !== table) throw E.tableExists(a.to.table);
          checkName(a.to.table, 'table');
          renameTo = a.to.table;
          break;
        }
        case 'setDefault': {
          var si = K.colIndex(work, a.name);
          if (si < 0) throw E.unknownColumn(a.name, work.name);
          var sc = work.columns[si];
          var tmp = makeCol({ name: sc.name, type: sc.type, notNull: sc.notNull, def: a.def, autoIncrement: sc.autoIncrement });
          sc.def = tmp.def;
          break;
        }
        case 'options': {
          var o = a.options;
          if (o.autoIncrement != null) autoIncOption = o.autoIncrement;
          if (o.comment != null) work.comment = o.comment;
          if (o.engine) work.engine = o.engine;
          if (o.collation) work.collation = o.collation;
          break;
        }
      }
    });

    function applyAdd(def, position) {
      if (K.colIndex(work, def.name) >= 0) throw E.dupColumn(def.name);
      var col = makeCol(def);
      placeColumn(work, src, col, null, position, null);
      if (def.primaryKey) addIndex(work, 'PRIMARY', null, [col.name]);
      if (def.unique) addIndex(work, 'UNIQUE', null, [col.name]);
    }
    function renameRefs(from, to) {
      var f = lc(from);
      var fix = function (arr) { return arr.map(function (c) { return lc(c) === f ? to : c; }); };
      work.indexes.forEach(function (ix) { ix.columns = fix(ix.columns); });
      work.fks.forEach(function (fk) {
        fk.columns = fix(fk.columns);
        if (lc(fk.refTable) === lc(work.origName) && !fk.refDb) fk.refColumns = fix(fk.refColumns);
      });
      renames.push({ from: from, to: to });
    }
    function guardIndexDrop(ix) {
      var others = work.indexes.filter(function (x) { return x !== ix; });
      work.fks.forEach(function (fk) {
        if (indexSupports(ix, fk.columns) && !others.some(function (x) { return indexSupports(x, fk.columns); })) throw E.fkDropIndex(ix.name);
      });
      if (cat.fkChecks()) {
        cat.referencingFks(db, table).forEach(function (r) {
          if (r.table === table) return;
          if (indexSupports(ix, r.fk.refColumns) && !others.some(function (x) { return x.kind !== 'KEY' && indexSupports(x, r.fk.refColumns); }) && !others.some(function (x) { return indexSupports(x, r.fk.refColumns); })) throw E.fkDropIndex(ix.name);
        });
      }
    }

    validateAutoInc(work);
    work.indexes.forEach(function (ix) {
      if (ix.kind !== 'PRIMARY') return;
      ix.columns.forEach(function (c) { var col = work.columns[K.colIndex(work, c)]; if (col._explicitNull) throw E.pkNullable(); col.notNull = true; });
    });
    cleanCols(work);

    /* convert the rows */
    var autoCol = work.columns.findIndex(function (c) { return c.autoIncrement; });
    var counter = 1;
    if (autoCol >= 0 && src[autoCol] != null) {
      table.rows.forEach(function (r) { var v = r[src[autoCol]]; if (typeof v === 'number' && v >= counter) counter = v + 1; });
    }
    var newRows = table.rows.map(function (old, r) {
      return work.columns.map(function (col, j) {
        var s = src[j], v;
        if (s == null) {
          if (col.autoIncrement) return counter++;
          v = K.defaultValue(col);
          if (v == null && col.notNull) v = K.implicitDefault(col);
          return v;
        }
        v = old[s];
        if (changedType[s]) {
          if (v == null && col.notNull) throw new SOL.SqlError(1138, 'Invalid use of NULL value', 'The column ' + V.quoteIdent(col.name) + ' has empty (NULL) values, so it cannot be made NOT NULL. Fill those cells first.');
          v = V.coerce(v, col, r + 1);
        } else if (v == null && col.notNull) {
          throw new SOL.SqlError(1138, 'Invalid use of NULL value', 'The column ' + V.quoteIdent(col.name) + ' has empty (NULL) values, so it cannot become part of the PRIMARY KEY. Fill those cells first.');
        }
        return v;
      });
    });
    if (autoCol >= 0) {
      newRows.forEach(function (r) { var v = r[autoCol]; if (typeof v === 'number' && v >= counter) counter = v + 1; });
      work.autoInc = Math.max(work.autoInc || 1, counter);
    }
    if (autoIncOption != null) work.autoInc = Math.max(autoIncOption, autoCol >= 0 ? counter : 1);

    var temp = Object.assign({}, work, { rows: newRows });
    newRows.forEach(function (row) { cat.checkUnique(db, temp, row, newRows); });
    if (newFks.length && cat.fkChecks()) {
      newRows.forEach(function (row) { cat.checkChildRow(db, temp, row, newFks); });
    }
    /* types of existing foreign keys must still match */
    work.fks.forEach(function (fk) {
      var parent = fk.refTable && !fk.refDb && (lc(fk.refTable) === lc(work.origName)) ? work : (cat.fkParent(db, fk) || {}).table;
      if (!parent) return;
      fk.columns.forEach(function (c, i) {
        var cc = work.columns[K.colIndex(work, c)], pci = K.colIndex(parent, fk.refColumns[i]);
        if (cc && pci >= 0 && !typesCompatible(cc.type, parent.columns[pci].type)) throw E.fkIncompatible(cc.name, parent.columns[pci].name, fk.name);
      });
    });
    var referencing = cat.referencingFks(db, table).filter(function (r) { return r.table !== table; });
    referencing.forEach(function (r) {
      r.fk.refColumns.forEach(function (rc, i) {
        var name = rc;
        renames.forEach(function (rn) { if (lc(name) === lc(rn.from)) name = rn.to; });
        var pci = K.colIndex(work, name), cci = K.colIndex(r.table, r.fk.columns[i]);
        if (pci < 0 || cci < 0) return;
        if (!typesCompatible(r.table.columns[cci].type, work.columns[pci].type)) throw E.fkIncompatible(r.table.columns[cci].name, work.columns[pci].name, r.fk.name);
      });
    });

    /* commit */
    referencing.forEach(function (r) {
      r.fk.refColumns = r.fk.refColumns.map(function (c) { var n = c; renames.forEach(function (rn) { if (lc(n) === lc(rn.from)) n = rn.to; }); return n; });
      if (renameTo) r.fk.refTable = renameTo;
    });
    work.fks.forEach(function (fk) { if (renameTo && !fk.refDb && lc(fk.refTable) === lc(work.origName)) fk.refTable = renameTo; });
    table.columns = work.columns;
    table.indexes = work.indexes;
    table.fks = work.fks;
    table.rows = newRows;
    table.autoInc = work.autoInc;
    table.comment = work.comment;
    table.engine = work.engine;
    table.collation = work.collation;
    table.updated = K.nowString();
    if (renameTo) {
      delete db.tables[lc(table.name)];
      table.name = renameTo;
      db.tables[lc(renameTo)] = table;
    }
    return ok({ affected: node.fromCreateIndex ? 0 : newRows.length, changed: { schema: true, altered: db.name + '.' + table.name, renamedFrom: renameTo ? db.name + '.' + work.origName : null } });
  }

  function renameTable(cat, node) {
    var last = null;
    node.pairs.forEach(function (p) {
      last = alterTable(cat, { db: p.from.db, table: p.from.table, actions: [{ op: 'rename', to: p.to }] });
    });
    return ok({ changed: last ? last.changed : { schema: true } });
  }

  SOL.ddl = {
    createDatabase: createDatabase, dropDatabase: dropDatabase, alterDatabase: alterDatabase, use: use,
    createTable: createTable, dropTable: dropTable, alterTable: alterTable, renameTable: renameTable, typesCompatible: typesCompatible
  };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
