#!/usr/bin/env node
/* My SOL engine tests. Run: node tests/run-tests.js
 * Loads the engine exactly as the browser does (classic scripts, global SOL),
 * runs every must_pass / must_reject query from the grade 11 spec, plus extra
 * checks for errors, constraints, export/restore and the out-of-scope list. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const files = ['errors', 'values', 'lexer', 'parser', 'catalog', 'eval', 'query', 'dml', 'ddl', 'sqlgen', 'engine'].map(f => 'js/engine/' + f + '.js').concat(['js/data/samples.js']);
const ctx = { console, structuredClone, TextEncoder, performance };
ctx.globalThis = ctx;
vm.createContext(ctx);
files.forEach(f => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
const SOL = ctx.SOL;
const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'spec-queries.json'), 'utf8'));

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; }
  else { fail++; console.log('FAIL  ' + name + (extra ? '\n      ' + extra : '')); }
}
function fresh() {
  const e = new SOL.Engine();
  const r = e.run(spec.schema_sql.concat(spec.seed_data_sql).join('\n'));
  if (r.error) throw new Error('seed failed: ' + r.error.message);
  return e;
}
function q(e, sql) { const r = e.run(sql); if (r.error) throw r.error; return r.items[r.items.length - 1].result; }
function err(e, sql) { const r = e.run(sql); return r.error; }
function cell(res, i, j) { return SOL.values.format(res.rows[i][j], res.columns[j]); }

/* ---- must_pass ---- */
const expected = [
  { rows: 7, cols: ['idNhacsi', 'tenNhacsi'] },
  { rows: 3, firstCol: ['7', '6', '5'] },
  { rows: 1, firstCol: ['6'] },
  { rows: 8, cols: ['tenBannhac', 'idNS_BN', 'idNS_NS', 'tenNhacsi'] },
  { rows: 10, cols: ['idBanthuam', 'tenBannhac', 'tenCasi'] },
  { rows: 10, cols: ['idBanthuam', 'tenBannhac', 'tenTheloai', 'tenNhacsi', 'tenCasi'] },
  { rows: 0, cols: ['idBanthuam', 'tenBannhac', 'tenTacgia', 'tenCasi'] }
];
spec.must_pass.forEach((sql, i) => {
  const e = fresh();
  const r = e.run(sql);
  ok(!r.error, 'must_pass #' + (i + 1) + ' runs', r.error && r.error.toString());
  if (r.error) return;
  const res = r.items[0].result, ex = expected[i];
  ok(res.rows.length === ex.rows, 'must_pass #' + (i + 1) + ' row count', 'got ' + res.rows.length + ' want ' + ex.rows);
  if (ex.cols) ok(JSON.stringify(res.columns.map(c => c.name)) === JSON.stringify(ex.cols), 'must_pass #' + (i + 1) + ' column names', JSON.stringify(res.columns.map(c => c.name)));
  if (ex.firstCol) ok(JSON.stringify(res.rows.map((r2, k) => cell(res, k, 0))) === JSON.stringify(ex.firstCol), 'must_pass #' + (i + 1) + ' values', JSON.stringify(res.rows));
});

/* ---- must_reject ---- */
[1452, 1062, 1451].forEach((code, i) => {
  const e = fresh();
  const before = JSON.stringify(e.getState().databases);
  const er = err(e, spec.must_reject_with_clear_error[i]);
  ok(er && er.code === code, 'must_reject #' + (i + 1) + ' -> ' + code, er ? er.toString() : 'no error');
  ok(er && er.explain && er.explain.length > 20, 'must_reject #' + (i + 1) + ' has explanation');
  const afterDb = JSON.parse(JSON.stringify(e.getState().databases)), beforeDb = JSON.parse(before);
  afterDb.mymusic.tables.bannhac.autoInc = beforeDb.mymusic.tables.bannhac.autoInc;
  ok(JSON.stringify(afterDb) === JSON.stringify(beforeDb), 'must_reject #' + (i + 1) + ' leaves data unchanged');
});
{
  const e = fresh();
  const er = err(e, "DELETE FROM nhacsi WHERE idNhacsi = 2;");
  ok(/Cannot delete or update a parent row: a foreign key constraint fails \(`mymusic`\.`bannhac`, CONSTRAINT `bannhac_ibfk_1` FOREIGN KEY \(`idNhacsi`\) REFERENCES `nhacsi` \(`idNhacsi`\)\)/.test(er.message), '1451 message matches MySQL', er.message);
  const e2 = err(fresh(), "INSERT INTO bannhac (tenBannhac, idNhacsi, idTheloai) VALUES ('Trường ca sông Lô', 2, 1);");
  ok(e2.message === "Duplicate entry 'Trường ca sông Lô-2' for key 'bannhac.tenBannhac'", '1062 message matches MySQL', e2.message);
}

