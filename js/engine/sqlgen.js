/* My SOL engine: generated SQL text (SHOW CREATE TABLE, column definitions,
 * and the HeidiSQL-style .sql export used in lesson 24). */
(function (SOL) {
  'use strict';
  var V = SOL.values, K = SOL.catalog;
  var Q = V.quoteIdent, lc = K.lc;

  function defaultSQL(col) {
    if (col.autoIncrement) return '';
    if (!col.def) return col.notNull ? '' : ' DEFAULT NULL';
    if (col.def.kind === 'null') return ' DEFAULT NULL';
    if (col.def.kind === 'now') return ' DEFAULT CURRENT_TIMESTAMP';
    var v = col.def.v;
    return ' DEFAULT ' + V.quoteStr(V.format(v, col.type.base === 'DECIMAL' ? { kind: 'dec', scale: col.type.scale } : null));
  }
  /* `name` TYPE [NOT NULL] [DEFAULT ...] [AUTO_INCREMENT] [COMMENT '...'] */
  function columnSQL(col) {
    var s = Q(col.name) + ' ' + V.typeToSQL(col.type);
    if (col.notNull) s += ' NOT NULL';
    s += defaultSQL(col);
    if (col.autoIncrement) s += ' AUTO_INCREMENT';
    if (col.comment) s += ' COMMENT ' + V.quoteStr(col.comment);
    return s;
  }
  function indexSQL(ix) {
    var cols = ix.columns.map(Q).join(',');
    if (ix.kind === 'PRIMARY') return 'PRIMARY KEY (' + cols + ')';
    if (ix.kind === 'UNIQUE') return 'UNIQUE KEY ' + Q(ix.name) + ' (' + cols + ')';
    return 'KEY ' + Q(ix.name) + ' (' + cols + ')';
  }
  function fkSQL(fk, explicit) {
    var s = 'CONSTRAINT ' + Q(fk.name) + ' FOREIGN KEY (' + fk.columns.map(Q).join(', ') + ') REFERENCES ' +
      (fk.refDb ? Q(fk.refDb) + '.' : '') + Q(fk.refTable) + ' (' + fk.refColumns.map(Q).join(', ') + ')';
    if (explicit || (fk.onUpdate !== 'RESTRICT' && fk.onUpdate !== 'NO ACTION')) s += ' ON UPDATE ' + fk.onUpdate;
    if (explicit || (fk.onDelete !== 'RESTRICT' && fk.onDelete !== 'NO ACTION')) s += ' ON DELETE ' + fk.onDelete;
    return s;
  }
  function createTableSQL(db, t, opts) {
    opts = opts || {};
    var lines = t.columns.map(columnSQL)
      .concat(t.indexes.map(indexSQL))
      .concat(t.fks.map(function (f) { return fkSQL(f, false); }));
    var s = 'CREATE TABLE ' + (opts.ifNotExists ? 'IF NOT EXISTS ' : '') + Q(t.name) + ' (\n  ' + lines.join(',\n  ') + '\n) ENGINE=' + (t.engine || 'InnoDB');
    var hasAuto = t.columns.some(function (c) { return c.autoIncrement; });
    if (hasAuto && t.autoInc > 1) s += ' AUTO_INCREMENT=' + t.autoInc;
    s += ' DEFAULT CHARSET=' + (db.charset || 'utf8mb4') + ' COLLATE=' + (t.collation || db.collation || 'utf8mb4_general_ci');
    if (t.comment) s += ' COMMENT=' + V.quoteStr(t.comment);
    return s;
  }
  function createDatabaseSQL(db) {
    return 'CREATE DATABASE ' + Q(db.name) + ' /*!40100 DEFAULT CHARACTER SET ' + (db.charset || 'utf8mb4') + ' COLLATE ' + (db.collation || 'utf8mb4_general_ci') + ' */';
  }

  /* Parents before children (tables referenced by a foreign key come first). */
  function orderTables(db, tables) {
    var byName = {}, out = [], state = {};
    tables.forEach(function (t) { byName[lc(t.name)] = t; });
    function visit(t) {
      var k = lc(t.name);
      if (state[k] === 2) return;
      if (state[k] === 1) return; /* cycle: keep current order */
      state[k] = 1;
      t.fks.forEach(function (f) {
        if (f.refDb && lc(f.refDb) !== lc(db.name)) return;
        var p = byName[lc(f.refTable)];
        if (p && p !== t) visit(p);
      });
      state[k] = 2;
      out.push(t);
    }
    tables.slice().sort(function (a, b) { return lc(a.name) < lc(b.name) ? -1 : 1; }).forEach(visit);
    return out;
  }

  function rowMeta(col) {
    if (col.type.base === 'DECIMAL') return { kind: 'dec', scale: col.type.scale };
    return null;
  }
  function insertSQL(t, rows, tableRef) {
    var cols = t.columns.map(function (c) { return Q(c.name); }).join(', ');
    var metas = t.columns.map(rowMeta);
    var vals = rows.map(function (r) { return '\t(' + r.map(function (v, i) { return V.literal(v, metas[i]); }).join(', ') + ')'; });
    return 'INSERT INTO ' + (tableRef || Q(t.name)) + ' (' + cols + ') VALUES\n' + vals.join(',\n') + ';';
  }

  /* opts: { dbDrop, dbCreate, tableDrop, tableCreate, data: 'none'|'insert'|'delete+insert', tables: [names] | null } */
  function dump(cat, db, opts) {
    var p = function (n) { return (n < 10 ? '0' : '') + n; }, d = new Date();
    var out = [];
    out.push('-- --------------------------------------------------------');
    out.push('-- Host:                         127.0.0.1');
    out.push('-- Server version:               8.0.36 - My SOL practice server');
    out.push('-- Server OS:                    Browser');
    out.push('-- My SOL Version:               1.0');
    out.push('-- Exported:                     ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()));
    out.push('-- --------------------------------------------------------');
    out.push('');
    out.push('/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;');
    out.push('/*!40101 SET NAMES utf8 */;');
    out.push('/*!50503 SET NAMES utf8mb4 */;');
    out.push('/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;');
    out.push('/*!40103 SET TIME_ZONE=\'+00:00\' */;');
    out.push('/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;');
    out.push('/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE=\'NO_AUTO_VALUE_ON_ZERO\' */;');
    out.push('/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;');
    out.push('');
    if (opts.dbDrop || opts.dbCreate) {
      out.push('');
      out.push('-- Dumping database structure for ' + db.name);
      if (opts.dbDrop) out.push('DROP DATABASE IF EXISTS ' + Q(db.name) + ';');
      if (opts.dbCreate) out.push('CREATE DATABASE IF NOT EXISTS ' + Q(db.name) + ' /*!40100 DEFAULT CHARACTER SET ' + (db.charset || 'utf8mb4') + ' COLLATE ' + (db.collation || 'utf8mb4_general_ci') + ' */;');
    }
    out.push('USE ' + Q(db.name) + ';');
    var all = cat.listTables(db);
    var chosen = opts.tables ? all.filter(function (t) { return opts.tables.some(function (n) { return lc(n) === lc(t.name); }); }) : all;
    orderTables(db, chosen).forEach(function (t) {
      if (opts.tableDrop || opts.tableCreate) {
        out.push('');
        out.push('-- Dumping structure for table ' + db.name + '.' + t.name);
        if (opts.tableDrop) out.push('DROP TABLE IF EXISTS ' + Q(t.name) + ';');
        if (opts.tableCreate) out.push(createTableSQL(db, t, { ifNotExists: true }) + ';');
      }
      if (opts.data && opts.data !== 'none') {
        out.push('');
        out.push('-- Dumping data for table ' + db.name + '.' + t.name + ': ~' + t.rows.length + ' rows (approximately)');
        if (opts.data === 'delete+insert') out.push('DELETE FROM ' + Q(t.name) + ';');
        if (t.rows.length) out.push(insertSQL(t, t.rows));
      }
    });
    out.push('');
    out.push('/*!40103 SET TIME_ZONE=IFNULL(@OLD_TIME_ZONE, \'system\') */;');
    out.push('/*!40101 SET SQL_MODE=IFNULL(@OLD_SQL_MODE, \'\') */;');
    out.push('/*!40014 SET FOREIGN_KEY_CHECKS=IFNULL(@OLD_FOREIGN_KEY_CHECKS, 1) */;');
    out.push('/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;');
    out.push('/*!40111 SET SQL_NOTES=IFNULL(@OLD_SQL_NOTES, 1) */;');
    out.push('');
    return out.join('\n');
  }

  SOL.sqlgen = {
    columnSQL: columnSQL, indexSQL: indexSQL, fkSQL: fkSQL, createTableSQL: createTableSQL, createDatabaseSQL: createDatabaseSQL,
    orderTables: orderTables, insertSQL: insertSQL, dump: dump, defaultSQL: defaultSQL
  };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
