/* My SOL engine: tokenizer and statement splitter.
 * Token: { t: 'word'|'qid'|'str'|'num'|'op'|'var'|'sysvar'|'bad'|'eof', v, u, pos, end, line } */
(function (SOL) {
  'use strict';

  var WORD = /[A-Za-z0-9_$\u0080-\uFFFF]/;
  var OPS3 = ['<=>'];
  var OPS2 = ['<=', '>=', '<>', '!=', ':=', '||', '&&', '<<', '>>'];
  var OPS1 = '=<>+-*/%(),.;!~&|^';

  function tokenize(src) {
    var toks = [], i = 0, n = src.length, line = 1, inCond = false;
    function push(t, v, start, extra) {
      var tok = { t: t, v: v, pos: start, end: i, line: lineAt(start) };
      if (extra) for (var k in extra) tok[k] = extra[k];
      toks.push(tok);
      return tok;
    }
    var lineStarts = [0];
    for (var k = 0; k < n; k++) if (src.charCodeAt(k) === 10) lineStarts.push(k + 1);
    function lineAt(p) {
      var lo = 0, hi = lineStarts.length - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= p) lo = mid; else hi = mid - 1; }
      return lo + 1;
    }
    function prevSignificant() { return toks.length ? toks[toks.length - 1] : null; }

    while (i < n) {
      var c = src[i], start = i;
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\u00a0') { i++; continue; }
      /* comments */
      if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '-' && src[i + 1] === '-' && (i + 2 >= n || /\s/.test(src[i + 2]))) { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') {
        if (src[i + 2] === '!') { i += 3; while (i < n && /\d/.test(src[i])) i++; inCond = true; continue; }
        var close = src.indexOf('*/', i + 2);
        if (close < 0) { i = n; push('bad', src.slice(start), start, { reason: 'comment' }); break; }
        i = close + 2; continue;
      }
      if (inCond && c === '*' && src[i + 1] === '/') { i += 2; inCond = false; continue; }
      /* strings */
      if (c === "'" || c === '"') {
        var q = c, out = '', ok = false;
        i++;
        while (i < n) {
          var ch = src[i];
          if (ch === '\\' && i + 1 < n) {
            var nx = src[i + 1];
            var map = { n: '\n', t: '\t', r: '\r', '0': '\0', b: '\b', Z: '\x1a', '\\': '\\', "'": "'", '"': '"' };
            if (nx === '%' || nx === '_') out += '\\' + nx; else out += map[nx] !== undefined ? map[nx] : nx;
            i += 2; continue;
          }
          if (ch === q) { if (src[i + 1] === q) { out += q; i += 2; continue; } i++; ok = true; break; }
          out += ch; i++;
        }
        if (!ok) { push('bad', src.slice(start), start, { reason: 'string' }); break; }
        push('str', out, start, { raw: src.slice(start, i) });
        continue;
      }
      if (c === '`') {
        var name = '', okq = false;
        i++;
        while (i < n) {
          if (src[i] === '`') { if (src[i + 1] === '`') { name += '`'; i += 2; continue; } i++; okq = true; break; }
          name += src[i++];
        }
        if (!okq) { push('bad', src.slice(start), start, { reason: 'ident' }); break; }
        push('qid', name, start);
        continue;
      }
      /* variables */
      if (c === '@') {
        if (src[i + 1] === '@') {
          i += 2;
          var s2 = i; while (i < n && /[A-Za-z0-9_.$]/.test(src[i])) i++;
          var sv = src.slice(s2, i), scope = null, m = sv.match(/^(global|session|local)\.(.*)$/i);
          if (m) { scope = m[1].toUpperCase(); sv = m[2]; }
          push('sysvar', sv, start, { scope: scope });
          continue;
        }
        i++;
        if (src[i] === '`' || src[i] === "'" || src[i] === '"') {
          var qq = src[i], e = src.indexOf(qq, i + 1);
          if (e < 0) { push('bad', src.slice(start), start, { reason: 'ident' }); break; }
          var nm = src.slice(i + 1, e); i = e + 1; push('var', nm, start); continue;
        }
        var s3 = i; while (i < n && /[A-Za-z0-9_.$]/.test(src[i])) i++;
        push('var', src.slice(s3, i), start);
        continue;
      }
      /* numbers starting with '.' */
      if (c === '.' && /\d/.test(src[i + 1] || '')) {
        var pv = prevSignificant();
        if (!pv || !(pv.t === 'word' || pv.t === 'qid' || (pv.t === 'op' && pv.v === ')'))) {
          i++; while (i < n && /\d/.test(src[i])) i++;
          if (/[eE]/.test(src[i] || '') && /[+-]?\d/.test(src.slice(i + 1, i + 3))) { i++; if (/[+-]/.test(src[i])) i++; while (/\d/.test(src[i] || '')) i++; }
          var rawn = src.slice(start, i);
          push('num', parseFloat(rawn), start, { raw: rawn });
          continue;
        }
      }
      /* words and numbers */
      if (WORD.test(c)) {
        while (i < n && WORD.test(src[i])) i++;
        var w = src.slice(start, i);
        if (/^\d+$/.test(w)) {
          /* decimal part / exponent */
          if (src[i] === '.' && !WORD.test(src[i + 1] || '') || (src[i] === '.' && /\d/.test(src[i + 1] || ''))) {
            i++; while (i < n && /\d/.test(src[i])) i++;
          }
          if (/[eE]/.test(src[i] || '') && /^[+-]?\d/.test(src.slice(i + 1, i + 3))) { i++; if (/[+-]/.test(src[i])) i++; while (/\d/.test(src[i] || '')) i++; }
          if (WORD.test(src[i] || '')) { while (i < n && WORD.test(src[i])) i++; push('word', src.slice(start, i), start, { u: src.slice(start, i).toUpperCase() }); continue; }
          var rn = src.slice(start, i);
          push('num', parseFloat(rn), start, { raw: rn });
          continue;
        }
        if (/^\d+[eE]\d+$/.test(w)) { push('num', parseFloat(w), start, { raw: w }); continue; }
        if (/^\d+[eE]$/.test(w) && /[+-]/.test(src[i] || '') && /\d/.test(src[i + 1] || '')) {
          i++; while (/\d/.test(src[i] || '')) i++;
          var re = src.slice(start, i); push('num', parseFloat(re), start, { raw: re }); continue;
        }
        if (/^0x[0-9a-f]+$/i.test(w)) { push('num', parseInt(w, 16), start, { raw: w }); continue; }
        push('word', w, start, { u: w.toUpperCase() });
        continue;
      }
      /* operators */
      var three = src.substr(i, 3), two = src.substr(i, 2);
      if (OPS3.indexOf(three) >= 0) { i += 3; push('op', three, start); continue; }
      if (OPS2.indexOf(two) >= 0) { i += 2; push('op', two, start); continue; }
      if (OPS1.indexOf(c) >= 0) { i++; push('op', c, start); continue; }
      i++;
      push('bad', c, start, { reason: 'char' });
    }
    toks.push({ t: 'eof', v: '', pos: n, end: n, line: lineAt(n) });
    return toks;
  }

  /* Split a script into statements on ';'. Returns [{ text, pos, line, tokens }]
   * Each statement's tokens end with an eof token at the statement end. */
  function split(src) {
    var toks = tokenize(src), out = [], cur = [], i;
    function flush(endPos) {
      if (!cur.length) return;
      var first = cur[0];
      var text = src.slice(first.pos, endPos);
      var last = cur[cur.length - 1];
      var stmtToks = cur.concat([{ t: 'eof', v: '', pos: last.end, end: last.end, line: last.line }]);
      out.push({ text: text.replace(/\s+$/, ''), pos: first.pos, line: first.line, tokens: stmtToks, src: src });
      cur = [];
    }
    for (i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t.t === 'eof') { flush(t.pos); break; }
      if (t.t === 'op' && t.v === ';') { flush(t.pos); continue; }
      cur.push(t);
    }
    return out;
  }

  SOL.lexer = { tokenize: tokenize, split: split };
})(typeof window !== 'undefined' ? (window.SOL = window.SOL || {}) : (globalThis.SOL = globalThis.SOL || {}));