/* ---- the extra exercise schema creates fine ---- */
{
  const e = fresh();
  const r = e.run('USE mymusic;\n' + spec.extra_exercise_schema.join('\n'));
  ok(!r.error, 'extra exercise schema (tinhthanhpho, quanhuyen)', r.error && r.error.toString());
}

/* ---- syntax / name errors ---- */
const errCases = [
  ['SELCT * FROM nhacsi;', 1064],
  ['SELECT * FORM nhacsi;', 1064],
  ['SELECT * FROM nhaci;', 1146],
  ['SELECT tenNS FROM nhacsi;', 1054],
  ['SELECT idNhacsi FROM bannhac INNER JOIN nhacsi ON bannhac.idNhacsi = nhacsi.idNhacsi;', 1052],
  ['SELECT * FROM nhacsi WHERE tenNhacsi = \'abc;', 1064],
  ['SELECT tenNhacsi, COUNT(*) FROM nhacsi;', 1140],
  ['SELECT * FROM nhacsi WHERE AVG(idNhacsi) > 2;', 1111],
  ['SELECT COUNT(*) FROM nhacsi GROUP BY tenNhacsi;', 1235],
  ['SELECT * FROM bannhac LEFT JOIN nhacsi ON bannhac.idNhacsi = nhacsi.idNhacsi;', 1235],
  ['SELECT DISTINCT tenNhacsi FROM nhacsi;', 1235],
  ['SELECT * FROM nhacsi WHERE idNhacsi IN (SELECT idNhacsi FROM bannhac);', 1235],
  ['SELECT * FROM nhacsi UNION SELECT * FROM casi;', 1235],
  ['ROLLBACK;', 1235],
  ['CREATE VIEW v AS SELECT * FROM nhacsi;', 1235],
  ['INSERT INTO nhacsi (tenNhacsi) VALUES (\'a\', \'b\');', 1136],
  ['INSERT INTO nhacsi (idNhacsi, tenNhacsi) VALUES (1, \'x\');', 1062],
  ['INSERT INTO nhacsi (idNhacsi) VALUES (\'abc\');', 1366],
  ['CREATE TABLE t1 (id INT AUTO_INCREMENT, ten VARCHAR(20));', 1075],
  ['CREATE TABLE nhacsi (id INT);', 1050],
  ['CREATE TABLE t2 (id INT, ten VARCHAR);', 1064],
  ['CREATE TABLE t3 (id INT PRIMARY KEY, x INT, PRIMARY KEY (x));', 1068],
  ['CREATE TABLE t4 (id INT PRIMARY KEY, n INT, FOREIGN KEY (n) REFERENCES khongco(id));', 1824],
  ['CREATE TABLE t5 (id INT PRIMARY KEY, n VARCHAR(10), FOREIGN KEY (n) REFERENCES nhacsi(idNhacsi));', 3780],
  ['CREATE TABLE t6 (id INT PRIMARY KEY, n VARCHAR(255), FOREIGN KEY (n) REFERENCES nhacsi(tenNhacsi));', 1822],
  ['DROP TABLE nhacsi;', 3730],
  ['DROP TABLE khongco;', 1051],
  ['USE khongco;', 1049],
  ['CREATE DATABASE mymusic;', 1007],
  ['DROP DATABASE khongco;', 1008],
  ['UPDATE nhacsi SET idNhacsi = 99 WHERE idNhacsi = 1;', 1451],
  ['UPDATE bannhac SET idNhacsi = 99 WHERE idBannhac = 1;', 1452],
  ['INSERT INTO banthuam (idBannhac, idCasi) VALUES (2, 2);', 1062],
  ['TRUNCATE nhacsi;', 1701],
  ['ALTER TABLE bannhac DROP COLUMN idNhacsi;', 1828],
  ['SELECT FOO(1);', 1305],
  ['SELECT * FROM nhacsi ORDER BY 5;', 1054],
  ['INSERT INTO nhacsi (tenNhacsi) VALUES (NULL), (\'x\'); INSERT INTO casi (idCasi) VALUES (NULL); INSERT INTO t (a) VALUES (1);', 1146]
];
errCases.forEach(([sql, code]) => {
  const er = err(fresh(), 'USE mymusic; ' + sql);
  ok(er && er.code === code, 'error ' + code + ': ' + sql, er ? er.toString() : 'no error');
});
{
  const er = err(fresh(), 'SELCT * FROM nhacsi;');
  ok(/Did you mean SELECT/.test(er.explain), 'typo explanation suggests SELECT', er.explain);
  ok(/near 'SELCT \* FROM nhacsi' at line 1/.test(er.message), '1064 near text', er.message);
  const er2 = err(fresh(), 'SELECT *\nFROM nhacsi\nWHER idNhacsi = 1;');
  ok(/at line 3$/.test(er2.message), '1064 reports statement line', er2.message);
}

