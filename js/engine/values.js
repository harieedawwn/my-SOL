/* My SOL engine: values, data types and the utf8mb4_general_ci collation.
 * Values are plain JS: null, number or string. DATE/TIME/DATETIME are stored as
 * normalised strings ('2025-09-05', '07:30:00'). */
(function (SOL) {
  'use strict';
  var E = SOL.errors;

  /* ---------- collation: utf8mb4_general_ci ----------
   * Case-insensitive and accent-insensitive like MySQL's general_ci:
   * 'Lê Dung' = 'le dung', 'P%' matches 'Phú Quang'. 'Đ' stays its own letter. */
  var foldCache = new Map();
  function fold(s) {
    var f = foldCache.get(s);
    if (f !== undefined) return f;
    f = String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    if (foldCache.size > 20000) foldCache.clear();
    foldCache.set(s, f);
    return f;
  }
  function compareStr(a, b) {
    var fa = fold(a).replace(/ +$/, ''), fb = fold(b).replace(/ +$/, '');
    return fa < fb ? -1 : fa > fb ? 1 : 0;
  }

  /* LIKE without regular expressions: patterns with many % signs used to make the
   * regex engine backtrack for seconds. This matcher keeps only the last % position,
   * so it never takes more than (text length x pattern length) steps. */
  function compileLike(pattern, escape) {
    var esc = escape == null ? '\\' : escape;
    var p = fold(pattern), toks = [], i;
    for (i = 0; i < p.length; i++) {
      var c = p[i];
      if (c === esc && i + 1 < p.length) { toks.push({ lit: p[++i] }); continue; }
      if (c === '%') { if (!toks.length || !toks[toks.length - 1].any) toks.push({ any: true }); }
      else if (c === '_') toks.push({ one: true });
      else toks.push({ lit: c });
    }
    return toks;
  }
  function matchLike(s, toks) {
    var si = 0, pi = 0, starP = -1, starS = 0, n = s.length, m = toks.length;
    while (si < n) {
      var t = pi < m ? toks[pi] : null;
      if (t && (t.one || (t.lit !== undefined && t.lit === s[si]))) { si++; pi++; }
      else if (t && t.any) { starP = pi++; starS = si; }
      else if (starP >= 0) { pi = starP + 1; si = ++starS; }
      else return false;
    }
    while (pi < m && toks[pi].any) pi++;
    return pi === m;
  }
  var likeCache = new Map();
  function like(value, pattern, escape) {
    if (value == null || pattern == null) return null;
    var key = pattern + '\u0000' + (escape == null ? '' : escape);
    var toks = likeCache.get(key);
    if (!toks) { toks = compileLike(String(pattern), escape); if (likeCache.size > 500) likeCache.clear(); likeCache.set(key, toks); }
    return matchLike(fold(typeof value === 'number' ? numToString(value) : value), toks) ? 1 : 0;
  }

  /* ---------- numbers ---------- */
  var NUM_PREFIX = /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i;
  function toNumber(v) {
    if (v == null) return null;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    var m = String(v).match(NUM_PREFIX);
    return m ? parseFloat(m[0]) : 0;
  }
  function numToString(n) {
    if (Number.isInteger(n)) return String(n);
    var s = String(n);
    return s;
  }
  function truthy(v) {
    if (v == null) return null;
    return toNumber(v) !== 0;
  }

  /* Compare with MySQL rules: numbers numerically, strings with the collation,
   * a number against a string converts the string to a number. */
  function compare(a, b) {
    if (a == null || b == null) return null;
    if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
    if (typeof a === 'string' && typeof b === 'string') return compareStr(a, b);
    var x = toNumber(a), y = toNumber(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  function equal(a, b) { var c = compare(a, b); return c === null ? null : c === 0; }
  /* For ORDER BY: NULL first. */
  function sortCompare(a, b) {
    if (a == null && b == null) return 0;
    if (a == null) return -1;
    if (b == null) return 1;
    return compare(a, b);
  }

  /* ---------- data types ---------- */
  var TYPES = {
    TINYINT: { fam: 'int', min: -128, max: 127, umax: 255 },
    SMALLINT: { fam: 'int', min: -32768, max: 32767, umax: 65535 },
    MEDIUMINT: { fam: 'int', min: -8388608, max: 8388607, umax: 16777215 },
    INT: { fam: 'int', min: -2147483648, max: 2147483647, umax: 4294967295 },
    BIGINT: { fam: 'int', min: -9007199254740991, max: 9007199254740991, umax: 9007199254740991 },
    DECIMAL: { fam: 'dec' },
    FLOAT: { fam: 'real' },
    DOUBLE: { fam: 'real' },
    CHAR: { fam: 'str' },
    VARCHAR: { fam: 'str' },
    TINYTEXT: { fam: 'text', max: 255 },
    TEXT: { fam: 'text', max: 65535 },
    MEDIUMTEXT: { fam: 'text', max: 16777215 },
    LONGTEXT: { fam: 'text', max: 4294967295 },
    DATE: { fam: 'date' },
    TIME: { fam: 'time' },
    DATETIME: { fam: 'datetime' },
    TIMESTAMP: { fam: 'datetime' },
    YEAR: { fam: 'year' }
  };
  var ALIASES = { INTEGER: 'INT', BOOL: 'TINYINT', BOOLEAN: 'TINYINT', REAL: 'DOUBLE', NUMERIC: 'DECIMAL', DEC: 'DECIMAL', FIXED: 'DECIMAL', CHARACTER: 'CHAR', 'DOUBLE PRECISION': 'DOUBLE' };
  var UNSUPPORTED_TYPES = ['ENUM', 'SET', 'BLOB', 'TINYBLOB', 'MEDIUMBLOB', 'LONGBLOB', 'JSON', 'BINARY', 'VARBINARY', 'BIT', 'GEOMETRY', 'POINT'];
  /* Types offered in the table designer, in the order HeidiSQL groups them. */
  var DESIGNER_TYPES = ['INT', 'TINYINT', 'SMALLINT', 'BIGINT', 'BOOLEAN', 'DECIMAL', 'FLOAT', 'DOUBLE', 'REAL', 'VARCHAR', 'CHAR', 'TEXT', 'DATE', 'TIME', 'DATETIME', 'YEAR'];

  /* Normalise a parsed type {name, len, scale, unsigned, zerofill} -> canonical type. */
  function makeType(name, len, scale, unsigned, zerofill) {
    var up = String(name).toUpperCase();
    var t = { base: up, len: len == null ? null : len, scale: scale == null ? null : scale, unsigned: !!unsigned, zerofill: !!zerofill };
    if (up === 'BOOL' || up === 'BOOLEAN') { t.base = 'TINYINT'; t.len = 1; t.bool = true; }
    else if (ALIASES[up]) t.base = ALIASES[up];
    if (up === 'REAL') t.real = true;
    if (!TYPES[t.base]) return null;
    if (t.base === 'DECIMAL') { if (t.len == null) t.len = 10; if (t.scale == null) t.scale = 0; }
    if (t.base === 'CHAR' && t.len == null) t.len = 1;
    return t;
  }
  function family(type) { return TYPES[type.base].fam; }

  function typeToSQL(type) {
    var s = type.bool ? 'TINYINT' : type.base;
    if (type.base === 'DECIMAL') s += '(' + type.len + ',' + type.scale + ')';
    else if (type.len != null && (family(type) === 'str' || type.bool || (family(type) === 'int' && type.zerofill))) s += '(' + type.len + ')';
    else if (type.len != null && family(type) === 'real' && type.scale != null) s += '(' + type.len + ',' + type.scale + ')';
    if (type.unsigned) s += ' UNSIGNED';
    if (type.zerofill) s += ' ZEROFILL';
    return s;
  }
  /* The name shown in the designer's Datatype column. */
  function designerName(type) {
    if (type.bool) return 'BOOLEAN';
    if (type.real) return 'REAL';
    return type.base;
  }
  function designerLength(type) {
    if (type.bool) return '';
    if (type.base === 'DECIMAL') return type.len + ',' + type.scale;
    if (type.len == null) return '';
    if (family(type) === 'int' && !type.zerofill) return '';
    return String(type.len);
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function validDate(y, m, d) {
    if (y === 0 && m === 0 && d === 0) return false;
    if (m < 1 || m > 12 || d < 1) return false;
    var dim = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
    return d <= dim;
  }
  function parseDate(v) {
    var s = String(v).trim(), m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) { /* ok */ }
    else if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) { /* ok */ }
    else return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (!validDate(y, mo, d)) return null;
    return m[1] + '-' + pad2(mo) + '-' + pad2(d);
  }
  function parseTime(v) {
    var s = String(v).trim(), m;
    if ((m = s.match(/^(-?)(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/))) { /* ok */ }
    else if ((m = s.match(/^(-?)(\d{1,3})(\d{2})(\d{2})$/))) { /* ok */ }
    else if ((m = s.match(/^(-?)(\d{1,2})$/))) { return m[1] + '00:00:' + pad2(+m[2]); }
    else return null;
    var h = +m[2], mi = +m[3], se = +(m[4] || 0);
    if (mi > 59 || se > 59 || h > 838) return null;
    return m[1] + pad2(h) + ':' + pad2(mi) + ':' + pad2(se);
  }
  function parseDateTime(v) {
    var s = String(v).trim(), m = s.match(/^(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2})(?:[ T](\d{1,2}:\d{1,2}(?::\d{1,2})?))?$/);
    if (!m) return null;
    var d = parseDate(m[1]); if (!d) return null;
    var t = m[2] ? parseTime(m[2]) : '00:00:00'; if (!t) return null;
    return d + ' ' + t;
  }

  /* Convert a value to the column's type (strict mode, like MySQL 8 defaults).
   * row is 1-based, for error messages. */
  function coerce(v, col, row) {
    if (v == null) return null;
    var t = col.type, fam = family(t), n;
    if (typeof v === 'boolean') v = v ? 1 : 0;
    switch (fam) {
      case 'int':
        if (typeof v === 'string') {
          if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(v)) throw E.incorrectValue('integer', v, col.name, row);
          n = parseFloat(v);
        } else n = v;
        n = Math.sign(n) * Math.round(Math.abs(n));
        var info = TYPES[t.base];
        if (t.unsigned ? (n < 0 || n > info.umax) : (n < info.min || n > info.max)) throw E.outOfRange(col.name, row);
        return n === 0 ? 0 : n;
      case 'dec':
        if (typeof v === 'string') {
          if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(v)) throw E.incorrectValue('decimal', v, col.name, row);
          n = parseFloat(v);
        } else n = v;
        var f = Math.pow(10, t.scale);
        n = Math.sign(n) * Math.round(Math.abs(n) * f) / f;
        if (Math.abs(n) >= Math.pow(10, t.len - t.scale)) throw E.outOfRange(col.name, row);
        if (t.unsigned && n < 0) throw E.outOfRange(col.name, row);
        return n;
      case 'real':
        if (typeof v === 'string') {
          if (!/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(v)) throw E.incorrectValue('double', v, col.name, row);
          n = parseFloat(v);
        } else n = v;
        if (!isFinite(n)) throw E.outOfRange(col.name, row);
        if (t.unsigned && n < 0) throw E.outOfRange(col.name, row);
        if (t.base === 'FLOAT') n = Math.fround(n);
        return n;
      case 'str':
      case 'text':
        var s = typeof v === 'number' ? numToString(v) : String(v);
        var max = fam === 'str' ? t.len : TYPES[t.base].max;
        if (Array.from(s).length > max) throw E.dataTooLong(col.name, row, max);
        if (t.base === 'CHAR') s = s.replace(/ +$/, '');
        return s;
      case 'date':
        var d = parseDate(typeof v === 'number' ? String(v) : v);
        if (d == null) { var dt = parseDateTime(v); if (dt) d = dt.slice(0, 10); }
        if (d == null) throw E.incorrectValue('date', v, col.name, row);
        return d;
      case 'time':
        var tm = parseTime(typeof v === 'number' ? String(v) : v);
        if (tm == null) throw E.incorrectValue('time', v, col.name, row);
        return tm;
      case 'datetime':
        var dtt = parseDateTime(v);
        if (dtt == null) throw E.incorrectValue('datetime', v, col.name, row);
        return dtt;
      case 'year':
        n = typeof v === 'number' ? v : (/^\s*\d{1,4}\s*$/.test(v) ? parseInt(v, 10) : NaN);
        if (isNaN(n)) throw E.incorrectValue('year', v, col.name, row);
        if (n >= 0 && n < 70) n += 2000; else if (n >= 70 && n < 100) n += 1900;
        if (n !== 0 && (n < 1901 || n > 2155)) throw E.outOfRange(col.name, row);
        return n;
    }
    return v;
  }

  /* Text shown in grids and exports. kind/scale come from result column metadata. */
  function format(v, meta) {
    if (v == null) return null;
    if (typeof v === 'number') {
      if (meta && meta.kind === 'dec' && meta.scale != null) return v.toFixed(meta.scale);
      if (meta && meta.zerofill && meta.len) { var s = String(v); while (s.length < meta.len) s = '0' + s; return s; }
      return numToString(v);
    }
    return String(v);
  }

  function quoteStr(s) {
    return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(/\0/g, '\\0') + "'";
  }
  function quoteIdent(n) { return '`' + String(n).replace(/`/g, '``') + '`'; }
  /* A literal for generated SQL (logs, exports). */
  function literal(v, meta) {
    if (v == null) return 'NULL';
    if (typeof v === 'number') return format(v, meta);
    return quoteStr(v);
  }

  SOL.values = {
    fold: fold, compareStr: compareStr, like: like, toNumber: toNumber, numToString: numToString,
    truthy: truthy, compare: compare, equal: equal, sortCompare: sortCompare,
    TYPES: TYPES, UNSUPPORTED_TYPES: UNSUPPORTED_TYPES, DESIGNER_TYPES: DESIGNER_TYPES,
    makeType: makeType, family: family, typeToSQL: typeToSQL, designerName: designerName, designerLength: designerLength,
    coerce: coerce, format: format, quoteStr: quoteStr, quoteIdent: quoteIdent, literal: literal,
    parseDate: parseDate, parseTime: parseTime, parseDateTime: parseDateTime
  };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
