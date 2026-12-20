/* My SOL persistence: everything is kept in this browser's localStorage so work
 * survives a reload. Storage can be missing (private mode, in-app browsers): then
 * My SOL still runs, it just starts fresh next time.
 *
 * Safety rules:
 * - Every save carries a revision number. If another tab saved after this tab
 *   loaded, this tab does not overwrite it silently: it asks first (onConflict).
 * - Saved data that cannot be read is never thrown away: it is kept under
 *   mysol.v1.broken, and the copy from the previous visit (mysol.v1.backup) is used.
 * - status() tells the truth about the last save, so the status bar can show it. */
(function (SOL) {
  'use strict';
  var KEY = 'mysol.v1', BACKUP = KEY + '.backup', BROKEN = KEY + '.broken';
  var tabId = Math.random().toString(36).slice(2, 10);
  var available = (function () {
    try { localStorage.setItem('mysol.test', '1'); localStorage.removeItem('mysol.test'); return true; } catch (e) { return false; }
  })();
  var timer = null, pending = null;
  var rev = 0;              /* revision this tab last loaded or wrote */
  var state = available ? 'saved' : 'blocked';   /* saved | failed | blocked | conflict */
  var listeners = [], conflictHandler = null, frozen = false;
  var workSeen = null;      /* the databases and queries as this tab last loaded or wrote them */
  function workOf(d) { return JSON.stringify([d.state, d.queries]); }

  function setState(s) { if (s === state) return; state = s; listeners.forEach(function (f) { try { f(s); } catch (e) { /* ignore */ } }); }
  function readRaw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storedRev() { var raw = readRaw(KEY); if (!raw) return 0; var m = /"rev":(\d+)/.exec(raw.slice(0, 64)); return m ? +m[1] : 0; }

  /* Shape check: enough to be sure the app can open the data. */
  function valid(d) {
    if (!d || typeof d !== 'object' || !d.state || typeof d.state.databases !== 'object' || !d.state.databases) return false;
    return Object.keys(d.state.databases).every(function (k) {
      var db = d.state.databases[k];
      return db && typeof db.name === 'string' && db.tables && typeof db.tables === 'object' &&
        Object.keys(db.tables).every(function (tk) {
          var t = db.tables[tk];
          return t && typeof t.name === 'string' && Array.isArray(t.columns) && Array.isArray(t.rows) &&
            t.columns.every(function (c) { return c && typeof c.name === 'string' && c.type && typeof c.type.base === 'string'; }) &&
            t.rows.every(function (r) { return Array.isArray(r) && r.length === t.columns.length; });
        });
    });
  }
  function parse(raw) { try { var d = JSON.parse(raw); return valid(d) ? d : null; } catch (e) { return null; } }

  /* load() -> { data, problem }. problem: null | 'restored-backup' | 'started-fresh' */
  function load() {
    if (!available) return { data: null, problem: null };
    var raw = readRaw(KEY);
    if (!raw) return { data: null, problem: null };
    var d = parse(raw);
    if (d) {
      rev = d.rev || 0; workSeen = workOf(d);
      try { localStorage.setItem(BACKUP, raw); } catch (e) { /* backup is a bonus */ }
      return { data: d, problem: null };
    }
    keepBroken(raw);
    var b = parse(readRaw(BACKUP));
    rev = storedRev();
    return b ? { data: b, problem: 'restored-backup' } : { data: null, problem: 'started-fresh' };
  }
  function keepBroken(raw) { try { if (raw) localStorage.setItem(BROKEN, raw); } catch (e) { /* storage full */ } }
  /* The data loaded fine but the app could not open it: keep it aside, use the backup. */
  function reject(data) {
    keepBroken(JSON.stringify(data));
    var b = parse(readRaw(BACKUP));
    if (b && JSON.stringify(b) !== JSON.stringify(data)) return b;
    return null;
  }

  function writeNow() {
    clearTimeout(timer);
    if (!pending || !available || frozen) return;
    try {
      var d = Object.assign({ rev: rev + 1, tab: tabId }, pending());   /* rev first: storedRev() reads it cheaply */
      var work = workOf(d);
      if (storedRev() > rev) {
        /* Another tab saved since. Only this tab's layout changed: let theirs stand.
           This tab's databases or queries changed too: ask before replacing theirs. */
        if (work === workSeen) return;
        setState('conflict'); if (conflictHandler) conflictHandler(); return;
      }
      d.rev = rev + 1;
      localStorage.setItem(KEY, JSON.stringify(d));
      rev = d.rev; workSeen = work;
      setState('saved');
    } catch (e) {
      setState('failed');
    }
  }
  /* save(getter): stores getter() shortly after the last change */
  function save(getter) {
    pending = getter;
    clearTimeout(timer);
    timer = setTimeout(writeNow, 250);
  }
  /* Keep this tab's version: the next save overwrites the other tab's. */
  function overwrite() { rev = storedRev(); setState('saved'); writeNow(); }
  /* Stop saving (before a reload that should pick up the other tab's data). */
  function freeze() { frozen = true; clearTimeout(timer); }
  function clear() { if (available) { try { localStorage.removeItem(KEY); localStorage.removeItem(BACKUP); } catch (e) { /* ignore */ } } }

  window.addEventListener('storage', function (e) {
    if (e.key !== KEY || frozen || !e.newValue) return;
    var m = /"rev":(\d+)/.exec(e.newValue.slice(0, 64));
    if (!m || +m[1] <= rev) return;
    /* The other tab saved the same databases and queries (only its layout differs): follow it quietly. */
    var theirs = null; try { theirs = workOf(JSON.parse(e.newValue)); } catch (err) { /* unreadable: treat as a change */ }
    if (theirs !== null && theirs === workSeen) { rev = +m[1]; return; }
    setState('conflict'); if (conflictHandler) conflictHandler();
  });
  window.addEventListener('pagehide', writeNow);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') writeNow(); });

  SOL.store = {
    load: load, save: save, flush: writeNow, clear: clear, reject: reject, overwrite: overwrite, freeze: freeze,
    available: available, valid: valid,
    status: function () { return state; },
    onStatus: function (f) { listeners.push(f); },
    onConflict: function (f) { conflictHandler = f; }
  };
})(window.SOL = window.SOL || {});