/* ---- values and behaviours ---- */
{
  const e = fresh();
  let r = q(e, 'SELECT AVG(idNhacsi) FROM nhacsi;');
  ok(cell(r, 0, 0) === '4.0000' && r.columns[0].name === 'AVG(idNhacsi)', 'AVG shows 4 decimals like MySQL', cell(r, 0, 0) + ' ' + r.columns[0].name);
  r = q(e, 'SELECT COUNT(*) AS n, MIN(tenNhacsi), MAX(idNhacsi), SUM(idNhacsi) FROM nhacsi;');
  ok(cell(r, 0, 0) === '7' && cell(r, 0, 2) === '7' && cell(r, 0, 3) === '28', 'COUNT/MAX/SUM', JSON.stringify(r.rows));
  r = q(e, "SELECT tenCasi FROM casi WHERE tenCasi = 'le dung';");
  ok(r.rows.length === 1, 'general_ci: = ignores case and accents');
  r = q(e, "SELECT tenBannhac FROM bannhac WHERE tenBannhac LIKE '%ha noi%';");
  ok(r.rows.length === 2, 'LIKE ignores case and accents', JSON.stringify(r.rows));
  r = q(e, "SELECT idCasi FROM casi WHERE idCasi BETWEEN 2 AND 4 AND idCasi IN (1, 2, 3) AND tenCasi IS NOT NULL ORDER BY idCasi DESC;");
  ok(JSON.stringify(r.rows) === '[[3],[2]]', 'BETWEEN, IN, IS NOT NULL, DESC', JSON.stringify(r.rows));
  r = q(e, 'SELECT * FROM nhacsi ORDER BY tenNhacsi DESC LIMIT 2;');
  ok(r.rows.length === 2 && r.rows[0][1] === 'Đỗ Nhuận', 'ORDER BY DESC + LIMIT (Đ after Z like general_ci)', JSON.stringify(r.rows));
  r = q(e, 'SELECT n.tenNhacsi AS ten FROM nhacsi AS n WHERE n.idNhacsi < 3 ORDER BY ten;');
  ok(r.rows.length === 2 && r.columns[0].name === 'ten', 'table alias + ORDER BY alias');
  r = q(e, 'SELECT 7 / 2, 1 + 1, 10 DIV 3, NULL = NULL, 2 > 1;');
  ok(cell(r, 0, 0) === '3.5000' && cell(r, 0, 1) === '2' && cell(r, 0, 2) === '3' && r.rows[0][3] === null && cell(r, 0, 4) === '1', 'arithmetic and NULL logic', JSON.stringify(r.rows));
  r = q(e, 'SELECT mymusic.nhacsi.tenNhacsi FROM mymusic.nhacsi WHERE mymusic.nhacsi.idNhacsi = 2;');
  ok(r.rows.length === 1 && r.rows[0][0] === 'Văn Cao', 'db.table.column names');
}
{
  const e = fresh();
  let r = q(e, "INSERT INTO nhacsi (tenNhacsi) VALUES ('Trịnh Công Sơn');");
  ok(r.affected === 1 && r.insertId === 8, 'AUTO_INCREMENT picks next id', JSON.stringify(r));
  err(e, "INSERT INTO bannhac (tenBannhac, idNhacsi, idTheloai) VALUES ('Bài mới', 999, 1);");
  r = q(e, "INSERT INTO bannhac (tenBannhac, idNhacsi, idTheloai) VALUES ('Diễm xưa', 8, 2);");
  ok(r.insertId === 10, 'failed insert uses up an AUTO_INCREMENT value like InnoDB', String(r.insertId));
  r = q(e, "UPDATE casi SET tenCasi = 'Lê Dung (NSND)' WHERE idCasi = 2;");
  ok(r.affected === 1, 'UPDATE affected rows');
  r = q(e, "UPDATE casi SET tenCasi = 'Lê Dung (NSND)' WHERE idCasi = 2;");
  ok(r.affected === 0, 'UPDATE with same value changes 0 rows');
  r = q(e, 'DELETE FROM banthuam WHERE idCasi = 2;');
  ok(r.affected === 2, 'DELETE affected rows');
  r = q(e, 'DELETE FROM casi WHERE idCasi = 2;');
  ok(r.affected === 1, 'parent row deletes once no child points to it');
}
{
  const e = fresh();
  let r = e.run(`USE mymusic;
CREATE TABLE lop (id INT NOT NULL AUTO_INCREMENT, ten VARCHAR(20) NOT NULL, PRIMARY KEY (id));
CREATE TABLE hs (id INT NOT NULL AUTO_INCREMENT, ten VARCHAR(50), idLop INT, ngaysinh DATE, gio TIME, diem REAL, doan BOOLEAN DEFAULT FALSE, PRIMARY KEY (id), FOREIGN KEY (idLop) REFERENCES lop(id) ON DELETE CASCADE);
INSERT INTO lop (ten) VALUES ('11A1'), ('11A2');
INSERT INTO hs (ten, idLop, ngaysinh, gio, diem, doan) VALUES ('An', 1, '2009-3-5', '7:30', 8.5, TRUE), ('Bình', 1, '2009-12-01', '07:00:00', 9, 0), ('Chi', 2, NULL, NULL, NULL, 1);
DELETE FROM lop WHERE id = 1;
SELECT * FROM hs;`);
  ok(!r.error, 'CASCADE schema runs', r.error && r.error.toString());
  const res = r.items[r.items.length - 1].result;
  ok(res && res.rows.length === 1 && res.rows[0][1] === 'Chi', 'ON DELETE CASCADE removes children', res && JSON.stringify(res.rows));
  const er = err(e, "INSERT INTO hs (ten, ngaysinh) VALUES ('X', '2009-02-30');");
  ok(er && er.code === 1292, 'invalid DATE rejected', er && er.toString());
  const er2 = err(e, "INSERT INTO lop (ten) VALUES (NULL);");
  ok(er2 && er2.code === 1048, 'NULL into NOT NULL rejected', er2 && er2.toString());
  const er3 = err(e, "INSERT INTO lop (id) VALUES (5);");
  ok(er3 && er3.code === 1364, 'missing NOT NULL value rejected', er3 && er3.toString());
  const er4 = err(e, "INSERT INTO lop (ten) VALUES ('" + 'x'.repeat(21) + "');");
  ok(er4 && er4.code === 1406, 'too long text rejected', er4 && er4.toString());
}
/* ALTER TABLE flow from lessons 18-20 */
{
  const e = new SOL.Engine();
  const r = e.run(`CREATE DATABASE trial;
USE trial;
CREATE TABLE nhacsi (idNhacsi INT NOT NULL, tenNhacsi VARCHAR(255) DEFAULT '');
ALTER TABLE nhacsi ADD PRIMARY KEY (idNhacsi);
ALTER TABLE nhacsi MODIFY idNhacsi INT NOT NULL AUTO_INCREMENT;
CREATE TABLE bannhac (idBannhac INT NOT NULL AUTO_INCREMENT PRIMARY KEY, tenBannhac VARCHAR(255), idNhacsi INT);
ALTER TABLE bannhac ADD UNIQUE (tenBannhac, idNhacsi);
ALTER TABLE bannhac ADD FOREIGN KEY (idNhacsi) REFERENCES nhacsi(idNhacsi);
INSERT INTO nhacsi (tenNhacsi) VALUES ('Văn Cao');
INSERT INTO bannhac (tenBannhac, idNhacsi) VALUES ('Tiến quân ca', 1);
ALTER TABLE bannhac ADD COLUMN namST INT AFTER tenBannhac;
ALTER TABLE bannhac CHANGE COLUMN namST namSangtac INT DEFAULT 1944;
ALTER TABLE nhacsi CHANGE idNhacsi id INT NOT NULL AUTO_INCREMENT;
SHOW CREATE TABLE bannhac;`);
  ok(!r.error, 'ALTER TABLE ADD PRIMARY KEY / UNIQUE / FOREIGN KEY flow', r.error && r.error.toString());
  if (!r.error) {
    const create = r.items[r.items.length - 1].result.rows[0][1];
    ok(/REFERENCES `nhacsi` \(`id`\)/.test(create), 'renaming a parent column updates the foreign key', create);
    ok(/UNIQUE KEY `tenBannhac` \(`tenBannhac`,`idNhacsi`\)/.test(create), 'composite UNIQUE in SHOW CREATE TABLE', create);
    ok(/`namSangtac` INT DEFAULT '1944'/.test(create), 'CHANGE COLUMN renames and sets default', create);
  }
  q(e, 'UPDATE bannhac SET namSangtac = 1944;');
  const er = err(e, 'ALTER TABLE bannhac ADD FOREIGN KEY (namSangtac) REFERENCES nhacsi(id);');
  ok(er && er.code === 1452, 'adding a foreign key checks existing rows', er && er.toString());
}
/* Export -> drop -> restore (lesson 24) */
{
  const e = fresh();
  q(e, "INSERT INTO nhacsi (tenNhacsi) VALUES ('O''Brien \\\\ test');");
  const db = e.cat.getDb('mymusic');
  const before = JSON.stringify(Object.keys(db.tables).sort().map(k => [k, db.tables[k].rows, db.tables[k].autoInc, db.tables[k].indexes, db.tables[k].fks]));
  const sql = SOL.sqlgen.dump(e.cat, db, { dbDrop: true, dbCreate: true, tableDrop: true, tableCreate: true, data: 'delete+insert' });
  q(e, 'DROP DATABASE mymusic;');
  ok(!e.cat.findDb('mymusic'), 'database dropped');
  const r = e.run(sql);
  ok(!r.error, 'restore from exported .sql runs', r.error && r.error.toString() + '\n' + (r.items[r.items.length - 1] || {}).sql);
  const db2 = e.cat.findDb('mymusic');
  const after = db2 && JSON.stringify(Object.keys(db2.tables).sort().map(k => [k, db2.tables[k].rows, db2.tables[k].autoInc, db2.tables[k].indexes, db2.tables[k].fks]));
  ok(before === after, 'restored database equals the original', before.slice(0, 200) + '\n' + (after || '').slice(0, 200));
  ok(e.cat.fkChecks(), 'FOREIGN_KEY_CHECKS back on after restore');
  const order = sql.split('\n').filter(l => /^CREATE TABLE/.test(l)).map(l => l.split('`')[1]);
  ok(order.indexOf('nhacsi') < order.indexOf('bannhac') && order.indexOf('bannhac') < order.indexOf('banthuam'), 'export lists parents before children', order.join(','));
  const part = SOL.sqlgen.dump(e.cat, db2, { tableDrop: true, tableCreate: true, data: 'delete+insert', tables: ['casi'] });
  ok(/`casi`/.test(part) && !/`nhacsi`/.test(part), 'partial export of one table');
}
/* GRANT / REVOKE simulated, SHOW / DESCRIBE */
{
  const e = fresh();
  let r = q(e, "GRANT SELECT, INSERT ON mymusic.* TO 'hocsinh'@'localhost';");
  ok(r.simulated && /no real user accounts/.test(r.note), 'GRANT simulated');
  r = q(e, "REVOKE INSERT ON mymusic.* FROM 'hocsinh'@'localhost';");
  ok(r.simulated, 'REVOKE simulated');
  r = q(e, 'SHOW TABLES;');
  ok(r.rows.length === 5, 'SHOW TABLES');
  r = q(e, 'DESCRIBE bannhac;');
  ok(r.rows.length === 4 && r.rows[0][3] === 'PRI' && r.rows[0][5] === 'auto_increment', 'DESCRIBE', JSON.stringify(r.rows));
  r = q(e, 'SHOW DATABASES;');
  ok(r.rows.length === 1, 'SHOW DATABASES');
}
/* a 5-table join over bigger data stays fast */
{
  const e = fresh();
  const vals = [];
  for (let i = 0; i < 400; i++) vals.push("('Bài " + i + "', " + (1 + i % 7) + ', ' + (1 + i % 2) + ')');
  q(e, 'INSERT INTO bannhac (tenBannhac, idNhacsi, idTheloai) VALUES ' + vals.join(',') + ';');
  const t0 = Date.now();
  const r = q(e, spec.must_pass[5]);
  ok(Date.now() - t0 < 1500, '5-table join speed', (Date.now() - t0) + 'ms');
  ok(r.rows.length === 10, '5-table join after bulk insert');
}

