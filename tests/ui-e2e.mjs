/* My SOL UI test: clicks through the lesson workflows in Chrome.
 * Needs Playwright: npm i playwright && npx playwright install chromium
 * Run: node tests/ui-e2e.mjs   (CHROME=/path/to/chrome to use another browser) */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import fs from 'fs';
const out = new URL('./ui-shots', import.meta.url).pathname; fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 }, deviceScaleFactor: 1 });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', e => errs.push('pageerror ' + e.message + ' ' + e.stack));
p.on('console', m => { if (m.type() === 'error') errs.push('console ' + m.text()); });
let fails = 0;
const ok = (c, name, extra) => { console.log((c ? 'ok   ' : 'FAIL ') + name + (c ? '' : '  ' + (extra || ''))); if (!c) fails++; };
const logText = () => p.evaluate(() => SOL.log.text());
const rows = (db, t) => p.evaluate(([d, tt]) => SOL.app.engine.cat.findDb(d).tables[tt].rows.length, [db, t]);
const url = new URL('../index.html', import.meta.url).href;
await p.goto(url);
await p.click('[data-open]');
await p.waitForTimeout(400);
await p.click('.sidebar__foot [data-action=loadSample]');
await p.waitForTimeout(500);
ok(await p.locator('.tab[data-id=data][aria-selected=true]').count() === 1, 'sample opens Data tab of nhacsi');
ok(await p.locator('.panel[data-id=data] tbody tr').count() === 7, '7 rows in grid');
ok((await logText()).includes('SELECT * FROM `mymusic`.`nhacsi` LIMIT 1000;'), 'Data tab logs SELECT ... LIMIT 1000');

// insert row
await p.click('.panel[data-id=data] [data-x=insert]');
await p.waitForTimeout(200);
await p.keyboard.type('Trịnh Công Sơn');
await p.keyboard.press('Enter');
await p.waitForTimeout(300);
ok(await rows('mymusic', 'nhacsi') === 8, 'insert row adds to table', String(await rows('mymusic', 'nhacsi')));
ok((await logText()).includes("INSERT INTO `mymusic`.`nhacsi` (`tenNhacsi`) VALUES ('Trịnh Công Sơn');"), 'insert logged');

// edit cell
await p.dblclick('.panel[data-id=data] tbody tr[data-r="0"] td[data-c="1"]');
await p.waitForTimeout(150);
await p.keyboard.press('Control+A');
await p.keyboard.type('Đỗ Nhuận (1926)');
await p.keyboard.press('Enter');
await p.waitForTimeout(300);
ok((await logText()).includes("UPDATE `mymusic`.`nhacsi` SET `tenNhacsi`='Đỗ Nhuận (1926)' WHERE  `idNhacsi`=1;"), 'cell edit logged as UPDATE');

// delete referenced parent -> 1451
await p.click('.panel[data-id=data] tbody tr[data-r="1"] .rowpick');
await p.click('.panel[data-id=data] [data-x=delete]');
await p.waitForTimeout(250);
await p.click('.modal .btn--danger');
await p.waitForTimeout(400);
ok((await p.locator('.dialog h2').textContent()) === 'SQL Error (1451)', '1451 dialog on deleting Văn Cao');
await p.screenshot({ path: out + '/a-1451.png' });
await p.keyboard.press('Escape');
await p.waitForTimeout(250);
ok(await rows('mymusic', 'nhacsi') === 8, 'parent row kept');

// delete free row (new one)
await p.click('.panel[data-id=data] tbody tr[data-r="7"] td[data-c="1"]');
await p.locator('.panel[data-id=data] .grid-wrap').focus();
await p.keyboard.press('Control+Delete');
await p.waitForTimeout(250);
await p.keyboard.press('Enter');
await p.waitForTimeout(500);
ok(await rows('mymusic', 'nhacsi') === 7, 'Ctrl+Delete deletes selected row', String(await rows('mymusic', 'nhacsi')));

// sort
await p.click('.panel[data-id=data] th[data-c="1"]');
await p.waitForTimeout(300);
ok((await logText()).includes('ORDER BY `tenNhacsi` ASC LIMIT 1000;'), 'header click sorts ASC');
await p.click('.panel[data-id=data] th[data-c="1"]');
await p.waitForTimeout(300);
ok((await logText()).includes('ORDER BY `tenNhacsi` DESC LIMIT 1000;'), 'second click sorts DESC');

