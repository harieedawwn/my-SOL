/* My SOL engine: parser for the grade 11 MySQL subset.
 * parse(stmt) takes one statement from lexer.split() and returns an AST node.
 * Anything outside the course (GROUP BY, LEFT JOIN, subqueries...) is rejected
 * with a friendly 1235 "not supported" error instead of a confusing 1064. */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values;

  var RESERVED = {};
  ('ADD ALL ALTER AND AS ASC BETWEEN BIGINT BY CASCADE CASE CHANGE CHAR CHARACTER CHECK COLLATE COLUMN CONSTRAINT CREATE CROSS ' +
    'CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP DATABASE DATABASES DECIMAL DEFAULT DELETE DESC DESCRIBE DISTINCT DIV DOUBLE DROP ELSE END EXISTS ' +
    'EXPLAIN FALSE FLOAT FOR FOREIGN FROM FULLTEXT GRANT GROUP HAVING IF IGNORE IN INDEX INNER INSERT INT INTEGER INTERVAL INTO IS JOIN KEY KEYS ' +
    'LEFT LIKE LIMIT LOCK MOD MODIFY NATURAL NOT NULL NUMERIC ON OR ORDER OUTER OVER PARTITION PRIMARY REAL REFERENCES RENAME REPLACE RESTRICT ' +
    'REVOKE RIGHT SELECT SET SHOW SMALLINT STRAIGHT_JOIN TABLE THEN TINYINT TO TRUE UNION UNIQUE UNLOCK UNSIGNED UPDATE USE USING VALUES ' +
    'VARCHAR WHEN WHERE WINDOW WITH XOR ZEROFILL EXCEPT INTERSECT LATERAL RECURSIVE').split(' ').forEach(function (w) { RESERVED[w] = true; });

  var AGGREGATES = { COUNT: 1, SUM: 1, AVG: 1, MIN: 1, MAX: 1 };
  var OUT_OF_SCOPE_AGG = { GROUP_CONCAT: 1, STD: 1, STDDEV: 1, VARIANCE: 1, BIT_AND: 1, BIT_OR: 1, JSON_ARRAYAGG: 1 };
  var FK_ACTIONS = ['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION', 'SET DEFAULT'];

  function Parser(stmt) {
    this.toks = stmt.tokens;
    this.i = 0;
    this.src = stmt.src;
    this.stmtPos = stmt.pos;
    this.stmtLine = stmt.line;
    this.endPos = stmt.pos + stmt.text.length;
  }
  var P = Parser.prototype;

  P.peek = function (k) { return this.toks[Math.min(this.i + (k || 0), this.toks.length - 1)]; };
  P.next = function () { var t = this.toks[this.i]; if (this.i < this.toks.length - 1) this.i++; return t; };
  P.isWord = function (u, k) { var t = this.peek(k); return t.t === 'word' && t.u === u; };
  P.isOp = function (v, k) { var t = this.peek(k); return t.t === 'op' && t.v === v; };
  P.acceptWord = function (u) { if (this.isWord(u)) { this.next(); return true; } return false; };
  P.acceptOp = function (v) { if (this.isOp(v)) { this.next(); return true; } return false; };
  P.fail = function (tok, hint) {
    tok = tok || this.peek();
    if (tok.t === 'bad' && !hint) {
      hint = tok.reason === 'string' ? 'A text value was opened with a quote but never closed. Add the closing quote \' at the end of the text.' :
        tok.reason === 'ident' ? 'A name was opened with a backtick ` but never closed.' :
        tok.reason === 'comment' ? 'A comment /* was never closed with */.' : null;
    }
    if (!hint) hint = this.contextHint(tok);
    var near = tok.t === 'eof' ? '' : this.src.slice(tok.pos, Math.max(this.endPos, tok.pos));
    throw E.syntax(near, tok.line - this.stmtLine + 1, hint);
  };
  /* Friendlier explanations for the mistakes students make most: a keyword typo that
   * MySQL read as a name, ORDER without BY, missing quotes around text, and a missing
   * comma or AND between two items. The MySQL error message itself stays unchanged. */
  var CLAUSE_TYPO = /^(WHERE|ORDER|FROM|JOIN|INNER|SET|VALUES|LIMIT|AND|OR|ON|INTO|BY)$/;
  var ENDS_ITEM = /^(INT|INTEGER|TINYINT|SMALLINT|BIGINT|BOOLEAN|BOOL|FLOAT|DOUBLE|REAL|TEXT|DATE|TIME|DATETIME|YEAR|NULL|UNSIGNED|AUTO_INCREMENT|ASC|DESC)$/;
  function isValueEnd(t) { return t && (t.t === 'qid' || t.t === 'str' || t.t === 'num' || (t.t === 'word' && (!RESERVED[t.u] || ENDS_ITEM.test(t.u))) || (t.t === 'op' && t.v === ')')); }
  function isValueStart(t) { return t && (t.t === 'qid' || t.t === 'str' || t.t === 'num' || (t.t === 'word' && !RESERVED[t.u])); }
  P.contextHint = function (tok) {
    var toks = this.toks, i = toks.indexOf(tok);
    if (i < 0) return null;
    var prev = i > 0 ? toks[i - 1] : null, before = i > 1 ? toks[i - 2] : null;
    if (tok.t === 'word' && E.guessKeyword(tok.v)) return null;
    if (prev && prev.t === 'word' && !RESERVED[prev.u]) {
      var g = E.guessKeyword(prev.v);
      if (g && CLAUSE_TYPO.test(g)) return 'My SOL read "' + prev.v + '" as a name, not as a keyword. Did you mean ' + g + '?';
    }
    if (prev && prev.t === 'word' && prev.u === 'ORDER' && !(tok.t === 'word' && tok.u === 'BY')) return 'Sorting is written ORDER BY, with BY right after ORDER.';
    if (prev && prev.t === 'op' && prev.v === '=' && tok.t === 'op' && tok.v === '=') return 'SQL compares with a single = (not ==). Write WHERE id = 1.';
    if (tok.t === 'op' && tok.v === '%') return 'A LIKE pattern is text, so it needs quotes around it: LIKE \'%Dung%\'.';
    if (tok.t === 'op' && tok.v === '(' && prev && prev.t === 'op' && prev.v === ')' && toks.slice(0, i).some(function (t) { return t.t === 'word' && t.u === 'VALUES'; })) return 'When you insert several rows, put a comma between the groups of values: VALUES (1, \'a\'), (2, \'b\');';
    if (prev && prev.t === 'op' && prev.v === '*' && isValueStart(tok) && toks.length && toks[0].t === 'word' && toks[0].u === 'SELECT' && !toks.slice(0, i).some(function (t) { return t.t === 'word' && t.u === 'FROM'; })) return 'FROM is missing: after SELECT * write FROM and then the table name, for example SELECT * FROM casi;';
    if ((tok.t === 'eof' || (tok.t === 'op' && tok.v === ';')) && prev && prev.t === 'word' && prev.u === 'BY') return 'Nothing comes after ' + (before && before.t === 'word' ? before.u + ' ' : '') + 'BY. Write the column to sort by, for example ORDER BY ten ASC;';
    if (!isValueEnd(prev) || !isValueStart(tok)) return null;
    var depth = 0, clause = null, k;
    for (k = 0; k < i; k++) {
      var t = toks[k];
      if (t.t === 'op' && t.v === '(') depth++;
      else if (t.t === 'op' && t.v === ')') depth = Math.max(0, depth - 1);
      else if (t.t === 'word' && /^(SELECT|WHERE|ON|AND|OR|HAVING|SET|VALUES|BY)$/.test(t.u)) clause = t.u;
    }
    if (prev.t === 'word' && tok.t === 'word' && before && before.t === 'op' && /^[(,=]$/.test(before.v) && (clause === 'VALUES' || before.v === '=')) {
      var words = [prev.v], k2 = i;
      while (k2 < toks.length && toks[k2].t === 'word' && !RESERVED[toks[k2].u]) words.push(toks[k2++].v);
      return 'Text values need quotes. If ' + words.join(' ') + ' is text, write it as \'' + words.join(' ') + '\'.';
    }
    var shownPrev = prev.t === 'str' ? "'" + prev.v + "'" : (prev.v === ')' ? ')' : prev.v);
    var shownTok = tok.t === 'str' ? "'" + tok.v + "'" : tok.v;
    if (depth === 0 && /^(WHERE|ON|AND|OR|HAVING)$/.test(clause)) return 'Something is missing between ' + shownPrev + ' and ' + shownTok + '. Join two conditions with AND or OR.';
    return 'Something is missing between ' + shownPrev + ' and ' + shownTok + '. Put a comma between items in a list.';
  };
  P.expectWord = function (u, hint) { if (!this.acceptWord(u)) this.fail(null, hint); };
  P.expectOp = function (v, hint) { if (!this.acceptOp(v)) this.fail(null, hint); };
  P.expectEnd = function () { if (this.peek().t !== 'eof') this.checkUnsupportedTail(), this.fail(); };

  /* Identifier: unquoted non-reserved word or `quoted`. */
  P.isIdent = function (k) {
    var t = this.peek(k);
    return t.t === 'qid' || (t.t === 'word' && !RESERVED[t.u]);
  };
  P.ident = function (hint) {
    var t = this.peek();
    if (t.t === 'qid' || (t.t === 'word' && !RESERVED[t.u])) { this.next(); return t.v; }
    this.fail(t, hint);
  };
  /* Name that may be qualified: db.table */
  P.tableName = function () {
    var a = this.ident();
    if (this.isOp('.')) { this.next(); var b = this.ident(); return { db: a, table: b }; }
    return { db: null, table: a };
  };

  P.checkUnsupportedTail = function () {
    var t = this.peek();
    if (t.t !== 'word') return;
    var map = {
      GROUP: 'GROUP BY', HAVING: 'HAVING', UNION: 'UNION', INTERSECT: 'INTERSECT', EXCEPT: 'EXCEPT', WINDOW: 'WINDOW',
      LEFT: 'LEFT JOIN', RIGHT: 'RIGHT JOIN', CROSS: 'CROSS JOIN', NATURAL: 'NATURAL JOIN', FULL: 'FULL OUTER JOIN', STRAIGHT_JOIN: 'STRAIGHT_JOIN',
      OUTER: 'OUTER JOIN', FOR: 'FOR UPDATE', INTO: 'SELECT ... INTO'
    };
    if (map[t.u]) {
      var why = {
        'GROUP BY': 'GROUP BY is not part of the grade 11 course, so My SOL leaves it out. AVG, COUNT, SUM, MIN and MAX still work on the whole table.',
        'LEFT JOIN': 'The course only uses INNER JOIN, so My SOL supports INNER JOIN only.',
        'RIGHT JOIN': 'The course only uses INNER JOIN, so My SOL supports INNER JOIN only.',
        'CROSS JOIN': 'The course only uses INNER JOIN ... ON ..., so My SOL supports INNER JOIN only.'
      }[map[t.u]];
      throw E.notSupported(map[t.u], why);
    }
  };

  /* ---------------- statements ---------------- */
  P.statement = function () {
    var t = this.peek();
    if (t.t === 'bad') this.fail(t);
    if (t.t === 'op' && t.v === '(') {
      if (this.isWord('SELECT', 1)) throw E.notSupported('subqueries', 'Queries inside brackets (subqueries) are not part of the grade 11 course.');
      this.fail(t);
    }
    if (t.t !== 'word') this.fail(t);
    switch (t.u) {
      case 'SELECT': return this.select();
      case 'INSERT': return this.insert();
      case 'UPDATE': return this.update();
      case 'DELETE': return this.del();
      case 'CREATE': return this.create();
      case 'DROP': return this.drop();
      case 'ALTER': return this.alter();
      case 'USE': this.next(); var db = this.ident(); this.expectEnd(); return { type: 'use', name: db };
      case 'SHOW': return this.show();
      case 'DESCRIBE': case 'DESC': case 'EXPLAIN':
        this.next();
        if (this.isWord('SELECT')) throw E.notSupported('EXPLAIN SELECT', 'Query plans are not part of the grade 11 course.');
        var tn = this.tableName(); this.expectEnd();
        return { type: 'describe', db: tn.db, table: tn.table };
      case 'SET': return this.set();
      case 'GRANT': case 'REVOKE': return this.grant(t.u);
      case 'TRUNCATE': this.next(); this.acceptWord('TABLE'); var tt = this.tableName(); this.expectEnd(); return { type: 'truncate', db: tt.db, table: tt.table };
      case 'RENAME': return this.rename();
      case 'LOCK': case 'UNLOCK': return { type: 'noop', text: t.u + ' TABLES' };
      case 'REPLACE': throw E.notSupported('REPLACE', 'Use INSERT INTO, or UPDATE to change a row that already exists.');
      case 'BEGIN': case 'START': case 'COMMIT':
        /* Dumps from phpMyAdmin and mysqldump wrap their data in START TRANSACTION ... COMMIT.
           My SOL saves each statement as it runs, so these have nothing to do. */
        this.next();
        if (t.u === 'START') this.expectWord('TRANSACTION');
        else this.acceptWord('WORK');
        this.restText();
        return { type: 'noop', text: t.u === 'START' ? 'START TRANSACTION' : t.u, note: 'My SOL saves every statement as soon as it runs, so ' + (t.u === 'START' ? 'START TRANSACTION' : t.u) + ' had nothing to do.' };
      case 'ROLLBACK': case 'SAVEPOINT': case 'XA':
        throw E.notSupported('transactions', 'Transactions (ROLLBACK, SAVEPOINT) are not part of the grade 11 course. Every statement in My SOL is saved as soon as it runs, so there is nothing to roll back.');
      case 'WITH': throw E.notSupported('WITH (common table expressions)');
      case 'CALL': throw E.notSupported('stored procedures');
      case 'DELIMITER': throw E.notSupported('DELIMITER', 'DELIMITER is only needed for stored procedures and triggers, which are not part of the course.');
      case 'FLUSH': case 'OPTIMIZE': case 'ANALYZE': case 'REPAIR': case 'CHECK': case 'KILL':
        return { type: 'noop', text: t.u };
    }
    this.fail(t);
  };

  P.select = function () {
    this.expectWord('SELECT');
    if (this.isWord('DISTINCT') || this.isWord('DISTINCTROW')) throw E.notSupported('DISTINCT', 'DISTINCT is not part of the grade 11 course.');
    this.acceptWord('ALL');
    var cols = [];
    do {
      var start = this.peek();
      if (this.isOp('*')) { this.next(); cols.push({ star: true, s: start.pos, e: start.end }); continue; }
      if (this.isIdent() && this.isOp('.', 1) && this.isOp('*', 2)) {
        var tbl = this.ident(); this.next(); this.next();
        cols.push({ star: true, table: tbl }); continue;
      }
      if (this.isIdent() && this.isOp('.', 1) && this.isIdent(2) && this.isOp('.', 3) && this.isOp('*', 4)) {
        var d = this.ident(); this.next(); var tb = this.ident(); this.next(); this.next();
        cols.push({ star: true, db: d, table: tb }); continue;
      }
      var ex = this.expr();
      var item = { expr: ex, src: this.src.slice(ex.ps, ex.pe) };
      if (this.acceptWord('AS')) item.alias = this.aliasName();
      else if (this.isIdent() || this.peek().t === 'str') item.alias = this.aliasName();
      cols.push(item);
    } while (this.acceptOp(','));
    var node = { type: 'select', columns: cols, from: null, where: null, orderBy: [], limit: null };
    if (this.acceptWord('FROM')) node.from = this.fromClause();
    this.checkUnsupportedTail();
    if (this.acceptWord('WHERE')) node.where = this.expr();
    this.checkUnsupportedTail();
    if (this.isWord('ORDER')) node.orderBy = this.orderBy();
    this.checkUnsupportedTail();
    if (this.isWord('LIMIT')) node.limit = this.limit();
    this.checkUnsupportedTail();
    this.expectEnd();
    return node;
  };
  P.aliasName = function () {
    var t = this.peek();
    if (t.t === 'str') { this.next(); return t.v; }
    return this.ident();
  };
  P.tableRef = function () {
    if (this.isOp('(')) throw E.notSupported('subqueries', 'Queries inside brackets (subqueries) are not part of the grade 11 course.');
    var tn = this.tableName();
    var ref = { db: tn.db, table: tn.table, alias: null };
    if (this.acceptWord('AS')) ref.alias = this.ident();
    else if (this.isIdent()) ref.alias = this.ident();
    return ref;
  };
  P.fromClause = function () {
    var from = { base: this.tableRef(), joins: [] };
    for (;;) {
      if (this.isOp(',')) throw E.notSupported('comma joins (FROM a, b)', 'Join tables with INNER JOIN ... ON ..., the way the course does.');
      this.checkUnsupportedTail();
      if (this.isWord('INNER') || this.isWord('JOIN')) {
        this.acceptWord('INNER');
        this.expectWord('JOIN');
        var ref = this.tableRef();
        if (this.isWord('USING')) throw E.notSupported('JOIN ... USING', 'Write the join condition with ON, for example ON bannhac.idNhacsi = nhacsi.idNhacsi.');
        this.expectWord('ON', 'INNER JOIN needs ON and a condition, for example INNER JOIN nhacsi ON bannhac.idNhacsi = nhacsi.idNhacsi');
        from.joins.push({ table: ref, on: this.expr() });
        continue;
      }
      break;
    }
    return from;
  };
  P.orderBy = function () {
    this.expectWord('ORDER'); this.expectWord('BY');
    var items = [];
    do {
      var e = this.expr(), desc = false;
      if (this.acceptWord('DESC')) desc = true; else this.acceptWord('ASC');
      items.push({ expr: e, desc: desc, src: this.src.slice(e.ps, e.pe) });
    } while (this.acceptOp(','));
    return items;
  };
  P.limit = function () {
    this.expectWord('LIMIT');
    var a = this.intLit(), b = null;
    if (this.acceptOp(',')) { b = this.intLit(); return { offset: a, count: b }; }
    if (this.acceptWord('OFFSET')) { b = this.intLit(); return { offset: b, count: a }; }
    return { offset: 0, count: a };
  };
  P.intLit = function () {
    var t = this.peek();
    if (t.t === 'num' && Number.isInteger(t.v) && t.v >= 0) { this.next(); return t.v; }
    this.fail(t, 'LIMIT needs a whole number, for example LIMIT 10.');
  };

  P.insert = function () {
    this.expectWord('INSERT');
    var ignore = this.acceptWord('IGNORE');
    this.acceptWord('INTO');
    var tn = this.tableName();
    var node = { type: 'insert', db: tn.db, table: tn.table, columns: null, rows: [], ignore: ignore };
    if (this.isOp('(') && !this.isWord('SELECT', 1)) {
      this.next();
      node.columns = [];
      if (!this.isOp(')')) { do { node.columns.push(this.ident()); } while (this.acceptOp(',')); }
      this.expectOp(')');
    }
    if (this.isWord('SELECT') || (this.isOp('(') && this.isWord('SELECT', 1))) throw E.notSupported('INSERT ... SELECT', 'Write the values out with INSERT INTO ... VALUES (...).');
    if (this.acceptWord('SET')) {
      if (node.columns) this.fail();
      node.columns = []; var row = [];
      do { node.columns.push(this.ident()); this.expectOp('='); row.push(this.valueOrDefault()); } while (this.acceptOp(','));
      node.rows.push(row);
    } else {
      if (!this.acceptWord('VALUES') && !this.acceptWord('VALUE')) this.fail(null, 'INSERT INTO needs VALUES, for example INSERT INTO nhacsi (tenNhacsi) VALUES (\'Trịnh Công Sơn\');');
      do {
        this.expectOp('(');
        var r = [];
        if (!this.isOp(')')) { do { r.push(this.valueOrDefault()); } while (this.acceptOp(',')); }
        this.expectOp(')');
        node.rows.push(r);
      } while (this.acceptOp(','));
    }
    if (this.isWord('ON')) throw E.notSupported('ON DUPLICATE KEY UPDATE');
    this.expectEnd();
    return node;
  };
  P.valueOrDefault = function () {
    if (this.isWord('DEFAULT') && !this.isOp('(', 1)) { this.next(); return { k: 'default' }; }
    return this.expr();
  };

  P.update = function () {
    this.expectWord('UPDATE');
    this.acceptWord('IGNORE');
    var ref = this.tableRef();
    if (this.isOp(',') || this.isWord('INNER') || this.isWord('JOIN')) throw E.notSupported('multi-table UPDATE', 'Update one table at a time.');
    this.expectWord('SET');
    var sets = [];
    do {
      var c = this.colRef();
      this.expectOp('=');
      sets.push({ col: c, expr: this.valueOrDefault() });
    } while (this.acceptOp(','));
    var node = { type: 'update', db: ref.db, table: ref.table, alias: ref.alias, sets: sets, where: null, orderBy: [], limit: null };
    if (this.acceptWord('WHERE')) node.where = this.expr();
    if (this.isWord('ORDER')) node.orderBy = this.orderBy();
    if (this.isWord('LIMIT')) node.limit = this.limit();
    this.expectEnd();
    return node;
  };
  P.colRef = function () {
    var a = this.ident();
    if (this.acceptOp('.')) {
      var b = this.ident();
      if (this.acceptOp('.')) { var c = this.ident(); return { k: 'col', db: a, table: b, name: c }; }
      return { k: 'col', table: a, name: b };
    }
    return { k: 'col', name: a };
  };

  P.del = function () {
    this.expectWord('DELETE');
    this.acceptWord('IGNORE');
    this.expectWord('FROM', 'DELETE needs FROM, for example DELETE FROM nhacsi WHERE idNhacsi = 8;');
    var ref = this.tableRef();
    if (this.isOp(',') || this.isWord('USING') || this.isWord('INNER') || this.isWord('JOIN')) throw E.notSupported('multi-table DELETE', 'Delete from one table at a time.');
    var node = { type: 'delete', db: ref.db, table: ref.table, alias: ref.alias, where: null, orderBy: [], limit: null };
    if (this.acceptWord('WHERE')) node.where = this.expr();
    if (this.isWord('ORDER')) node.orderBy = this.orderBy();
    if (this.isWord('LIMIT')) node.limit = this.limit();
    this.expectEnd();
    return node;
  };

  /* ---------------- DDL ---------------- */
  P.ifNotExists = function () {
    if (this.isWord('IF')) { this.next(); this.expectWord('NOT'); this.expectWord('EXISTS'); return true; }
    return false;
  };
  P.ifExists = function () {
    if (this.isWord('IF')) { this.next(); this.expectWord('EXISTS'); return true; }
    return false;
  };
  P.create = function () {
    this.expectWord('CREATE');
    if (this.acceptWord('DATABASE') || this.acceptWord('SCHEMA')) {
      var ine = this.ifNotExists(), name = this.ident(), opts = this.dbOptions();
      this.expectEnd();
      return { type: 'createDatabase', name: name, ifNotExists: ine, charset: opts.charset, collation: opts.collation };
    }
    this.acceptWord('TEMPORARY');
    if (this.acceptWord('TABLE')) return this.createTable();
    if (this.isWord('UNIQUE') || this.isWord('INDEX') || this.isWord('FULLTEXT') || this.isWord('SPATIAL')) {
      var unique = this.acceptWord('UNIQUE');
      if (this.acceptWord('FULLTEXT') || this.acceptWord('SPATIAL')) throw E.notSupported('FULLTEXT/SPATIAL indexes');
      this.expectWord('INDEX');
      var iname = this.ident();
      this.expectWord('ON');
      var tn = this.tableName();
      var cols = this.indexColumns();
      this.expectEnd();
      return { type: 'alterTable', db: tn.db, table: tn.table, actions: [{ op: 'addConstraint', constraint: { kind: unique ? 'unique' : 'index', name: iname, columns: cols } }], fromCreateIndex: true };
    }
    if (this.acceptWord('USER') || this.isWord('ROLE')) {
      return { type: 'simulated', what: 'CREATE USER', text: this.restText() };
    }
    var w = this.peek();
    if (w.t === 'word' && /^(VIEW|TRIGGER|PROCEDURE|FUNCTION|EVENT|OR|DEFINER|ALGORITHM|SQL)$/.test(w.u)) {
      throw E.notSupported(w.u === 'OR' || w.u === 'DEFINER' || w.u === 'ALGORITHM' || w.u === 'SQL' ? 'views' : w.u.toLowerCase() + 's',
        'Views, triggers, stored procedures and functions are not part of the grade 11 course.');
    }
    this.fail();
  };
  P.restText = function () {
    var t = this.peek();
    var text = t.t === 'eof' ? '' : this.src.slice(t.pos, this.endPos);
    while (this.peek().t !== 'eof') this.next();
    return text;
  };
  P.dbOptions = function () {
    var o = { charset: null, collation: null };
    for (;;) {
      this.acceptWord('DEFAULT');
      if (this.isWord('CHARACTER') || this.isWord('CHARSET')) {
        if (this.acceptWord('CHARACTER')) this.expectWord('SET'); else this.next();
        this.acceptOp('='); o.charset = this.optValue(); continue;
      }
      if (this.acceptWord('COLLATE')) { this.acceptOp('='); o.collation = this.optValue(); continue; }
      if (this.acceptWord('ENCRYPTION')) { this.acceptOp('='); this.optValue(); continue; }
      break;
    }
    return o;
  };
  P.optValue = function () {
    var t = this.peek();
    if (t.t === 'str' || t.t === 'qid' || t.t === 'word' || t.t === 'num') { this.next(); return String(t.v); }
    this.fail(t);
  };

  P.createTable = function () {
    var ine = this.ifNotExists();
    var tn = this.tableName();
    if (this.isWord('LIKE') || this.isWord('AS') || this.isWord('SELECT')) throw E.notSupported('CREATE TABLE ... ' + this.peek().u, 'Create the table by listing its columns.');
    this.expectOp('(', 'CREATE TABLE needs the list of columns in brackets, for example CREATE TABLE casi (idCasi INT NOT NULL AUTO_INCREMENT, tenCasi VARCHAR(255), PRIMARY KEY (idCasi));');
    var columns = [], constraints = [];
    do {
      if (this.isConstraintStart()) constraints.push(this.constraintDef());
      else columns.push(this.columnDef());
    } while (this.acceptOp(','));
    this.expectOp(')');
    var options = this.tableOptions();
    this.expectEnd();
    return { type: 'createTable', db: tn.db, table: tn.table, ifNotExists: ine, columns: columns, constraints: constraints, options: options };
  };
  P.isConstraintStart = function () {
    var t = this.peek();
    if (t.t !== 'word') return false;
    return ['PRIMARY', 'UNIQUE', 'KEY', 'INDEX', 'CONSTRAINT', 'FOREIGN', 'CHECK', 'FULLTEXT', 'SPATIAL'].indexOf(t.u) >= 0;
  };
  P.indexColumns = function () {
    this.expectOp('(');
    var cols = [];
    do {
      cols.push(this.ident());
      if (this.acceptOp('(')) { this.intLit(); this.expectOp(')'); }
      if (!this.acceptWord('ASC')) this.acceptWord('DESC');
    } while (this.acceptOp(','));
    this.expectOp(')');
    return cols;
  };
  P.indexOptions = function () {
    for (;;) {
      if (this.acceptWord('USING')) { this.next(); continue; }
      if (this.acceptWord('COMMENT')) { this.next(); continue; }
      if (this.isWord('KEY_BLOCK_SIZE')) { this.next(); this.acceptOp('='); this.next(); continue; }
      if (this.acceptWord('VISIBLE') || this.acceptWord('INVISIBLE')) continue;
      break;
    }
  };
  P.constraintDef = function () {
    var symbol = null;
    if (this.acceptWord('CONSTRAINT')) {
      if (this.isIdent()) symbol = this.ident();
    }
    if (this.acceptWord('PRIMARY')) {
      this.expectWord('KEY');
      if (this.acceptWord('USING')) this.next();
      var c = this.indexColumns(); this.indexOptions();
      return { kind: 'primary', columns: c };
    }
    if (this.acceptWord('UNIQUE')) {
      if (!this.acceptWord('INDEX')) this.acceptWord('KEY');
      var un = this.isIdent() ? this.ident() : null;
      var uc = this.indexColumns(); this.indexOptions();
      return { kind: 'unique', name: un || symbol, columns: uc };
    }
    if (this.acceptWord('FOREIGN')) {
      this.expectWord('KEY');
      var iname = this.isIdent() ? this.ident() : null;
      var fc = this.indexColumns();
      this.expectWord('REFERENCES', 'A FOREIGN KEY needs REFERENCES parent_table(column), for example FOREIGN KEY (idNhacsi) REFERENCES nhacsi(idNhacsi)');
      var rt = this.tableName();
      var rc = this.indexColumns();
      var fk = { kind: 'foreign', name: symbol, indexName: iname, columns: fc, refDb: rt.db, refTable: rt.table, refColumns: rc, onDelete: 'NO ACTION', onUpdate: 'NO ACTION', explicitActions: false };
      this.fkActions(fk);
      return fk;
    }
    if (this.acceptWord('KEY') || this.acceptWord('INDEX')) {
      var kn = this.isIdent() ? this.ident() : null;
      var kc = this.indexColumns(); this.indexOptions();
      return { kind: 'index', name: kn, columns: kc };
    }
    if (this.isWord('CHECK')) throw E.notSupported('CHECK constraints', 'CHECK constraints are not part of the grade 11 course.');
    if (this.isWord('FULLTEXT') || this.isWord('SPATIAL')) throw E.notSupported('FULLTEXT/SPATIAL indexes');
    this.fail();
  };
  P.fkActions = function (fk) {
    if (this.acceptWord('MATCH')) this.next();
    while (this.isWord('ON')) {
      this.next();
      var which = this.peek();
      if (!(this.acceptWord('DELETE') || this.acceptWord('UPDATE'))) this.fail();
      var action;
      if (this.acceptWord('RESTRICT')) action = 'RESTRICT';
      else if (this.acceptWord('CASCADE')) action = 'CASCADE';
      else if (this.acceptWord('SET')) { if (this.acceptWord('NULL')) action = 'SET NULL'; else { this.expectWord('DEFAULT'); action = 'SET DEFAULT'; } }
      else if (this.acceptWord('NO')) { this.expectWord('ACTION'); action = 'NO ACTION'; }
      else this.fail(null, 'After ON DELETE / ON UPDATE write one of: ' + FK_ACTIONS.join(', ') + '.');
      if (action === 'SET DEFAULT') throw E.notSupported('ON ' + which.u + ' SET DEFAULT', 'InnoDB (the MySQL storage engine) does not allow SET DEFAULT either. Use NO ACTION, CASCADE or SET NULL.');
      if (which.u === 'DELETE') fk.onDelete = action; else fk.onUpdate = action;
      fk.explicitActions = true;
    }
  };
  P.dataType = function () {
    var t = this.peek();
    if (t.t !== 'word') this.fail(t, 'Each column needs a data type after its name, for example tenCasi VARCHAR(255).');
    var name = t.u;
    this.next();
    if (name === 'DOUBLE' && this.acceptWord('PRECISION')) name = 'DOUBLE';
    if (name === 'CHARACTER' && this.acceptWord('VARYING')) name = 'VARCHAR';
    if (name === 'NATIONAL') { var nt = this.next(); name = nt.u === 'VARCHAR' ? 'VARCHAR' : 'CHAR'; }
    if (V.UNSUPPORTED_TYPES.indexOf(name) >= 0) throw E.notSupported('the ' + name + ' data type', 'Use one of the types from the course: INT, VARCHAR, CHAR, BOOLEAN, REAL, DATE, TIME (or DECIMAL, FLOAT, DOUBLE, TEXT, DATETIME).');
    var len = null, scale = null;
    if (this.acceptOp('(')) {
      len = this.intLit();
      if (this.acceptOp(',')) scale = this.intLit();
      this.expectOp(')');
    }
    var unsigned = false, zerofill = false;
    for (;;) {
      if (this.acceptWord('UNSIGNED')) { unsigned = true; continue; }
      if (this.acceptWord('SIGNED')) continue;
      if (this.acceptWord('ZEROFILL')) { zerofill = true; unsigned = true; continue; }
      break;
    }
    var type = V.makeType(name, len, scale, unsigned, zerofill);
    if (!type) this.fail(t, '"' + t.v + '" is not a data type My SOL knows. Use INT, VARCHAR(255), CHAR(10), BOOLEAN, REAL, DATE or TIME.');
    if (type.base === 'VARCHAR' && len == null) this.fail(this.peek(), 'VARCHAR needs a length in brackets, for example VARCHAR(255).');
    if (type.base === 'DECIMAL' && type.scale > type.len) throw new SOL.SqlError(1427, 'For float(M,D), double(M,D) or decimal(M,D), M must be >= D', 'In DECIMAL(M,D) the total number of digits M must be at least the number of decimals D.');
    return type;
  };
  P.columnDef = function () {
    var name = this.ident('Each item in CREATE TABLE should be a column (name and type) or a key such as PRIMARY KEY (...).');
    var col = { name: name, type: this.dataType(), notNull: null, def: undefined, autoIncrement: false, primaryKey: false, unique: false, comment: '' };
    for (;;) {
      if (this.isWord('NOT') && this.isWord('NULL', 1)) { this.next(); this.next(); col.notNull = true; continue; }
      if (this.acceptWord('NULL')) { col.notNull = false; continue; }
      if (this.acceptWord('DEFAULT')) { col.def = this.defaultValue(); continue; }
      if (this.acceptWord('AUTO_INCREMENT')) { col.autoIncrement = true; continue; }
      if (this.isWord('PRIMARY')) { this.next(); this.expectWord('KEY'); col.primaryKey = true; continue; }
      if (this.isWord('KEY')) { this.next(); col.primaryKey = true; continue; }
      if (this.acceptWord('UNIQUE')) { this.acceptWord('KEY'); col.unique = true; continue; }
      if (this.acceptWord('COMMENT')) { var ct = this.next(); if (ct.t !== 'str') this.fail(ct); col.comment = ct.v; continue; }
      if (this.isWord('CHARACTER') || this.isWord('CHARSET')) { if (this.acceptWord('CHARACTER')) this.expectWord('SET'); else this.next(); this.optValue(); continue; }
      if (this.acceptWord('COLLATE')) { this.optValue(); continue; }
      if (this.isWord('ON') && this.isWord('UPDATE', 1)) { this.next(); this.next(); this.next(); if (this.acceptOp('(')) this.expectOp(')'); continue; }
      if (this.isWord('REFERENCES')) throw E.notSupported('inline REFERENCES', 'Declare the foreign key on its own line: FOREIGN KEY (col) REFERENCES parent(col).');
      if (this.isWord('CHECK')) throw E.notSupported('CHECK constraints', 'CHECK constraints are not part of the grade 11 course.');
      if (this.isWord('GENERATED') || this.isWord('AS')) throw E.notSupported('generated columns');
      if (this.acceptWord('VISIBLE') || this.acceptWord('INVISIBLE')) continue;
      break;
    }
    return col;
  };
  /* DEFAULT value: literal, NULL, signed number, CURRENT_TIMESTAMP, or (expr) */
  P.defaultValue = function () {
    var t = this.peek();
    if (this.acceptWord('NULL')) return { kind: 'null' };
    if (t.t === 'word' && (t.u === 'CURRENT_TIMESTAMP' || t.u === 'NOW' || t.u === 'LOCALTIMESTAMP')) {
      this.next(); if (this.acceptOp('(')) { if (this.peek().t === 'num') this.next(); this.expectOp(')'); }
      return { kind: 'now' };
    }
    if (this.acceptWord('TRUE')) return { kind: 'value', v: 1 };
    if (this.acceptWord('FALSE')) return { kind: 'value', v: 0 };
    var sign = 1;
    if (this.acceptOp('-')) sign = -1; else this.acceptOp('+');
    t = this.peek();
    if (t.t === 'num') { this.next(); return { kind: 'value', v: sign * t.v }; }
    if (t.t === 'str' && sign === 1) { this.next(); return { kind: 'value', v: t.v }; }
    if (this.isOp('(')) { this.next(); var e = this.expr(); this.expectOp(')'); if (e.k === 'lit') return { kind: 'value', v: e.v }; throw E.notSupported('DEFAULT expressions', 'Use a plain value as the default, for example DEFAULT 0 or DEFAULT \'\'.'); }
    this.fail(t, 'After DEFAULT write a value, for example DEFAULT 0, DEFAULT \'\' or DEFAULT NULL.');
  };
  P.tableOptions = function () {
    var o = {};
    for (;;) {
      this.acceptOp(',');
      if (this.acceptWord('ENGINE') || this.acceptWord('TYPE')) { this.acceptOp('='); o.engine = this.optValue(); continue; }
      if (this.acceptWord('AUTO_INCREMENT')) { this.acceptOp('='); o.autoIncrement = this.intLit(); continue; }
      if (this.acceptWord('COMMENT')) { this.acceptOp('='); var c = this.next(); if (c.t !== 'str') this.fail(c); o.comment = c.v; continue; }
      if (this.isWord('DEFAULT') || this.isWord('CHARACTER') || this.isWord('CHARSET') || this.isWord('COLLATE')) {
        var d = this.dbOptions(); if (d.charset) o.charset = d.charset; if (d.collation) o.collation = d.collation; continue;
      }
      if (this.isWord('ROW_FORMAT') || this.isWord('AVG_ROW_LENGTH') || this.isWord('CHECKSUM') || this.isWord('MAX_ROWS') || this.isWord('MIN_ROWS') || this.isWord('PACK_KEYS') || this.isWord('STATS_PERSISTENT') || this.isWord('DELAY_KEY_WRITE') || this.isWord('KEY_BLOCK_SIZE')) {
        this.next(); this.acceptOp('='); this.next(); continue;
      }
      if (this.isWord('PARTITION')) throw E.notSupported('partitions');
      break;
    }
    return o;
  };

  P.drop = function () {
    this.expectWord('DROP');
    if (this.acceptWord('DATABASE') || this.acceptWord('SCHEMA')) {
      var ie = this.ifExists(), name = this.ident();
      this.expectEnd();
      return { type: 'dropDatabase', name: name, ifExists: ie };
    }
    this.acceptWord('TEMPORARY');
    if (this.acceptWord('TABLE') || this.acceptWord('TABLES')) {
      var ie2 = this.ifExists(), tables = [];
      do { tables.push(this.tableName()); } while (this.acceptOp(','));
      if (!this.acceptWord('RESTRICT')) this.acceptWord('CASCADE');
      this.expectEnd();
      return { type: 'dropTable', tables: tables, ifExists: ie2 };
    }
    if (this.acceptWord('INDEX')) {
      var iname = this.ident(); this.expectWord('ON'); var tn = this.tableName(); this.expectEnd();
      return { type: 'alterTable', db: tn.db, table: tn.table, actions: [iname.toUpperCase() === 'PRIMARY' ? { op: 'dropPrimary' } : { op: 'dropIndex', name: iname }] };
    }
    if (this.acceptWord('USER') || this.isWord('ROLE')) return { type: 'simulated', what: 'DROP USER', text: this.restText() };
    var w = this.peek();
    if (w.t === 'word' && /^(VIEW|TRIGGER|PROCEDURE|FUNCTION|EVENT)$/.test(w.u)) throw E.notSupported(w.u.toLowerCase() + 's', 'Views, triggers, stored procedures and functions are not part of the grade 11 course.');
    this.fail();
  };

  P.alter = function () {
    this.expectWord('ALTER');
    if (this.acceptWord('DATABASE') || this.acceptWord('SCHEMA')) {
      var name = this.isIdent() ? this.ident() : null;
      var o = this.dbOptions(); this.expectEnd();
      return { type: 'alterDatabase', name: name, charset: o.charset, collation: o.collation };
    }
    if (this.acceptWord('USER')) return { type: 'simulated', what: 'ALTER USER', text: this.restText() };
    this.acceptWord('IGNORE');
    this.expectWord('TABLE');
    var tn = this.tableName();
    var actions = [];
    do { actions.push(this.alterAction()); } while (this.acceptOp(','));
    this.expectEnd();
    return { type: 'alterTable', db: tn.db, table: tn.table, actions: actions };
  };
  P.position = function () {
    if (this.acceptWord('FIRST')) return { first: true };
    if (this.acceptWord('AFTER')) return { after: this.ident() };
    return null;
  };
  P.alterAction = function () {
    if (this.isWord('DISABLE') || this.isWord('ENABLE')) { var dk = this.next().u; this.expectWord('KEYS'); return { op: 'noop', text: dk + ' KEYS' }; }
    if (this.acceptWord('ADD')) {
      if (this.isConstraintStart()) return { op: 'addConstraint', constraint: this.constraintDef() };
      this.acceptWord('COLUMN');
      if (this.isOp('(')) {
        this.next(); var cols = [];
        do { cols.push(this.columnDef()); } while (this.acceptOp(','));
        this.expectOp(')');
        return { op: 'addColumns', cols: cols };
      }
      var col = this.columnDef();
      return { op: 'addColumn', col: col, position: this.position() };
    }
    if (this.acceptWord('DROP')) {
      if (this.acceptWord('PRIMARY')) { this.expectWord('KEY'); return { op: 'dropPrimary' }; }
      if (this.acceptWord('FOREIGN')) { this.expectWord('KEY'); return { op: 'dropForeign', name: this.ident() }; }
      if (this.acceptWord('INDEX') || this.acceptWord('KEY')) return { op: 'dropIndex', name: this.ident() };
      if (this.acceptWord('CONSTRAINT')) return { op: 'dropConstraint', name: this.ident() };
      if (this.isWord('CHECK')) throw E.notSupported('CHECK constraints');
      this.acceptWord('COLUMN');
      return { op: 'dropColumn', name: this.ident() };
    }
    if (this.acceptWord('MODIFY')) {
      this.acceptWord('COLUMN');
      var mc = this.columnDef();
      return { op: 'changeColumn', oldName: mc.name, col: mc, position: this.position() };
    }
    if (this.acceptWord('CHANGE')) {
      this.acceptWord('COLUMN');
      var old = this.ident();
      var cc = this.columnDef();
      return { op: 'changeColumn', oldName: old, col: cc, position: this.position() };
    }
    if (this.acceptWord('RENAME')) {
      if (this.acceptWord('COLUMN')) { var from = this.ident(); this.expectWord('TO'); var to = this.ident(); return { op: 'renameColumn', from: from, to: to }; }
      if (this.acceptWord('INDEX') || this.acceptWord('KEY')) { var fi = this.ident(); this.expectWord('TO'); return { op: 'renameIndex', from: fi, to: this.ident() }; }
      if (!this.acceptWord('TO')) this.acceptWord('AS');
      return { op: 'rename', to: this.tableName() };
    }
    if (this.acceptWord('ALTER')) {
      this.acceptWord('COLUMN');
      var an = this.ident();
      if (this.acceptWord('SET')) { this.expectWord('DEFAULT'); return { op: 'setDefault', name: an, def: this.defaultValue() }; }
      if (this.acceptWord('DROP')) { this.expectWord('DEFAULT'); return { op: 'setDefault', name: an, def: undefined }; }
      this.fail();
    }
    if (this.isWord('ENGINE') || this.isWord('AUTO_INCREMENT') || this.isWord('COMMENT') || this.isWord('DEFAULT') || this.isWord('CHARACTER') || this.isWord('COLLATE') || this.isWord('ROW_FORMAT') || this.isWord('CHARSET')) {
      return { op: 'options', options: this.tableOptions() };
    }
    if (this.isWord('CONVERT')) { this.next(); this.expectWord('TO'); this.dbOptions(); return { op: 'options', options: {} }; }
    this.fail();
  };

  P.rename = function () {
    this.expectWord('RENAME');
    this.expectWord('TABLE');
    var pairs = [];
    do { var a = this.tableName(); this.expectWord('TO'); var b = this.tableName(); pairs.push({ from: a, to: b }); } while (this.acceptOp(','));
    this.expectEnd();
    return { type: 'renameTable', pairs: pairs };
  };

  P.show = function () {
    this.expectWord('SHOW');
    this.acceptWord('FULL');
    if (this.acceptWord('DATABASES') || this.acceptWord('SCHEMAS')) { var l = this.showLike(); this.expectEnd(); return { type: 'show', what: 'databases', like: l }; }
    if (this.acceptWord('TABLES')) {
      var db = null;
      if (this.acceptWord('FROM') || this.acceptWord('IN')) db = this.ident();
      var lk = this.showLike(); this.expectEnd();
      return { type: 'show', what: 'tables', db: db, like: lk };
    }
    if (this.acceptWord('COLUMNS') || this.acceptWord('FIELDS')) {
      if (!this.acceptWord('FROM')) this.expectWord('IN');
      var tn = this.tableName();
      if (this.acceptWord('FROM') || this.acceptWord('IN')) tn.db = this.ident();
      this.expectEnd();
      return { type: 'describe', db: tn.db, table: tn.table };
    }
    if (this.acceptWord('CREATE')) {
      if (this.acceptWord('TABLE')) { var t = this.tableName(); this.expectEnd(); return { type: 'show', what: 'createTable', db: t.db, table: t.table }; }
      if (this.acceptWord('DATABASE') || this.acceptWord('SCHEMA')) { this.ifNotExists(); var d = this.ident(); this.expectEnd(); return { type: 'show', what: 'createDatabase', name: d }; }
      this.fail();
    }
    if (this.acceptWord('INDEX') || this.acceptWord('INDEXES') || this.acceptWord('KEYS')) {
      if (!this.acceptWord('FROM')) this.expectWord('IN');
      var it = this.tableName();
      if (this.acceptWord('FROM') || this.acceptWord('IN')) it.db = this.ident();
      this.expectEnd();
      return { type: 'show', what: 'index', db: it.db, table: it.table };
    }
    if (this.acceptWord('GRANTS')) { this.restText(); return { type: 'show', what: 'grants' }; }
    if (this.acceptWord('VARIABLES') || ((this.acceptWord('SESSION') || this.acceptWord('GLOBAL')) && this.acceptWord('VARIABLES'))) { var lv = this.showLike(); this.expectEnd(); return { type: 'show', what: 'variables', like: lv }; }
    var w = this.peek();
    throw E.notSupported('SHOW ' + (w.t === 'word' ? w.u : ''), 'My SOL supports SHOW DATABASES, SHOW TABLES, SHOW COLUMNS, SHOW CREATE TABLE, SHOW INDEX and SHOW VARIABLES.');
  };
  P.showLike = function () {
    if (this.acceptWord('LIKE')) { var t = this.next(); if (t.t !== 'str') this.fail(t); return t.v; }
    if (this.isWord('WHERE')) throw E.notSupported('SHOW ... WHERE');
    return null;
  };

  P.set = function () {
    this.expectWord('SET');
    if (this.isWord('NAMES')) { this.next(); this.optValue(); if (this.acceptWord('COLLATE')) this.optValue(); this.expectEnd(); return { type: 'noop', text: 'SET NAMES' }; }
    if (this.isWord('CHARACTER') && this.isWord('SET', 1)) { this.next(); this.next(); this.optValue(); this.expectEnd(); return { type: 'noop', text: 'SET CHARACTER SET' }; }
    if (this.isWord('PASSWORD')) return { type: 'simulated', what: 'SET PASSWORD', text: this.restText() };
    if (this.isWord('TRANSACTION') || this.isWord('AUTOCOMMIT')) {
      if (this.isWord('AUTOCOMMIT')) { this.next(); this.acceptOp('='); this.next(); this.expectEnd(); return { type: 'noop', text: 'SET autocommit' }; }
      this.restText(); return { type: 'noop', text: 'SET TRANSACTION' };
    }
    var items = [];
    do {
      var t = this.peek(), item;
      if (t.t === 'var') { this.next(); item = { kind: 'user', name: t.v }; }
      else if (t.t === 'sysvar') { this.next(); item = { kind: 'sys', name: t.v.toLowerCase(), scope: t.scope }; }
      else {
        var scope = null;
        if (this.acceptWord('SESSION') || this.acceptWord('LOCAL')) scope = 'SESSION';
        else if (this.acceptWord('GLOBAL') || this.acceptWord('PERSIST')) scope = 'GLOBAL';
        var nt = this.next();
        if (nt.t !== 'word' && nt.t !== 'qid') this.fail(nt);
        item = { kind: 'sys', name: String(nt.v).toLowerCase(), scope: scope };
      }
      if (!this.acceptOp('=')) this.expectOp(':=');
      if (item.kind === 'sys' && (this.isWord('ON') || this.isWord('OFF')) ) { item.expr = { k: 'lit', v: this.next().u === 'ON' ? 1 : 0 }; }
      else if (item.kind === 'sys' && this.isWord('DEFAULT')) { this.next(); item.expr = { k: 'lit', v: null }; item.isDefault = true; }
      else if (item.kind === 'sys' && this.peek().t === 'word' && (this.peek(1).t === 'eof' || this.isOp(',', 1))) { item.expr = { k: 'lit', v: this.next().v }; }
      else item.expr = this.expr();
      items.push(item);
    } while (this.acceptOp(','));
    this.expectEnd();
    return { type: 'set', items: items };
  };

  P.grant = function (word) {
    var text = this.restText();
    if (!/\bON\b/i.test(text) || (word === 'GRANT' ? !/\bTO\b/i.test(text) : !/\bFROM\b/i.test(text))) {
      var hint = word === 'GRANT' ? 'GRANT needs ON and TO, for example GRANT SELECT ON mymusic.* TO \'hocsinh\'@\'localhost\';' : 'REVOKE needs ON and FROM, for example REVOKE SELECT ON mymusic.* FROM \'hocsinh\'@\'localhost\';';
      throw E.syntax(text.replace(/^\S+\s*/, ''), 1, hint);
    }
    return { type: 'simulated', what: word, text: text };
  };

  /* ---------------- expressions ----------------
   * Precedence (low -> high): OR/|| , XOR, AND/&&, NOT, comparison/IS/LIKE/IN/BETWEEN,
   * | , &, << >>, + -, * / DIV % MOD, ^, unary - + ~ !, primary. */
  P.mk = function (node, s, e) { node.ps = s; node.pe = e; return node; };
  P.expr = function () { return this.orExpr(); };
  P.orExpr = function () {
    var l = this.xorExpr();
    while (this.isWord('OR') || this.isOp('||')) { this.next(); var r = this.xorExpr(); l = this.mk({ k: 'bin', op: 'OR', l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.xorExpr = function () {
    var l = this.andExpr();
    while (this.isWord('XOR')) { this.next(); var r = this.andExpr(); l = this.mk({ k: 'bin', op: 'XOR', l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.andExpr = function () {
    var l = this.notExpr();
    while (this.isWord('AND') || this.isOp('&&')) { this.next(); var r = this.notExpr(); l = this.mk({ k: 'bin', op: 'AND', l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.notExpr = function () {
    if (this.isWord('NOT')) {
      var t = this.next();
      if (this.isWord('EXISTS')) throw E.notSupported('subqueries');
      var e = this.notExpr();
      return this.mk({ k: 'un', op: 'NOT', e: e }, t.pos, e.pe);
    }
    return this.predicate();
  };
  var CMP = { '=': 1, '<=>': 1, '!=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1 };
  P.predicate = function () {
    var l = this.bitOr();
    for (;;) {
      var t = this.peek();
      if (t.t === 'op' && CMP[t.v]) {
        this.next();
        if (this.isWord('ANY') || this.isWord('ALL') || this.isWord('SOME') || (this.isOp('(') && this.isWord('SELECT', 1))) throw E.notSupported('subqueries');
        var r = this.bitOr();
        l = this.mk({ k: 'bin', op: t.v === '<>' ? '!=' : t.v, l: l, r: r }, l.ps, r.pe);
        continue;
      }
      if (this.isWord('IS')) {
        this.next();
        var not = this.acceptWord('NOT'), what;
        if (this.acceptWord('NULL')) what = 'null';
        else if (this.acceptWord('TRUE')) what = 'true';
        else if (this.acceptWord('FALSE')) what = 'false';
        else if (this.acceptWord('UNKNOWN')) what = 'null';
        else this.fail(null, 'After IS write NULL or NOT NULL, for example WHERE tenCasi IS NULL.');
        l = this.mk({ k: 'is', e: l, what: what, not: not }, l.ps, this.toks[this.i - 1].end);
        continue;
      }
      var neg = false;
      if (this.isWord('NOT') && (this.isWord('LIKE', 1) || this.isWord('IN', 1) || this.isWord('BETWEEN', 1) || this.isWord('REGEXP', 1) || this.isWord('RLIKE', 1))) { this.next(); neg = true; }
      if (this.acceptWord('LIKE')) {
        var pat = this.bitOr(), esc = null;
        if (this.acceptWord('ESCAPE')) { var et = this.next(); if (et.t !== 'str') this.fail(et); esc = et.v; }
        l = this.mk({ k: 'like', e: l, pat: pat, not: neg, escape: esc }, l.ps, this.toks[this.i - 1].end);
        continue;
      }
      if (this.acceptWord('IN')) {
        this.expectOp('(', 'IN needs a list in brackets, for example IN (1, 2, 3).');
        if (this.isWord('SELECT')) throw E.notSupported('subqueries', 'IN (SELECT ...) is a subquery, which is not part of the grade 11 course. Write the values in the list instead.');
        var list = [];
        do { list.push(this.expr()); } while (this.acceptOp(','));
        var close = this.peek();
        this.expectOp(')');
        l = this.mk({ k: 'in', e: l, list: list, not: neg }, l.ps, close.end);
        continue;
      }
      if (this.acceptWord('BETWEEN')) {
        var lo = this.bitOr();
        this.expectWord('AND', 'BETWEEN needs AND, for example BETWEEN 1 AND 5.');
        var hi = this.bitOr();
        l = this.mk({ k: 'between', e: l, lo: lo, hi: hi, not: neg }, l.ps, hi.pe);
        continue;
      }
      if (this.isWord('REGEXP') || this.isWord('RLIKE') || this.isWord('SOUNDS')) throw E.notSupported(this.peek().u, 'Use LIKE with % and _ instead.');
      if (neg) this.fail();
      break;
    }
    return l;
  };
  P.bitOr = function () {
    var l = this.bitAnd();
    while (this.isOp('|')) { this.next(); var r = this.bitAnd(); l = this.mk({ k: 'bin', op: '|', l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.bitAnd = function () {
    var l = this.shift();
    while (this.isOp('&')) { this.next(); var r = this.shift(); l = this.mk({ k: 'bin', op: '&', l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.shift = function () {
    var l = this.additive();
    while (this.isOp('<<') || this.isOp('>>')) { var op = this.next().v; var r = this.additive(); l = this.mk({ k: 'bin', op: op, l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.additive = function () {
    var l = this.multiplicative();
    while (this.isOp('+') || this.isOp('-')) { var op = this.next().v; var r = this.multiplicative(); l = this.mk({ k: 'bin', op: op, l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.multiplicative = function () {
    var l = this.xorBits();
    for (;;) {
      var op = null;
      if (this.isOp('*') || this.isOp('/') || this.isOp('%')) op = this.next().v;
      else if (this.isWord('DIV') || this.isWord('MOD')) op = this.next().u;
      if (!op) break;
      if (op === 'MOD') op = '%';
      var r = this.xorBits();
      l = this.mk({ k: 'bin', op: op, l: l, r: r }, l.ps, r.pe);
    }
    return l;
  };
  P.xorBits = function () {
    var l = this.unary();
    while (this.isOp('^')) { this.next(); var r = this.unary(); l = this.mk({ k: 'bin', op: '^', l: l, r: r }, l.ps, r.pe); }
    return l;
  };
  P.unary = function () {
    var t = this.peek();
    if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '~' || t.v === '!')) {
      this.next();
      var e = this.unary();
      if (t.v === '-' && e.k === 'lit' && typeof e.v === 'number') return this.mk({ k: 'lit', v: -e.v, raw: '-' + e.raw }, t.pos, e.pe);
      if (t.v === '+') return this.mk(e, t.pos, e.pe);
      return this.mk({ k: 'un', op: t.v === '!' ? 'NOT' : t.v, e: e }, t.pos, e.pe);
    }
    return this.primary();
  };
  P.primary = function () {
    var t = this.peek();
    if (t.t === 'num') { this.next(); return this.mk({ k: 'lit', v: t.v, raw: t.raw }, t.pos, t.end); }
    if (t.t === 'str') {
      this.next();
      var v = t.v, end = t.end;
      while (this.peek().t === 'str') { var t2 = this.next(); v += t2.v; end = t2.end; } /* 'a' 'b' concatenation */
      return this.mk({ k: 'lit', v: v }, t.pos, end);
    }
    if (t.t === 'var') { this.next(); return this.mk({ k: 'var', name: t.v }, t.pos, t.end); }
    if (t.t === 'sysvar') { this.next(); return this.mk({ k: 'sysvar', name: t.v.toLowerCase() }, t.pos, t.end); }
    if (t.t === 'op' && t.v === '(') {
      this.next();
      if (this.isWord('SELECT')) throw E.notSupported('subqueries', 'Queries inside brackets (subqueries) are not part of the grade 11 course.');
      var e = this.expr();
      if (this.isOp(',')) throw E.notSupported('row constructors');
      var c = this.peek();
      this.expectOp(')', 'A bracket ( was opened but not closed.');
      return this.mk({ k: 'paren', e: e }, t.pos, c.end);
    }
    if (t.t === 'word') {
      switch (t.u) {
        case 'NULL': this.next(); return this.mk({ k: 'lit', v: null }, t.pos, t.end);
        case 'TRUE': this.next(); return this.mk({ k: 'lit', v: 1, raw: 'TRUE' }, t.pos, t.end);
        case 'FALSE': this.next(); return this.mk({ k: 'lit', v: 0, raw: 'FALSE' }, t.pos, t.end);
        case 'CASE': throw E.notSupported('CASE', 'CASE expressions are not part of the grade 11 course.');
        case 'EXISTS': throw E.notSupported('subqueries');
        case 'INTERVAL': throw E.notSupported('INTERVAL');
        case 'DATE': case 'TIME': case 'TIMESTAMP':
          if (this.peek(1).t === 'str') { this.next(); var lit = this.next(); return this.mk({ k: 'lit', v: lit.v }, t.pos, lit.end); }
          break;
        case 'CURRENT_TIMESTAMP': case 'CURRENT_DATE': case 'CURRENT_TIME': case 'LOCALTIME': case 'LOCALTIMESTAMP': case 'CURRENT_USER':
          if (!this.isOp('(', 1)) { this.next(); return this.mk({ k: 'fn', name: t.u, args: [] }, t.pos, t.end); }
          break;
      }
      /* function call: name immediately followed by '(' (MySQL needs no space for built-ins) */
      if (this.isOp('(', 1) && this.peek(1).pos === t.end) return this.funcCall();
      if (this.isOp('(', 1) && AGGREGATES[t.u]) return this.funcCall();
      if (RESERVED[t.u]) this.fail(t);
    }
    if (t.t === 'word' || t.t === 'qid') {
      var a = this.next(), s = a.pos, node;
      if (this.isOp('.') && (this.peek(1).t === 'word' || this.peek(1).t === 'qid')) {
        this.next(); var b = this.next();
        if (this.isOp('.') && (this.peek(1).t === 'word' || this.peek(1).t === 'qid')) {
          this.next(); var c2 = this.next();
          node = { k: 'col', db: a.v, table: b.v, name: c2.v };
          return this.mk(node, s, c2.end);
        }
        return this.mk({ k: 'col', table: a.v, name: b.v }, s, b.end);
      }
      return this.mk({ k: 'col', name: a.v }, s, a.end);
    }
    this.fail(t);
  };
  P.funcCall = function () {
    var nameTok = this.next();
    var name = nameTok.u;
    this.expectOp('(');
    if (OUT_OF_SCOPE_AGG[name]) throw E.notSupported(name, name + ' is not part of the grade 11 course. The course uses AVG, and My SOL also has COUNT, SUM, MIN and MAX.');
    var node = { k: 'fn', name: name, args: [], agg: !!AGGREGATES[name] };
    if (node.agg && this.isWord('DISTINCT')) throw E.notSupported(name + '(DISTINCT ...)', 'DISTINCT is not part of the grade 11 course.');
    if (node.agg) this.acceptWord('ALL');
    if (name === 'COUNT' && this.isOp('*')) { this.next(); node.star = true; }
    else if (!this.isOp(')')) { do { node.args.push(this.expr()); } while (this.acceptOp(',')); }
    var close = this.peek();
    this.expectOp(')', 'A function call needs a closing bracket, for example AVG(idNhacsi).');
    if (this.isWord('OVER')) throw E.notSupported('window functions (OVER)', 'Window functions are not part of the grade 11 course.');
    return this.mk(node, nameTok.pos, close.end);
  };

  function parse(stmt) { return new Parser(stmt).statement(); }

  SOL.parser = { parse: parse, RESERVED: RESERVED, AGGREGATES: AGGREGATES };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
