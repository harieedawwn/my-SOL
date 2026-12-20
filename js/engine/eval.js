/* My SOL engine: expression compiler.
 * compile(node, scope) -> { f: function(ctx) -> value, t: typeInfo }
 * ctx = { row: [sourceRow...], agg: [aggregateValue...] }
 * scope = { cat, sources: [{alias, db, table}], clause, aggregated, inAgg, aggs: [] , allowAgg } */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values, K = SOL.catalog;
  var lc = K.lc;

  function typeOfCol(col) {
    var f = V.family(col.type);
    if (f === 'int') return { kind: 'int', zerofill: col.type.zerofill, len: col.type.len };
    if (f === 'dec') return { kind: 'dec', scale: col.type.scale };
    if (f === 'real') return { kind: 'real' };
    if (f === 'str' || f === 'text') return { kind: 'str' };
    return { kind: f };
  }
  function numKind(t) { return t.kind === 'int' || t.kind === 'dec' || t.kind === 'real' || t.kind === 'year'; }
  function arithType(a, b, op) {
    var A = numKind(a) ? a : { kind: a.kind === 'null' ? 'int' : 'real' }, B = numKind(b) ? b : { kind: b.kind === 'null' ? 'int' : 'real' };
    if (A.kind === 'year') A = { kind: 'int' };
    if (B.kind === 'year') B = { kind: 'int' };
    if (op === 'DIV') return { kind: 'int' };
    if (A.kind === 'real' || B.kind === 'real') return { kind: 'real' };
    var sa = A.kind === 'dec' ? A.scale : 0, sb = B.kind === 'dec' ? B.scale : 0;
    if (op === '/') return { kind: 'dec', scale: sa + 4 };
    if (op === '*') return (A.kind === 'int' && B.kind === 'int') ? { kind: 'int' } : { kind: 'dec', scale: sa + sb };
    if (A.kind === 'int' && B.kind === 'int') return { kind: 'int' };
    return { kind: 'dec', scale: Math.max(sa, sb) };
  }
  function litType(node) {
    if (node.v == null) return { kind: 'null' };
    if (typeof node.v === 'string') return { kind: 'str' };
    var raw = node.raw || String(node.v);
    if (/e/i.test(raw)) return { kind: 'real' };
    var m = raw.match(/\.(\d*)$/);
    if (m) return { kind: 'dec', scale: m[1].length };
    return { kind: 'int' };
  }

  function bool(b) { return b == null ? null : (b ? 1 : 0); }

  function hasAggregate(node) {
    if (!node || typeof node !== 'object') return false;
    if (node.k === 'fn' && node.agg) return true;
    for (var key in node) {
      if (key === 'ps' || key === 'pe') continue;
      var v = node[key];
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) if (hasAggregate(v[i])) return true; }
      else if (v && typeof v === 'object' && v.k && hasAggregate(v)) return true;
    }
    return false;
  }

  /* Find which source/column a column reference means. */
  function resolveColumn(node, scope) {
    var srcs = scope.sources, hits = [];
    var full = (node.db ? node.db + '.' : '') + (node.table ? node.table + '.' : '') + node.name;
    for (var si = 0; si < srcs.length; si++) {
      var s = srcs[si];
      if (node.table) {
        if (node.db) {
          if (s.alias && lc(s.alias) !== lc(s.table.name)) continue;
          if (lc(s.db.name) !== lc(node.db) || lc(s.table.name) !== lc(node.table)) continue;
        } else if (lc(s.alias || s.table.name) !== lc(node.table)) continue;
      }
      var ci = K.colIndex(s.table, node.name);
      if (ci >= 0) hits.push({ si: si, ci: ci, col: s.table.columns[ci], src: s });
    }
    if (!hits.length) throw E.unknownColumn(full, scope.clause);
    if (hits.length > 1) throw E.ambiguous(node.name, scope.clause.replace(/^'|'$/g, ''));
    return hits[0];
  }

  var SCALAR = {
    IFNULL: [2, 2], COALESCE: [1, 99], CONCAT: [1, 99], UPPER: [1, 1], UCASE: [1, 1], LOWER: [1, 1], LCASE: [1, 1],
    LENGTH: [1, 1], CHAR_LENGTH: [1, 1], CHARACTER_LENGTH: [1, 1], ROUND: [1, 2], ABS: [1, 1], NOW: [0, 1], CURDATE: [0, 0],
    CURTIME: [0, 1], CURRENT_TIMESTAMP: [0, 1], CURRENT_DATE: [0, 0], CURRENT_TIME: [0, 1], LOCALTIME: [0, 1], LOCALTIMESTAMP: [0, 1],
    DATABASE: [0, 0], SCHEMA: [0, 0], VERSION: [0, 0], USER: [0, 0], CURRENT_USER: [0, 0], YEAR: [1, 1], MONTH: [1, 1], DAY: [1, 1],
    DAYOFMONTH: [1, 1], IF: [3, 3], NULLIF: [2, 2], TRIM: [1, 1], FLOOR: [1, 1], CEIL: [1, 1], CEILING: [1, 1], LAST_INSERT_ID: [0, 0]
  };

  function compile(node, scope) {
    switch (node.k) {
      case 'lit': var v = node.v; return { f: function () { return v; }, t: litType(node) };
      case 'paren': return compile(node.e, scope);
      case 'default': throw E.syntax('DEFAULT', 1, 'DEFAULT can only be used as a value in INSERT or UPDATE.');
      case 'col': {
        if (scope.aggregated && !scope.inAgg) {
          var hit0 = resolveColumn(node, scope);
          throw E.onlyFullGroupBy(scope.itemNo || 1, hit0.src.db.name + '.' + hit0.src.table.name + '.' + hit0.col.name);
        }
        var hit = resolveColumn(node, scope), si = hit.si, ci = hit.ci;
        return { f: function (ctx) { var r = ctx.row[si]; return r ? r[ci] : null; }, t: typeOfCol(hit.col), col: hit.col, src: hit.src };
      }
      case 'var': {
        var vn = lc(node.name), cat = scope.cat;
        return { f: function () { var u = cat.state.user; return Object.prototype.hasOwnProperty.call(u, vn) ? u[vn] : null; }, t: { kind: 'any' } };
      }
      case 'sysvar': {
        var sv = scope.cat.sysVar(node.name), sn = node.name, c2 = scope.cat;
        return { f: function () { return c2.sysVar(sn); }, t: typeof sv === 'number' ? { kind: 'int' } : { kind: 'str' } };
      }
      case 'un': {
        var a = compile(node.e, scope), fa = a.f;
        if (node.op === 'NOT') return { f: function (c) { var t = V.truthy(fa(c)); return t == null ? null : (t ? 0 : 1); }, t: { kind: 'int' } };
        if (node.op === '-') return { f: function (c) { var x = fa(c); return x == null ? null : -V.toNumber(x); }, t: numKind(a.t) ? a.t : { kind: 'real' } };
        if (node.op === '~') return { f: function (c) { var x = fa(c); return x == null ? null : (~V.toNumber(x)) >>> 0; }, t: { kind: 'int' } };
        break;
      }
      case 'bin': return compileBinary(node, scope);
      case 'like': {
        var le = compile(node.e, scope).f, lp = compile(node.pat, scope).f, esc = node.escape, neg = node.not;
        return { f: function (c) { var r = V.like(le(c), lp(c), esc); return r == null ? null : (neg ? 1 - r : r); }, t: { kind: 'int' } };
      }
      case 'in': {
        var ie = compile(node.e, scope).f, list = node.list.map(function (x) { return compile(x, scope).f; }), ineg = node.not;
        return {
          f: function (c) {
            var x = ie(c); if (x == null) return null;
            var sawNull = false;
            for (var i = 0; i < list.length; i++) {
              var y = list[i](c);
              if (y == null) { sawNull = true; continue; }
              if (V.compare(x, y) === 0) return ineg ? 0 : 1;
            }
            if (sawNull) return null;
            return ineg ? 1 : 0;
          }, t: { kind: 'int' }
        };
      }
      case 'between': {
        var be = compile(node.e, scope).f, bl = compile(node.lo, scope).f, bh = compile(node.hi, scope).f, bneg = node.not;
        return {
          f: function (c) {
            var x = be(c), lo = bl(c), hi = bh(c);
            if (x == null || lo == null || hi == null) return null;
            var r = V.compare(x, lo) >= 0 && V.compare(x, hi) <= 0;
            return (bneg ? !r : r) ? 1 : 0;
          }, t: { kind: 'int' }
        };
      }
      case 'is': {
        var ise = compile(node.e, scope).f, what = node.what, isneg = node.not;
        return {
          f: function (c) {
            var x = ise(c), r;
            if (what === 'null') r = x == null;
            else if (x == null) r = false;
            else r = what === 'true' ? V.truthy(x) === true : V.truthy(x) === false;
            return (isneg ? !r : r) ? 1 : 0;
          }, t: { kind: 'int' }
        };
      }
      case 'fn': return node.agg ? compileAggregate(node, scope) : compileScalar(node, scope);
    }
    throw E.syntax('', 1);
  }

  function compileBinary(node, scope) {
    var a = compile(node.l, scope), b = compile(node.r, scope), fa = a.f, fb = b.f, op = node.op;
    switch (op) {
      case 'AND': return { f: function (c) { var x = V.truthy(fa(c)); if (x === false) return 0; var y = V.truthy(fb(c)); if (y === false) return 0; if (x == null || y == null) return null; return 1; }, t: { kind: 'int' } };
      case 'OR': return { f: function (c) { var x = V.truthy(fa(c)); if (x === true) return 1; var y = V.truthy(fb(c)); if (y === true) return 1; if (x == null || y == null) return null; return 0; }, t: { kind: 'int' } };
      case 'XOR': return { f: function (c) { var x = V.truthy(fa(c)), y = V.truthy(fb(c)); if (x == null || y == null) return null; return x !== y ? 1 : 0; }, t: { kind: 'int' } };
      case '=': return { f: function (c) { var r = V.compare(fa(c), fb(c)); return r == null ? null : bool(r === 0); }, t: { kind: 'int' } };
      case '<=>': return { f: function (c) { var x = fa(c), y = fb(c); if (x == null || y == null) return bool(x == null && y == null); return bool(V.compare(x, y) === 0); }, t: { kind: 'int' } };
      case '!=': return { f: function (c) { var r = V.compare(fa(c), fb(c)); return r == null ? null : bool(r !== 0); }, t: { kind: 'int' } };
      case '<': return { f: function (c) { var r = V.compare(fa(c), fb(c)); return r == null ? null : bool(r < 0); }, t: { kind: 'int' } };
      case '>': return { f: function (c) { var r = V.compare(fa(c), fb(c)); return r == null ? null : bool(r > 0); }, t: { kind: 'int' } };
      case '<=': return { f: function (c) { var r = V.compare(fa(c), fb(c)); return r == null ? null : bool(r <= 0); }, t: { kind: 'int' } };
      case '>=': return { f: function (c) { var r = V.compare(fa(c), fb(c)); return r == null ? null : bool(r >= 0); }, t: { kind: 'int' } };
    }
    var t = arithType(a.t, b.t, op);
    function num2(fn) {
      return function (c) { var x = fa(c), y = fb(c); if (x == null || y == null) return null; return fn(V.toNumber(x), V.toNumber(y)); };
    }
    var fix = function (n) { return Math.abs(n - Math.round(n)) < 1e-9 && t.kind !== 'real' ? Math.round(n * 1e10) / 1e10 : n; };
    switch (op) {
      case '+': return { f: num2(function (x, y) { return fix(x + y); }), t: t };
      case '-': return { f: num2(function (x, y) { return fix(x - y); }), t: t };
      case '*': return { f: num2(function (x, y) { return fix(x * y); }), t: t };
      case '/': return { f: num2(function (x, y) { return y === 0 ? null : x / y; }), t: t };
      case 'DIV': return { f: num2(function (x, y) { return y === 0 ? null : Math.trunc(x / y); }), t: t };
      case '%': return { f: num2(function (x, y) { return y === 0 ? null : x % y; }), t: t };
      case '|': return { f: num2(function (x, y) { return (x | y) >>> 0; }), t: { kind: 'int' } };
      case '&': return { f: num2(function (x, y) { return (x & y) >>> 0; }), t: { kind: 'int' } };
      case '^': return { f: num2(function (x, y) { return (x ^ y) >>> 0; }), t: { kind: 'int' } };
      case '<<': return { f: num2(function (x, y) { return (x << y) >>> 0; }), t: { kind: 'int' } };
      case '>>': return { f: num2(function (x, y) { return x >>> y; }), t: { kind: 'int' } };
    }
    throw E.syntax(op, 1);
  }

  function compileAggregate(node, scope) {
    if (!scope.allowAgg) throw E.groupFunction();
    if (scope.inAgg) throw E.groupFunction();
    var name = node.name;
    if (node.star && name !== 'COUNT') throw E.syntax('*', 1);
    if (!node.star && node.args.length !== 1) throw E.wrongArgs(name);
    var inner = node.star ? null : compile(node.args[0], Object.assign({}, scope, { inAgg: true }));
    var slot = scope.aggs.length;
    scope.aggs.push({ name: name, arg: inner ? inner.f : null, star: !!node.star });
    var t;
    if (name === 'COUNT') t = { kind: 'int' };
    else if (name === 'AVG') t = inner.t.kind === 'int' || inner.t.kind === 'year' ? { kind: 'dec', scale: 4 } : inner.t.kind === 'dec' ? { kind: 'dec', scale: inner.t.scale + 4 } : { kind: 'real' };
    else if (name === 'SUM') t = inner.t.kind === 'int' || inner.t.kind === 'year' ? { kind: 'dec', scale: 0 } : inner.t.kind === 'dec' ? inner.t : { kind: 'real' };
    else t = inner.t;
    return { f: function (c) { return c.agg ? c.agg[slot] : null; }, t: t };
  }

  /* Run the aggregates of a scope over a list of ctx rows. */
  function computeAggregates(aggs, ctxRows) {
    return aggs.map(function (a) {
      if (a.name === 'COUNT') {
        if (a.star) return ctxRows.length;
        var n = 0; ctxRows.forEach(function (c) { if (a.arg(c) != null) n++; }); return n;
      }
      var vals = [];
      ctxRows.forEach(function (c) { var v = a.arg(c); if (v != null) vals.push(v); });
      if (!vals.length) return null;
      if (a.name === 'SUM' || a.name === 'AVG') {
        var s = 0; vals.forEach(function (v) { s += V.toNumber(v); });
        s = Math.round(s * 1e10) / 1e10;
        return a.name === 'SUM' ? s : s / vals.length;
      }
      var best = vals[0];
      for (var i = 1; i < vals.length; i++) {
        var cmp = V.compare(vals[i], best);
        if (a.name === 'MIN' ? cmp < 0 : cmp > 0) best = vals[i];
      }
      return best;
    });
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function compileScalar(node, scope) {
    var name = node.name, spec = SCALAR[name];
    if (!spec) {
      var db = scope.cat.currentDb();
      throw E.unknownFunction(name, db ? db.name : null);
    }
    if (node.args.length < spec[0] || node.args.length > spec[1]) throw E.wrongArgs(name);
    var args = node.args.map(function (x) { return compile(x, scope); });
    var fs = args.map(function (x) { return x.f; });
    var cat = scope.cat;
    var str = { kind: 'str' }, int = { kind: 'int' };
    switch (name) {
      case 'IFNULL': return { f: function (c) { var x = fs[0](c); return x != null ? x : fs[1](c); }, t: args[0].t.kind === 'null' ? args[1].t : args[0].t };
      case 'COALESCE': return { f: function (c) { for (var i = 0; i < fs.length; i++) { var x = fs[i](c); if (x != null) return x; } return null; }, t: args[0].t };
      case 'NULLIF': return { f: function (c) { var x = fs[0](c), y = fs[1](c); return V.compare(x, y) === 0 ? null : x; }, t: args[0].t };
      case 'IF': return { f: function (c) { return V.truthy(fs[0](c)) ? fs[1](c) : fs[2](c); }, t: args[1].t };
      case 'CONCAT': return { f: function (c) { var out = ''; for (var i = 0; i < fs.length; i++) { var x = fs[i](c); if (x == null) return null; out += V.format(x, args[i].t); } return out; }, t: str };
      case 'UPPER': case 'UCASE': return { f: function (c) { var x = fs[0](c); return x == null ? null : String(V.format(x, args[0].t)).toUpperCase(); }, t: str };
      case 'LOWER': case 'LCASE': return { f: function (c) { var x = fs[0](c); return x == null ? null : String(V.format(x, args[0].t)).toLowerCase(); }, t: str };
      case 'TRIM': return { f: function (c) { var x = fs[0](c); return x == null ? null : String(V.format(x, args[0].t)).trim(); }, t: str };
      case 'LENGTH': return { f: function (c) { var x = fs[0](c); if (x == null) return null; return new TextEncoder().encode(String(V.format(x, args[0].t))).length; }, t: int };
      case 'CHAR_LENGTH': case 'CHARACTER_LENGTH': return { f: function (c) { var x = fs[0](c); return x == null ? null : Array.from(String(V.format(x, args[0].t))).length; }, t: int };
      case 'ABS': return { f: function (c) { var x = fs[0](c); return x == null ? null : Math.abs(V.toNumber(x)); }, t: numKind(args[0].t) ? args[0].t : { kind: 'real' } };
      case 'FLOOR': return { f: function (c) { var x = fs[0](c); return x == null ? null : Math.floor(V.toNumber(x)); }, t: int };
      case 'CEIL': case 'CEILING': return { f: function (c) { var x = fs[0](c); return x == null ? null : Math.ceil(V.toNumber(x)); }, t: int };
      case 'ROUND': {
        var dlit = node.args[1] && node.args[1].k === 'lit' ? node.args[1].v : 0;
        var rt = args[0].t.kind === 'real' ? { kind: 'real' } : (dlit > 0 ? { kind: 'dec', scale: dlit } : int);
        return {
          f: function (c) {
            var x = fs[0](c); if (x == null) return null;
            var d = fs[1] ? V.toNumber(fs[1](c)) : 0, m = Math.pow(10, d), n = V.toNumber(x);
            return Math.sign(n) * Math.round(Math.abs(n) * m + 1e-9) / m;
          }, t: rt
        };
      }
      case 'NOW': case 'CURRENT_TIMESTAMP': case 'LOCALTIME': case 'LOCALTIMESTAMP': return { f: function () { return K.nowString(); }, t: { kind: 'datetime' } };
      case 'CURDATE': case 'CURRENT_DATE': return { f: function () { return K.nowString().slice(0, 10); }, t: { kind: 'date' } };
      case 'CURTIME': case 'CURRENT_TIME': return { f: function () { return K.nowString().slice(11); }, t: { kind: 'time' } };
      case 'DATABASE': case 'SCHEMA': return { f: function () { var d = cat.currentDb(); return d ? d.name : null; }, t: str };
      case 'VERSION': return { f: function () { return cat.sysVar('version'); }, t: str };
      case 'USER': case 'CURRENT_USER': return { f: function () { return 'root@localhost'; }, t: str };
      case 'LAST_INSERT_ID': return { f: function () { return cat.state.lastInsertId || 0; }, t: int };
      case 'YEAR': case 'MONTH': case 'DAY': case 'DAYOFMONTH': {
        var part = name === 'YEAR' ? 0 : name === 'MONTH' ? 1 : 2;
        return {
          f: function (c) {
            var x = fs[0](c); if (x == null) return null;
            var d = V.parseDate(String(x).slice(0, 10)); if (!d) return null;
            return parseInt(d.split('-')[part], 10);
          }, t: int
        };
      }
    }
    void pad;
    throw E.unknownFunction(name);
  }

  SOL.evaluator = { compile: compile, hasAggregate: hasAggregate, computeAggregates: computeAggregates, resolveColumn: resolveColumn, typeOfCol: typeOfCol };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
