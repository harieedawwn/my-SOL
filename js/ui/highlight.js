/* My SOL syntax highlighting for the editor, the SQL log and code previews.
 * Tolerant of half-typed SQL (unclosed strings and comments). */
(function (SOL) {
  'use strict';
  var KW = ('ACTION ADD AFTER ALL ALTER AND AS ASC AUTO_INCREMENT BETWEEN BY CASCADE CHANGE CHARACTER CHARSET COLLATE COLUMN COLUMNS COMMENT CONSTRAINT CREATE ' +
    'DATABASE DATABASES DEFAULT DELETE DESC DESCRIBE DISTINCT DIV DROP ENGINE ESCAPE EXISTS FALSE FIRST FOREIGN FROM FULL GRANT GROUP HAVING IF IGNORE IN INDEX INNER INSERT INTO IS JOIN KEY KEYS ' +
    'LEFT LIKE LIMIT MOD MODIFY NAMES NO NOT NULL OFFSET ON OPTION OR ORDER OUTER PRIMARY PRIVILEGES REFERENCES RENAME RESTRICT REVOKE RIGHT SCHEMA SELECT SET SHOW ' +
    'TABLE TABLES TO TRUE TRUNCATE UNIQUE UNSIGNED UPDATE USE USER VALUES VALUE WHERE WITH XOR ZEROFILL IDENTIFIED CROSS UNION DUPLICATE CREATE ALL').split(' ');
  var TYPES = 'INT INTEGER TINYINT SMALLINT MEDIUMINT BIGINT BOOLEAN BOOL REAL FLOAT DOUBLE DECIMAL NUMERIC VARCHAR CHAR TEXT TINYTEXT MEDIUMTEXT LONGTEXT DATE TIME DATETIME TIMESTAMP YEAR'.split(' ');
  var FN = 'AVG COUNT SUM MIN MAX IFNULL COALESCE CONCAT UPPER LOWER UCASE LCASE LENGTH CHAR_LENGTH ROUND ABS NOW CURDATE CURTIME DATABASE VERSION YEAR MONTH DAY FLOOR CEIL CEILING TRIM NULLIF CURRENT_TIMESTAMP CURRENT_DATE CURRENT_TIME LAST_INSERT_ID'.split(' ');
  var isKw = {}, isType = {}, isFn = {};
  KW.forEach(function (k) { isKw[k] = 1; });
  TYPES.forEach(function (k) { isType[k] = 1; });
  FN.forEach(function (k) { isFn[k] = 1; });

  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  var WORD = /[A-Za-z0-9_$\u0080-\uFFFF]/;

  /* -> array of [class, text] */
  function tokens(src) {
    var out = [], i = 0, n = src.length;
    while (i < n) {
      var c = src[i], s = i;
      if (c === '-' && src[i + 1] === '-' && (i + 2 >= n || /\s/.test(src[i + 2]))) { while (i < n && src[i] !== '\n') i++; out.push(['cmt', src.slice(s, i)]); continue; }
      if (c === '#') { while (i < n && src[i] !== '\n') i++; out.push(['cmt', src.slice(s, i)]); continue; }
      if (c === '/' && src[i + 1] === '*') {
        if (src[i + 2] === '!') { /* executable comment: show as comment marker, contents as code */ var m = src.slice(i).match(/^\/\*!\d*/)[0]; i += m.length; out.push(['cmt', m]); continue; }
        var e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; out.push(['cmt', src.slice(s, i)]); continue;
      }
      if (c === '*' && src[i + 1] === '/') { i += 2; out.push(['cmt', '*/']); continue; }
      if (c === "'" || c === '"' || c === '`') {
        i++;
        while (i < n) {
          if (src[i] === '\\' && c !== '`') { i += 2; continue; }
          if (src[i] === c) { if (src[i + 1] === c) { i += 2; continue; } i++; break; }
          i++;
        }
        out.push([c === '`' ? 'qid' : 'str', src.slice(s, i)]);
        continue;
      }
      if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] || ''))) {
        while (i < n && /[\d.eE]/.test(src[i])) i++;
        if (WORD.test(src[i] || '')) { while (i < n && WORD.test(src[i])) i++; out.push(['', src.slice(s, i)]); continue; }
        out.push(['num', src.slice(s, i)]); continue;
      }
      if (WORD.test(c)) {
        while (i < n && WORD.test(src[i])) i++;
        var w = src.slice(s, i), u = w.toUpperCase(), next = src[i];
        if (isFn[u] && next === '(') out.push(['fn', w]);
        else if (isType[u]) out.push(['type', w]);
        else if (isKw[u]) out.push(['kw', w]);
        else out.push(['', w]);
        continue;
      }
      if (c === '@') { i++; while (i < n && /[@A-Za-z0-9_.$]/.test(src[i])) i++; out.push(['qid', src.slice(s, i)]); continue; }
      if (/[=<>!+\-*\/%(),;.|&^~]/.test(c)) { i++; out.push(['op', c]); continue; }
      /* whitespace and anything else */
      while (i < n && !/[A-Za-z0-9_$\u0080-\uFFFF'"`\-#\/@=<>!+*%(),;.|&^~]/.test(src[i])) i++;
      if (i === s) i++;
      out.push(['', src.slice(s, i)]);
    }
    return out;
  }
  function html(src) {
    return tokens(src).map(function (t) { return t[0] ? '<span class="t-' + t[0] + '">' + esc(t[1]) + '</span>' : esc(t[1]); }).join('');
  }
  SOL.highlight = { tokens: tokens, html: html, KEYWORDS: KW, TYPES: TYPES, FUNCTIONS: FN };
})(window.SOL = window.SOL || {});
