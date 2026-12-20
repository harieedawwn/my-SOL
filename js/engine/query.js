/* My SOL engine: SELECT (FROM, INNER JOIN chains, WHERE, aggregates, ORDER BY, LIMIT). */
(function (SOL) {
  'use strict';
  var E = SOL.errors, V = SOL.values, K = SOL.catalog, X = SOL.evaluator;
  var lc = K.lc;

  function buildSources(cat, from) {
    var refs = [from.base].concat(from.joins.map(function (j) { return j.table; }));
    var seen = {};
    return refs.map(function (r) {
      var res = cat.resolve(r.db, r.table);
      var key = lc(r.alias || res.table.name);
      if (seen[key]) throw E.notUniqueAlias(r.alias || res.table.name);
      seen[key] = true;
      return { alias: r.alias, db: res.db, table: res.table };
    });
  }

  function select(cat, node) {
    var sources = node.from ? buildSources(cat, node.from) : [];
    var base = { cat: cat, sources: sources, aggs: [] };

    /* 1. FROM + INNER JOIN */
    var ctxRows;
    if (!sources.length) ctxRows = [{ row: [] }];
    else {
      ctxRows = sources[0].table.rows.map(function (r) { return { row: [r] }; });
      node.from.joins.forEach(function (j, ji) {
        var src = sources[ji + 1];
        var onScope = Object.assign({}, base, { sources: sources.slice(0, ji + 2), clause: 'on clause', allowAgg: false });
        var on = X.compile(j.on, onScope).f;
        var next = [];
        ctxRows.forEach(function (c) {
          src.table.rows.forEach(function (r) {
            var cand = { row: c.row.concat([r]) };
            if (V.truthy(on(cand)) === true) next.push(cand);
          });
        });
        ctxRows = next;
      });
    }

    /* 2. WHERE */
    if (node.where) {
      var w = X.compile(node.where, Object.assign({}, base, { clause: 'where clause', allowAgg: false })).f;
      ctxRows = ctxRows.filter(function (c) { return V.truthy(w(c)) === true; });
    }

    /* 3. SELECT list (aggregated or not) */
    var aggregated = node.columns.some(function (c) { return c.expr && X.hasAggregate(c.expr); }) ||
      node.orderBy.some(function (o) { return X.hasAggregate(o.expr); });
    var pscope = Object.assign({}, base, { clause: 'field list', allowAgg: true, aggregated: aggregated });
    var outCols = [], getters = [], itemOut = [];
    node.columns.forEach(function (item, idx) {
      itemOut[idx] = outCols.length;
      if (item.star) {
        if (!sources.length) throw E.noTablesUsed();
        if (aggregated) {
          var s0 = sources[0];
          throw E.onlyFullGroupBy(idx + 1, s0.db.name + '.' + s0.table.name + '.' + s0.table.columns[0].name);
        }
        var matched = false;
        sources.forEach(function (s, si) {
          if (item.table) {
            if (item.db && lc(item.db) !== lc(s.db.name)) return;
            if (lc(s.alias || s.table.name) !== lc(item.table)) return;
          }
          matched = true;
          s.table.columns.forEach(function (col, ci) {
            outCols.push(Object.assign({ name: col.name, table: s.alias || s.table.name, orgTable: s.table.name, db: s.db.name, orgName: col.name }, X.typeOfCol(col)));
            getters.push(function (c) { var r = c.row[si]; return r ? r[ci] : null; });
          });
        });
        if (!matched) throw E.unknownTable(item.db || (sources[0] && sources[0].db.name), item.table);
        return;
      }
      pscope.itemNo = idx + 1;
      var comp = X.compile(item.expr, pscope);
      var name = item.alias != null ? item.alias : (item.expr.k === 'col' ? item.expr.name : item.src);
      var meta = Object.assign({ name: name }, comp.t);
      if (comp.col) { meta.orgName = comp.col.name; meta.orgTable = comp.src.table.name; meta.table = comp.src.alias || comp.src.table.name; meta.db = comp.src.db.name; }
      outCols.push(meta);
      getters.push(comp.f);
    });

    /* 4. ORDER BY keys */
    var keys = node.orderBy.map(function (o) {
      var e = o.expr;
      if (e.k === 'lit' && typeof e.v === 'number' && Number.isInteger(e.v)) {
        if (e.v < 1 || e.v > outCols.length) throw E.unknownColumn(String(e.v), 'order clause');
        var pos = e.v - 1;
        return { out: pos, desc: o.desc };
      }
      if (e.k === 'col' && !e.table) {
        for (var i = 0; i < node.columns.length; i++) {
          var it = node.columns[i];
          if (it.star) continue;
          var nm = it.alias != null ? it.alias : (it.expr.k === 'col' ? it.expr.name : null);
          if (nm != null && lc(nm) === lc(e.name)) return { out: itemOut[i], desc: o.desc };
        }
      }
      var oscope = Object.assign({}, pscope, { clause: 'order clause', itemNo: 1 });
      return { f: X.compile(e, oscope).f, desc: o.desc };
    });

    /* 5. build output rows */
    var records;
    if (aggregated) {
      var aggVals = X.computeAggregates(pscope.aggs, ctxRows);
      var actx = { row: [], agg: aggVals };
      records = [{ ctx: actx, out: getters.map(function (g) { return g(actx); }) }];
    } else {
      records = ctxRows.map(function (c) { return { ctx: c, out: getters.map(function (g) { return g(c); }) }; });
    }
    if (keys.length) {
      records.forEach(function (r) { r.keys = keys.map(function (k) { return k.out != null ? r.out[k.out] : k.f(r.ctx); }); });
      records = records.map(function (r, i) { r.i = i; return r; }).sort(function (a, b) {
        for (var k = 0; k < keys.length; k++) {
          var c = V.sortCompare(a.keys[k], b.keys[k]);
          if (c) return keys[k].desc ? -c : c;
        }
        return a.i - b.i;
      });
    }
    if (node.limit) records = records.slice(node.limit.offset, node.limit.offset + node.limit.count);
    return { kind: 'rows', columns: outCols, rows: records.map(function (r) { return r.out; }) };
  }

  SOL.query = { select: select, buildSources: buildSources };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