// quick filter
await p.click('.panel[data-id=data] [data-x=filter]');
await p.fill('.filter input[name=quick]', 'van');
await p.waitForTimeout(800);
ok(await p.locator('.panel[data-id=data] tbody tr').count() === 1, 'quick filter LIKE finds Văn Cao (accent-insensitive)', String(await p.locator('.panel[data-id=data] tbody tr').count()));
ok((await logText()).includes("`tenNhacsi` LIKE '%van%'"), 'quick filter logged as LIKE');
await p.screenshot({ path: out + '/b-filter.png' });
await p.click('.filter [data-x=clearFilter]');
await p.waitForTimeout(300);
ok(await p.locator('.panel[data-id=data] tbody tr').count() === 7, 'clear filter');

// FK dropdown in bannhac
await p.click('.tree__item[data-table=bannhac]');
await p.waitForTimeout(300);
await p.click('.tab[data-id=data]');
await p.waitForTimeout(300);
const fkCol = await p.evaluate(() => [...document.querySelectorAll('.panel[data-id=data] th[data-c]')].findIndex(th => th.textContent.trim() === 'idNhacsi'));
await p.dblclick(`.panel[data-id=data] tbody tr[data-r="0"] td[data-c="${fkCol}"]`);
await p.waitForTimeout(150);
const opts = await p.evaluate(() => [...document.querySelectorAll('select.cell-editor option')].map(o => o.textContent));
ok(opts.includes('2: Văn Cao'), 'FK column edits with "id: name" dropdown', JSON.stringify(opts.slice(0, 4)));
await p.screenshot({ path: out + '/c-fk.png' });
await p.keyboard.press('Escape');
await p.waitForTimeout(200);

// designer: create table
await p.evaluate(() => SOL.app.actions.createTable());
await p.waitForTimeout(300);
await p.fill('.panel[data-id=table] [data-f=name]', 'tinhthanhpho');
await p.click('.panel[data-id=table] [data-d=addCol]');
await p.waitForTimeout(150);
await p.fill('.panel[data-id=table] tbody tr:nth-child(1) [data-cf=name]', 'idTinh');
await p.click('.panel[data-id=table] [data-d=indexMenu]');
await p.click('.menu .menu__item:has-text("PRIMARY")');
await p.waitForTimeout(150);
await p.click('.panel[data-id=table] tbody tr:nth-child(1) .defbtn');
await p.click('.pop input[value=auto]');
await p.click('.pop [data-ok]');
await p.click('.panel[data-id=table] [data-d=addCol]');
await p.waitForTimeout(150);
await p.fill('.panel[data-id=table] tbody tr:nth-child(2) [data-cf=name]', 'tenTinh');
await p.click('.panel[data-id=table] .designer__subtabs [data-sub=code]');
await p.waitForTimeout(150);
await p.screenshot({ path: out + '/d-designer-new.png' });
await p.click('.panel[data-id=table] .designer__foot [data-d=save]');
await p.waitForTimeout(400);
const tt = await p.evaluate(() => { const t = SOL.app.engine.cat.findDb('mymusic').tables.tinhthanhpho; return t && { cols: t.columns.map(c => c.name + ':' + c.autoIncrement), ix: t.indexes.map(i => i.kind) }; });
ok(tt && tt.cols[0] === 'idTinh:true' && tt.ix[0] === 'PRIMARY', 'designer creates table with PK + AUTO_INCREMENT', JSON.stringify(tt));

