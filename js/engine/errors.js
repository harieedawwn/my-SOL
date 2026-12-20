/* My SOL engine: error objects.
 * Every error the engine throws is a SqlError with the MySQL error code, the
 * MySQL-style message (what students will also see in real HeidiSQL) and a
 * plain-English explanation of what went wrong and how to fix it. */
(function (SOL) {
  'use strict';

  function SqlError(code, message, explain) {
    this.name = 'SqlError';
    this.code = code;
    this.message = message;
    this.explain = explain || '';
  }
  SqlError.prototype = Object.create(Error.prototype);
  SqlError.prototype.constructor = SqlError;
  SqlError.prototype.title = function () { return 'SQL Error (' + this.code + ')'; };
  SqlError.prototype.toString = function () { return this.title() + ': ' + this.message; };

  var q = function (s) { return "'" + s + "'"; };
  var bq = function (s) { return '`' + s + '`'; };

  var KEYWORDS_FOR_TYPO = ['SELECT', 'FROM', 'WHERE', 'ORDER', 'BY', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
    'DELETE', 'CREATE', 'TABLE', 'DATABASE', 'DROP', 'ALTER', 'INNER', 'JOIN', 'LIMIT', 'LIKE', 'AND', 'OR',
    'NOT', 'NULL', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'UNIQUE', 'AUTO_INCREMENT', 'DEFAULT', 'VARCHAR',
    'INT', 'INTEGER', 'BETWEEN', 'USE', 'ASC', 'DESC', 'GRANT', 'REVOKE', 'ADD', 'SHOW', 'TABLES', 'DESCRIBE'];

  function editDistance(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) { d[i] = [i]; }
    for (j = 0; j <= n; j++) { d[0][j] = j; }
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        /* swapped neighbours (FORM for FROM) count as one typo */
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[m][n];
  }

  function guessKeyword(word) {
    if (!word || word.length < 3) return null;
    var w = word.toUpperCase(), best = null, bestD = 3;
    KEYWORDS_FOR_TYPO.forEach(function (k) {
      if (k === w) return;
      var dist = editDistance(w, k);
      var limit = k.length <= 4 ? 1 : 2;
      if (dist <= limit && dist < bestD) { best = k; bestD = dist; }
    });
    return best;
  }

  var E = {
    SqlError: SqlError,
    guessKeyword: guessKeyword,

    syntax: function (near, line, hint) {
      var shown = near.length > 80 ? near.slice(0, 80) : near;
      var explain;
      var first = (near.match(/^[A-Za-z_]+/) || [''])[0];
      var guess = guessKeyword(first);
      if (hint) explain = hint;
      else if (guess) explain = 'My SOL could not understand the word "' + first + '". Did you mean ' + guess + '?';
      else if (near === '') explain = 'The statement ended too early. Something is missing at the end, for example a closing bracket, a value, or a table name.';
      else explain = 'My SOL stopped understanding the statement at the text shown after "near". Check the spelling of keywords and names, the commas between items, and that every bracket and quote is closed.';
      return new SqlError(1064, 'You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near ' + q(shown) + ' at line ' + line, explain);
    },
    notSupported: function (feature, why) {
      return new SqlError(1235, 'This version of My SOL doesn\'t yet support ' + q(feature),
        (why || (feature + ' is not part of the grade 11 course, so My SOL leaves it out.')) + ' Real MySQL does support it.');
    },
    noDatabase: function () {
      return new SqlError(1046, 'No database selected',
        'My SOL does not know which database to use. Click a database in the tree on the left, run USE mymusic; first, or write the table as mymusic.tablename.');
    },
    unknownDatabase: function (db) {
      return new SqlError(1049, 'Unknown database ' + q(db), 'There is no database called ' + bq(db) + '. Check the spelling, or create it first with CREATE DATABASE ' + db + ';');
    },
    dbExists: function (db) {
      return new SqlError(1007, 'Can\'t create database ' + q(db) + '; database exists', 'A database called ' + bq(db) + ' already exists. Use another name, or write CREATE DATABASE IF NOT EXISTS ' + db + ';');
    },
    dbNotExists: function (db) {
      return new SqlError(1008, 'Can\'t drop database ' + q(db) + '; database doesn\'t exist', 'There is no database called ' + bq(db) + ' to delete. Write DROP DATABASE IF EXISTS ' + db + '; to skip this error.');
    },
    noTable: function (db, t) {
      return new SqlError(1146, 'Table ' + q(db + '.' + t) + ' doesn\'t exist', 'The database ' + bq(db) + ' has no table called ' + bq(t) + '. Check the spelling, or look at the table list in the tree on the left.');
    },
    unknownTable: function (db, t) {
      return new SqlError(1051, 'Unknown table ' + q(db + '.' + t), 'There is no table ' + bq(t) + ' to delete. Write DROP TABLE IF EXISTS ' + t + '; to skip this error.');
    },
    tableExists: function (t) {
      return new SqlError(1050, 'Table ' + q(t) + ' already exists', 'This database already has a table called ' + bq(t) + '. Pick another name, delete the old table first, or write CREATE TABLE IF NOT EXISTS.');
    },
    unknownColumn: function (name, where) {
      return new SqlError(1054, 'Unknown column ' + q(name) + ' in ' + q(where),
        'There is no column called ' + bq(name) + ' in the tables this statement uses. Check the spelling, and check that the table that has this column is in the FROM or JOIN part.' +
        (/^[^.`]+$/.test(name) && /clause|field list/.test(where) ? ' If ' + name + ' is a text value and not a column name, put it in quotes: \'' + name + '\'.' : ''));
    },
    ambiguous: function (name, where) {
      return new SqlError(1052, 'Column ' + q(name) + ' in ' + where + ' is ambiguous',
        'More than one of the joined tables has a column called ' + bq(name) + ', so My SOL does not know which one you mean. Put the table name in front, for example nhacsi.' + name + '.');
    },
    notUniqueAlias: function (a) {
      return new SqlError(1066, 'Not unique table/alias: ' + q(a), 'The same table name or alias is used twice in FROM and JOIN. Give one of them another alias with AS.');
    },
    dupColumn: function (c) {
      return new SqlError(1060, 'Duplicate column name ' + q(c), 'Two columns have the name ' + bq(c) + '. Every column in a table needs its own name.');
    },
    multiplePK: function () {
      return new SqlError(1068, 'Multiple primary key defined', 'A table can have only one PRIMARY KEY. If the key needs several columns, list them together: PRIMARY KEY (col1, col2).');
    },
    autoIncKey: function () {
      return new SqlError(1075, 'Incorrect table definition; there can be only one auto column and it must be defined as a key',
        'An AUTO_INCREMENT column must be the PRIMARY KEY (or part of another key), and a table can have only one of them. Make the column the primary key, for example PRIMARY KEY (id).');
    },
    keyColumnMissing: function (c) {
      return new SqlError(1072, 'Key column ' + q(c) + ' doesn\'t exist in table', 'The key or index uses a column ' + bq(c) + ' that the table does not have. Check the spelling.');
    },
    dupKeyName: function (k) {
      return new SqlError(1061, 'Duplicate key name ' + q(k), 'The table already has an index called ' + bq(k) + '. Choose another name.');
    },
    cantDropKey: function (k) {
      return new SqlError(1091, 'Can\'t DROP ' + q(k) + '; check that column/key exists', 'The table has no column, index or foreign key called ' + bq(k) + '.');
    },
    columnCount: function (row) {
      return new SqlError(1136, 'Column count doesn\'t match value count at row ' + row,
        'The number of values in brackets does not match the number of columns. Row ' + row + ' needs exactly one value for each column in the list (or for every column of the table if there is no list).');
    },
    columnTwice: function (c) {
      return new SqlError(1110, 'Column ' + q(c) + ' specified twice', 'The column ' + bq(c) + ' appears twice in the column list.');
    },
    cannotBeNull: function (c) {
      return new SqlError(1048, 'Column ' + q(c) + ' cannot be null', 'The column ' + bq(c) + ' is NOT NULL, so it must have a value. Give it a value, or allow NULL in the table design.');
    },
    noDefault: function (c) {
      return new SqlError(1364, 'Field ' + q(c) + ' doesn\'t have a default value', 'The column ' + bq(c) + ' is NOT NULL and has no default value, so you must give it a value in this INSERT.');
    },
    dataTooLong: function (c, row, len) {
      return new SqlError(1406, 'Data too long for column ' + q(c) + ' at row ' + row, 'The text is longer than the column allows (' + len + ' characters). Shorten it, or make the column longer in the table design.');
    },
    incorrectValue: function (kind, v, c, row) {
      var map = { integer: 1366, decimal: 1366, 'double': 1366, date: 1292, time: 1292, datetime: 1292, year: 1292 };
      var tip = {
        integer: 'This column only takes whole numbers such as 7 or 2024.',
        decimal: 'This column only takes numbers such as 8.5.',
        'double': 'This column only takes numbers such as 8.5.',
        date: 'Dates are written as \'YYYY-MM-DD\', for example \'2025-09-05\'.',
        time: 'Times are written as \'HH:MM:SS\', for example \'07:30:00\'.',
        datetime: 'Date and time are written as \'YYYY-MM-DD HH:MM:SS\'.',
        year: 'A year is written as four digits, for example 2025.'
      }[kind] || '';
      return new SqlError(map[kind] || 1366, 'Incorrect ' + kind + ' value: ' + q(v) + ' for column ' + q(c) + ' at row ' + row, tip);
    },
    outOfRange: function (c, row) {
      return new SqlError(1264, 'Out of range value for column ' + q(c) + ' at row ' + row, 'The number is too big or too small for the data type of ' + bq(c) + '.');
    },
    duplicateEntry: function (entry, table, key, detail) {
      return new SqlError(1062, 'Duplicate entry ' + q(entry) + ' for key ' + q(table + '.' + key),
        detail || ('Table ' + bq(table) + ' already has a row with this value, and the index ' + bq(key) + ' does not allow the same value twice.'));
    },
    fkChildFails: function (db, child, fkText, detail) {
      return new SqlError(1452, 'Cannot add or update a child row: a foreign key constraint fails (' + bq(db) + '.' + bq(child) + ', ' + fkText + ')', detail);
    },
    fkParentFails: function (db, child, fkText, detail) {
      return new SqlError(1451, 'Cannot delete or update a parent row: a foreign key constraint fails (' + bq(db) + '.' + bq(child) + ', ' + fkText + ')', detail);
    },
    fkNoRefTable: function (t) {
      return new SqlError(1824, 'Failed to open the referenced table ' + q(t), 'The foreign key points to a table ' + bq(t) + ' that does not exist yet. Create the parent table first, then the table with the foreign key.');
    },
    fkMissingIndex: function (name, t) {
      return new SqlError(1822, 'Failed to add the foreign key constraint. Missing index for constraint ' + q(name) + ' in the referenced table ' + q(t),
        'A foreign key must point to the PRIMARY KEY (or a UNIQUE key) of the parent table ' + bq(t) + '. Point it at the parent table\'s key column.');
    },
    fkMissingColumn: function (c, name, t) {
      return new SqlError(3734, 'Failed to add the foreign key constraint. Missing column ' + q(c) + ' for constraint ' + q(name) + ' in the referenced table ' + q(t),
        'The parent table ' + bq(t) + ' has no column called ' + bq(c) + '.');
    },
    fkIncompatible: function (c, rc, name) {
      return new SqlError(3780, 'Referencing column ' + q(c) + ' and referenced column ' + q(rc) + ' in foreign key constraint ' + q(name) + ' are incompatible.',
        'A foreign key column must have the same data type as the column it points to (for example both INT).');
    },
    fkCountMismatch: function (name) {
      return new SqlError(1239, 'Incorrect foreign key definition for ' + q(name) + ': Key reference and table reference don\'t match',
        'The foreign key lists a different number of columns on each side. Give one parent column for each child column.');
    },
    fkSetNullNotNull: function (c, name) {
      return new SqlError(1830, 'Column ' + q(c) + ' cannot be NOT NULL: needed in a foreign key constraint ' + q(name) + ' SET NULL',
        'ON DELETE SET NULL or ON UPDATE SET NULL needs a column that allows NULL. Tick Allow NULL for ' + bq(c) + ', or choose another action.');
    },
    fkDropTable: function (t, fk, child) {
      return new SqlError(3730, 'Cannot drop table ' + q(t) + ' referenced by a foreign key constraint ' + q(fk) + ' on table ' + q(child) + '.',
        'Table ' + bq(child) + ' still points to ' + bq(t) + '. Delete ' + bq(child) + ' first (or remove its foreign key), then delete ' + bq(t) + '.');
    },
    fkDropColumn: function (c, fk, t) {
      return new SqlError(t ? 1829 : 1828, 'Cannot drop column ' + q(c) + ': needed in a foreign key constraint ' + q(fk) + (t ? ' of table ' + q(t) : ''),
        'This column is used by the foreign key ' + bq(fk) + '. Remove the foreign key first.');
    },
    fkDropIndex: function (k) {
      return new SqlError(1553, 'Cannot drop index ' + q(k) + ': needed in a foreign key constraint', 'A foreign key uses this index. Remove the foreign key first.');
    },
    truncateReferenced: function (db, t, child, fk) {
      return new SqlError(1701, 'Cannot truncate a table referenced in a foreign key constraint (' + bq(db) + '.' + bq(child) + ', CONSTRAINT ' + bq(fk) + ')',
        'Other rows point to this table, so it cannot be emptied all at once. Empty the child table ' + bq(child) + ' first.');
    },
    groupFunction: function () {
      return new SqlError(1111, 'Invalid use of group function', 'AVG, COUNT, SUM, MIN and MAX cannot be used in WHERE. Use them in the SELECT list.');
    },
    onlyFullGroupBy: function (n, col) {
      return new SqlError(1140, 'In aggregated query without GROUP BY, expression #' + n + ' of SELECT list contains nonaggregated column ' + q(col) + '; this is incompatible with sql_mode=only_full_group_by',
        'When the SELECT list has AVG, COUNT, SUM, MIN or MAX, the result is a single row, so other columns cannot be shown next to them. Remove the column ' + bq(col.split('.').pop()) + ' from the SELECT list.');
    },
    noTablesUsed: function () {
      return new SqlError(1096, 'No tables used', 'SELECT * needs a table. Add FROM tablename.');
    },
    unknownFunction: function (name, db) {
      return new SqlError(1305, 'FUNCTION ' + (db ? db + '.' : '') + name + ' does not exist',
        'My SOL does not know a function called ' + name + '. The functions from the course are AVG, COUNT, SUM, MIN and MAX. Check that there is no space between the function name and the bracket.');
    },
    wrongArgs: function (name) {
      return new SqlError(1582, 'Incorrect parameter count in the call to native function ' + q(name), 'The function ' + name + ' was given the wrong number of values in its brackets.');
    },
    unknownSystemVariable: function (n) {
      return new SqlError(1193, 'Unknown system variable ' + q(n), 'My SOL does not know the setting ' + n + '.');
    },
    tooBigRow: function () { return new SqlError(1118, 'Row size too large', 'The table has too many or too long columns.'); },
    varcharLength: function (c) {
      return new SqlError(1074, 'Column length too big for column ' + q(c) + ' (max = 16383); use BLOB or TEXT instead', 'Make the length of ' + bq(c) + ' smaller, or use TEXT.');
    },
    blobDefault: function (c) {
      return new SqlError(1101, 'BLOB, TEXT, GEOMETRY or JSON column ' + q(c) + ' can\'t have a default value', 'TEXT columns cannot have a DEFAULT value. Remove the default.');
    },
    invalidDefault: function (c) {
      return new SqlError(1067, 'Invalid default value for ' + q(c), 'The DEFAULT value does not fit the data type of ' + bq(c) + '.');
    },
    tableMustHaveColumns: function () {
      return new SqlError(1113, 'A table must have at least 1 column', 'Add at least one column before saving the table.');
    },
    wrongDbName: function (n) { return new SqlError(1102, 'Incorrect database name ' + q(n), 'Database names cannot be empty or end with a space.'); },
    wrongTableName: function (n) { return new SqlError(1103, 'Incorrect table name ' + q(n), 'Table names cannot be empty or end with a space.'); },
    wrongColumnName: function (n) { return new SqlError(1166, 'Incorrect column name ' + q(n), 'Column names cannot be empty or end with a space.'); },
    keyTooLong: function () { return new SqlError(1071, 'Specified key was too long; max key length is 3072 bytes', 'The index has too many long text columns.'); },
    pkNullable: function () { return new SqlError(1171, 'All parts of a PRIMARY KEY must be NOT NULL; if you need NULL in a key, use UNIQUE instead', 'Primary key columns cannot allow NULL.'); },
    dropAllColumns: function () { return new SqlError(1090, 'You can\'t delete all columns with ALTER TABLE; use DROP TABLE instead', 'A table must keep at least one column.'); }
  };

  SOL.errors = E;
  SOL.SqlError = SqlError;
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