/* dumps made by other tools load without errors (teachers hand these out) */
for (const [f, db, table, n] of [['heidisql.sql', 'hd', 'hs', 1], ['phpmyadmin.sql', 'pm', 'lop', 2], ['mysqldump.sql', 'md', 'lop', 2]]) {
  const e = new SOL.Engine();
  const r = e.run(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));
  ok(!r.error, 'load ' + f, r.error && (r.error.code + ' ' + r.error.message));
  if (!r.error) ok(q(e, 'SELECT * FROM ' + db + '.' + table + ';').rows.length === n, 'rows after loading ' + f);
}
{
  const e = fresh();
  ok(!err(e, 'START TRANSACTION; COMMIT;'), 'START TRANSACTION and COMMIT are accepted');
  ok(!err(e, 'SET character_set_client = utf8mb4, sql_mode = NO_AUTO_VALUE_ON_ZERO;'), 'SET with bare word values');
  ok(!err(e, 'ALTER TABLE nhacsi DISABLE KEYS; ALTER TABLE nhacsi ENABLE KEYS;'), 'ALTER TABLE ... DISABLE KEYS');
}
/* friendly hints for common mistakes (MySQL message unchanged) */
{
  const e = fresh();
  const hint = (sql, re, name) => { const x = err(e, sql); ok(x && re.test(x.explain || ''), name, x ? x.code + ' ' + x.explain : 'no error'); };
  hint("SELECT * FROM nhacsi WHERE tenNhacsi = Dung;", /put it in quotes: 'Dung'/, 'hint: missing quotes in WHERE');
  hint("SELECT * FORM nhacsi;", /Did you mean FROM/, 'hint: FORM typo');
  hint("SELECT * FROM nhacsi WERE idNhacsi = 1;", /Did you mean WHERE/, 'hint: WERE read as alias');
  hint("SELECT * FROM nhacsi WHERE idNhacsi = 1 tenNhacsi = 'x';", /AND or OR/, 'hint: missing AND');
  hint("INSERT INTO nhacsi (idNhacsi tenNhacsi) VALUES (9, 'a');", /comma/, 'hint: missing comma in column list');
  hint("INSERT INTO nhacsi (tenNhacsi) VALUES (Văn Cao);", /'Văn Cao'/, 'hint: unquoted text in VALUES');
  hint("SELECT * FROM nhacsi ORDER tenNhacsi;", /ORDER BY/, 'hint: ORDER without BY');
  hint("CREATE TABLE t (a INT b INT);", /comma/, 'hint: missing comma in CREATE TABLE');
}
/* LIKE: correct results and no slow backtracking */
{
  const L = SOL.values.like;
  const cases = [['Phú Quang', 'P%', 1], ['Lê Dung', 'le dung', 1], ['abc', 'a_c', 1], ['abc', 'a_', 0], ['', '%', 1], ['', '_', 0],
    ['a%b', 'a\\%b', 1], ['axb', 'a\\%b', 0], ['Đỗ Nhuận', 'đ%', 1], ['Đỗ Nhuận', 'd%', 0], ['mississippi', 'm%iss%pi', 1], ['abcabd', '%abd', 1], [123, '12%', 1]];
  cases.forEach(([v, p, want]) => ok(L(v, p) === want, 'LIKE ' + v + ' / ' + p));
  const t0 = Date.now();
  L('a'.repeat(5000), '%a%a%a%a%a%a%a%a%a%a%b');
  ok(Date.now() - t0 < 200, 'LIKE with many % stays fast', (Date.now() - t0) + 'ms');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