// designer: add FK quanhuyen -> tinhthanhpho via SQL then via designer FK tab on new table
await p.evaluate(() => SOL.app.actions.createTable());
await p.waitForTimeout(300);
await p.fill('.panel[data-id=table] [data-f=name]', 'quanhuyen');
for (const n of ['idQuanhuyen', 'tenQuanhuyen', 'idTinh']) { await p.click('.panel[data-id=table] [data-d=addCol]'); await p.waitForTimeout(80); }
await p.fill('.panel[data-id=table] tbody tr:nth-child(1) [data-cf=name]', 'idQuanhuyen');
await p.fill('.panel[data-id=table] tbody tr:nth-child(2) [data-cf=name]', 'tenQuanhuyen');
await p.fill('.panel[data-id=table] tbody tr:nth-child(3) [data-cf=name]', 'idTinh');
await p.selectOption('.panel[data-id=table] tbody tr:nth-child(3) [data-cf=type]', 'INT');
await p.click('.panel[data-id=table] tbody tr:nth-child(1) td.idx');
await p.click('.panel[data-id=table] [data-d=indexMenu]');
await p.click('.menu .menu__item:has-text("PRIMARY")');
await p.click('.panel[data-id=table] tbody tr:nth-child(3) td.idx');
await p.click('.panel[data-id=table] .designer__subtabs [data-sub=fks]');
await p.click('.panel[data-id=table] [data-d=addFk]');
await p.waitForTimeout(150);
await p.selectOption('.panel[data-id=table] .frow [data-fkf=refTable]', 'tinhthanhpho');
await p.waitForTimeout(100);
await p.screenshot({ path: out + '/e-fk-tab.png' });
await p.click('.panel[data-id=table] .designer__foot [data-d=save]');
await p.waitForTimeout(400);
const qh = await p.evaluate(() => { const t = SOL.app.engine.cat.findDb('mymusic').tables.quanhuyen; return t && t.fks.map(f => f.columns + '->' + f.refTable + '.' + f.refColumns + ' ' + f.onDelete); });
ok(qh && qh[0] === 'idTinh->tinhthanhpho.idTinh NO ACTION', 'designer adds foreign key with NO ACTION', JSON.stringify(qh));
ok((await logText()).includes('CONSTRAINT `FK_quanhuyen_tinhthanhpho` FOREIGN KEY (`idTinh`) REFERENCES `tinhthanhpho` (`idTinh`) ON UPDATE NO ACTION ON DELETE NO ACTION'), 'FK SQL logged');

// alter existing: rename column + add unique on 2 columns
await p.click('.tree__item[data-table=quanhuyen]');
await p.waitForTimeout(300);
await p.click('.tab[data-id=table]');
await p.waitForTimeout(200);
await p.click('.panel[data-id=table] tbody tr:nth-child(2) td.idx');
await p.click('.panel[data-id=table] tbody tr:nth-child(3) td.idx', { modifiers: ['Control'] });
await p.click('.panel[data-id=table] [data-d=indexMenu]');
await p.click('.menu .menu__item:has-text("UNIQUE")');
await p.fill('.panel[data-id=table] tbody tr:nth-child(2) [data-cf=name]', 'tenQH');
await p.click('.panel[data-id=table] .designer__foot [data-d=save]');
await p.waitForTimeout(400);
const qh2 = await p.evaluate(() => { const t = SOL.app.engine.cat.findDb('mymusic').tables.quanhuyen; return t.columns.map(c => c.name).join(',') + ' | ' + t.indexes.map(i => i.kind + '(' + i.columns + ')').join(' '); });
ok(/tenQH/.test(qh2) && /UNIQUE\(tenQH,idTinh\)/.test(qh2), 'ALTER: rename column and composite UNIQUE', qh2);

// export to new query tab
await p.evaluate(() => { SOL.app.selectDb('mymusic'); });
await p.waitForTimeout(200);
await p.evaluate(() => SOL.app.actions.exportSql());
await p.waitForTimeout(250);
await p.screenshot({ path: out + '/f-export.png' });
await p.selectOption('.dialog select[name=out]', 'tab');
await p.click('.dialog .btn--primary');
await p.waitForTimeout(400);
const qtext = await p.evaluate(() => document.querySelector('.panel:not([hidden]) .editor__input').value);
ok(/DROP DATABASE IF EXISTS `mymusic`/.test(qtext) && qtext.indexOf('`nhacsi`') < qtext.indexOf('CREATE TABLE IF NOT EXISTS `bannhac`'), 'export to query tab, parents first');
// restore: run it
await p.keyboard.press('F9');
await p.waitForTimeout(600);
ok(await p.locator('.modal').count() === 0, 'restore script runs without error');
ok(await rows('mymusic', 'nhacsi') === 7, 'restored data');

// autocomplete
await p.click('.tab[data-id=q1]');
await p.waitForTimeout(200);
await p.fill('.panel[data-id=q1] .editor__input', '');
await p.click('.panel[data-id=q1] .editor__input');
await p.keyboard.type('SELECT bannhac.');
await p.waitForTimeout(200);
const ac = await p.evaluate(() => [...document.querySelectorAll('.ac__item')].map(x => x.textContent));
ok(ac.some(t => t.trim().startsWith('tenBannhac')), 'typing "bannhac." lists columns', JSON.stringify(ac));
await p.screenshot({ path: out + '/g-autocomplete.png' });
await p.keyboard.press('ArrowDown');
await p.keyboard.press('Enter');
await p.keyboard.type(' FROM bannhac;');
const ed = await p.evaluate(() => document.querySelector('.panel[data-id=q1] .editor__input').value);
ok(ed === 'SELECT bannhac.tenBannhac FROM bannhac;', 'accepting a suggestion inserts it', ed);
await p.keyboard.press('F9');
await p.waitForTimeout(400);
ok(await p.locator('.panel[data-id=q1] .rtab').count() === 1, 'result tab shown');
// GROUP BY friendly error
await p.fill('.panel[data-id=q1] .editor__input', 'SELECT COUNT(*) FROM bannhac GROUP BY idNhacsi;');
await p.keyboard.press('F9');
await p.waitForTimeout(300);
ok((await p.locator('.dialog h2').textContent()) === 'SQL Error (1235)', 'GROUP BY gives friendly 1235');
await p.keyboard.press('Escape');
// persistence: reload keeps data
await p.waitForTimeout(500);
await p.reload();
await p.waitForTimeout(300);
await p.waitForTimeout(400);
ok(await p.locator('.session').count() === 0, 'returning visit opens straight into the app');
ok(await p.evaluate(() => !!SOL.app.engine.cat.findDb('mymusic') && !!SOL.app.engine.cat.findDb('mymusic').tables.quanhuyen), 'work survives reload');
// two tabs: the second tab's save must not silently wipe the first tab's work
{
  const p2 = await ctx.newPage();
  p2.on('pageerror', e => errs.push('tab2 ' + e.message));
  await p2.goto(url); await p2.waitForTimeout(500);
  await p.evaluate(() => { SOL.app.run("CREATE DATABASE tab_a;"); SOL.store.flush(); });
  await p2.waitForTimeout(300);
  await p2.evaluate(() => { SOL.app.run("CREATE DATABASE tab_b;"); SOL.store.flush(); });
  await p2.waitForTimeout(300);
  const stored = await p.evaluate(() => localStorage.getItem('mysol.v1'));
  ok(stored.includes('tab_a') && !stored.includes('tab_b'), 'older tab does not overwrite newer save');
  ok(await p2.locator('.dialog h2').textContent() === 'My SOL changed in another tab', 'conflict dialog in the stale tab');
  await p2.click('.dialog button:has-text("Load newer work")'); await p2.waitForTimeout(600);
  ok(await p2.evaluate(() => !!SOL.app.engine.cat.findDb('tab_a')), 'stale tab reloads newer work');
  await p2.close();
}
// broken saved data: app still opens, falls back to the backup, keeps the broken copy
await p.evaluate(() => { SOL.store.freeze(); localStorage.setItem('mysol.v1', '{"rev":99,"state":{"databases":{"x":{"name":"x","tables":{"t":{"name":"t","columns":[{"name":"a"}],"rows":[[1,2]]}}}}}}'); });
await p.reload(); await p.waitForTimeout(500);
ok(await p.evaluate(() => !!SOL.app.engine.cat.findDb('mymusic') && document.querySelectorAll('.tree [role=treeitem]').length > 0), 'broken data falls back to backup and the app works');
ok(await p.evaluate(() => !!localStorage.getItem('mysol.v1.broken')), 'broken copy kept');
ok(/previous visit/.test(await p.locator('.toast').first().textContent()), 'tells the user what happened');
await p.evaluate(() => { SOL.store.freeze(); localStorage.setItem('mysol.v1', '{not json'); localStorage.removeItem('mysol.v1.backup'); });
await p.reload(); await p.waitForTimeout(500);
ok(await p.evaluate(() => document.querySelector('.session') !== null && !!SOL.app.engine), 'unreadable data with no backup starts fresh');
await p.click('[data-open]'); await p.waitForTimeout(300);
// a failed save says so in the status bar
await p.evaluate(() => { const orig = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'mysol.v1') throw new DOMException('full', 'QuotaExceededError'); return orig.call(this, k, v); }; SOL.app.run('CREATE DATABASE full_test;'); SOL.store.flush(); });
await p.waitForTimeout(200);
ok(/storage is full/.test(await p.locator('#status').textContent()), 'status bar shows a failed save', await p.locator('#status').textContent());
console.log(errs.length ? errs.join('\n') : 'no page errors');
console.log(fails ? fails + ' FAILED' : 'ALL OK');
await browser.close();
