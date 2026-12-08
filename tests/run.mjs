// Lance tous les tests sur l'app assemblée (dossier passé en argument, _site par défaut) et écrit build.json.
// Sort en erreur si un test échoue : GitHub Actions ne met alors rien en ligne.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname } from 'node:path';
import vm from 'node:vm';
import { chromium } from 'playwright';

const site = process.argv[2] || '_site';
const results = [];

// 1. Moteur de calcul, sans navigateur.
const ctx = vm.createContext({});
vm.runInContext(readFileSync('src/carnet/core.js', 'utf8') + '\n' + readFileSync('tests/core-tests.js', 'utf8') + '\nglobalThis.__r = coreTests(Core);', ctx);
results.push(...ctx.__r.map(r => ({ ...r, name: 'Moteur · ' + r.name })));

// 1 bis. Robot : notification des limites de risque (même calcul que l'app).
{
  const { riskCheck } = await import('../robot/risk.mjs');
  const C = ctx.Core || vm.runInContext('Core', ctx);
  const lot = o => Object.assign({ id: 'l' + Math.random(), ticker: 'AAA', date: '2026-10-01', price: 100, qty: 10, leverage: 5, entryFee: 0, stopCurrent: 90, events: [] }, o);
  const S = { lots: [lot(), lot({ ticker: 'BBB', qty: 5, price: 200, stopCurrent: 180 })], flows: [{ date: '2026-09-30', amount: 1000 }], snapshots: [],
    prices: { AAA: [{ date: '2026-11-05', price: 105 }], BBB: [{ date: '2026-11-05', price: 210 }] },
    settings: { startDate: '2026-09-30', initialCapital: 0, riskLim: { heat: 20, pos: 1 }, marginMin: 150 } };
  const closeOf = t => t === 'AAA' ? { date: '2026-11-06', price: 110 } : null;
  const t1 = (name, fn) => { try { const r = fn(); results.push({ name: 'Robot · ' + name, ok: r === true, msg: r === true ? '' : String(r) }); } catch (e) { results.push({ name: 'Robot · ' + name, ok: false, msg: 'erreur : ' + e.message }); } };
  let a;
  t1('limite franchie : une notification, avec la clôture du soir', () => { a = riskCheck(S, C, closeOf, '2026-11-06', null);
    return a.payload && /2 limites/.test(a.payload.title) && /350 \$/.test(a.payload.body) && S.prices.AAA.length === 1 ? true : JSON.stringify(a); });
  t1('version ntfy : pourcentages et tickers, aucun montant en dollars', () => a.payload && a.payload.nb && !/\$/.test(a.payload.nb) && /%/.test(a.payload.nb) ? true : JSON.stringify(a.payload && a.payload.nb));
  t1('limite toujours dépassée : pas de nouvelle notification', () => { const b = riskCheck(S, C, closeOf, '2026-11-09', a.state); return b.payload === null ? true : b.payload.title; });
  t1('niveau de marge sous le seuil compté, notification désactivable', () => {
    const s2 = Object.assign({}, S, { settings: Object.assign({}, S.settings, { riskLim: {}, marginMin: 300 }) });
    const c = riskCheck(s2, C, closeOf, '2026-11-06', null), d = riskCheck(Object.assign({}, s2, { settings: Object.assign({}, s2.settings, { pushRisk: false }) }), C, closeOf, '2026-11-06', null);
    return c.state.over.join() === 'level' && c.payload && !d.payload ? true : JSON.stringify([c.state, d.payload]); });
}

// 1 ter. Robot : bougies (ouverture, haut, bas) compressées puis relues à l'identique, et recalées avec les dividendes estimés.
{
  const { pack, unpack, fixBars } = await import('../robot/sma.mjs');
  const h = { bars: [['2026-11-02', 100], ['2026-11-03', 102, 101, 103.5, 100.2], ['2026-11-04', 101, 102, 102.5, 99.8]], n: 3, full: 1 };
  const u = unpack(JSON.parse(JSON.stringify(pack(h, 2)))), f = fixBars(u.bars, [['2026-11-04', 0.99, 1]]);
  const ok = u.bars[0].length === 2 && Math.abs(u.bars[1][3] - 103.5) < 0.01 && Math.abs(u.bars[2][4] - 99.8) < 0.01 && Math.abs(f[1][3] - 103.5 * 0.99) < 0.01 && f[2][3] === u.bars[2][3] && !pack(h, 0).x;
  results.push({ name: 'Robot · bougies gardées et relues sans perte', ok, msg: ok ? '' : JSON.stringify(u.bars) });
}

// 1 quater. Robot : « Stop touché » au rythme de l'unité d'entrée (J chaque soir, S fin de semaine, M fin de mois), jours fériés NYSE compris.
{
  const { hitCheck, stopDue, parisAt } = await import('../robot/hit.mjs');
  const lot = (t, stopCurrent, smas) => ({ id: t, ticker: t, qty: 1, stopCurrent, smas, events: [] });
  const S = { settings: {}, lots: [lot('AMD', 135, ['D|50']), lot('NVDA', 175, ['W|13', 'D|200']), lot('TSLA', 245, ['M|10']), lot('OK', 10, [])] };
  const px = d => t => ({ date: d, price: { AMD: 132.4, NVDA: 171.2, TSLA: 241.3, OK: 50 }[t] });
  const run = (d, n) => { const r = hitCheck(S, px(d), d, n || {}); return { r, txt: r.payloads.map(p => p.title + '\n' + p.body).join('\n\n') }; };
  const t1 = (name, fn) => { try { const r = fn(); results.push({ name: 'Robot · ' + name, ok: r === true, msg: r === true ? '' : String(r) }); } catch (e) { results.push({ name: 'Robot · ' + name, ok: false, msg: 'erreur : ' + e.message }); } };
  t1('stop touché : J à la clôture du soir, S et M en attente (un seul message), sans montant', () => { const { r, txt } = run('2026-12-08');
    return r.payloads.length === 2 && /Stop touché à la clôture · 1\nAMD J · clôture 132,40 sous 135,00\nPas encore vendu \? Ordres possibles demain dès 15:35\./.test(txt)
      && /NVDA S · 171,20 sous 175,00 · clôture hebdo ven\. 11\/12\n/.test(txt) && /TSLA M · 241,30 sous 245,00 · clôture mensuelle jeu\. 31\/12\nRien à faire ce soir/.test(txt) && !/\$|OK /.test(txt)
      && r.payloads[0].tag === 'hitnow-2026-12-08' ? true : txt; });
  t1('stop touché : la veille de la clôture hebdo, puis le vendredi (ordres lundi)', () => { const a = run('2026-12-10').txt, b = run('2026-12-11').txt;
    return /NVDA S · 171,20 sous 175,00 · clôture hebdo demain : décidez avant 21:54/.test(a) && /Stop touché à la clôture · 2\nAMD J · clôture 132,40 sous 135,00\nNVDA S · clôture hebdo 171,20 sous 175,00\nPas encore vendu \? Ordres possibles lun\. 14\/12 dès 15:35/.test(b) ? true : a + ' || ' + b; });
  t1('stop touché : Noël et Nouvel An (semaine courte, mois qui finit le 31, reprise le 4 janvier)', () => { const a = run('2026-12-24').txt, b = run('2026-12-31').txt;
    return /NVDA S · clôture hebdo/.test(a) && /lun\. 28\/12 dès 15:35/.test(a) && /TSLA M · 241,30 sous 245,00 · clôture mensuelle jeu\. 31\/12 : décidez avant 21:54/.test(a)
      && /Stop touché à la clôture · 3/.test(b) && /TSLA M · clôture mensuelle 241,30 sous 245,00/.test(b) && /lun\. 04\/01 dès 15:35/.test(b) ? true : a + ' || ' + b; });
  t1('stop touché : vendredi saint, séance courte, heure d’été décalée', () => [stopDue('W', '2027-03-22'), stopDue('M', '2027-01-25'), parisAt('2027-03-15', 575), parisAt('2026-11-27', 774)].join() === '2027-03-25,2027-01-29,14:35,18:54' ? true
    : [stopDue('W', '2027-03-22'), stopDue('M', '2027-01-25'), parisAt('2027-03-15', 575), parisAt('2026-11-27', 774)].join());
  t1('stop touché : pas deux fois le même message, désactivable, clôture d’un autre jour ignorée', () => { const n = {}; for (const k of run('2026-12-08').r.keys) n[k] = 1;
    const again = run('2026-12-09', n).r.keys.join(), off = hitCheck(Object.assign({}, S, { settings: { pushHit: false } }), px('2026-12-08'), '2026-12-08', {}).payloads.length;
    const old = hitCheck(S, px('2026-12-07'), '2026-12-08', {}).payloads.length;
    return again === 'hit|AMD|2026-12-09' && off === 0 && old === 0 ? true : [again, off, old].join(' / '); });
}

// 2. Application assemblée, dans Chromium.
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  const p = join(site, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream' }); res.end(readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  results.push({ name: 'Application · chargement sans erreur JavaScript', ok: !errors.length, msg: errors.join(' | ') });
  await page.addScriptTag({ content: readFileSync('tests/app-tests.js', 'utf8') });
  const app = await page.evaluate(() => window.__appTests());
  results.push(...app.map(r => ({ ...r, name: 'Application · ' + r.name })));
} catch (e) {
  results.push({ name: 'Application · lancement des tests', ok: false, msg: e.message });
} finally { await browser.close(); server.close(); }

// 3. Résultat.
const failed = results.filter(r => !r.ok);
for (const r of results) console.log((r.ok ? '✓ ' : '✗ ') + r.name + (r.ok ? '' : ' — ' + r.msg));
console.log(`\n${results.length - failed.length} / ${results.length} tests réussis`);
const version = (readFileSync(join(site, 'index.html'), 'utf8').match(/Carnet de positions v([\d.]+)/) || [])[1] || '?';
writeFileSync(join(site, 'build.json'), JSON.stringify({ version, date: new Date().toISOString(), passed: results.length - failed.length, total: results.length, failed: failed.map(r => r.name) }, null, 2));
process.exit(failed.length ? 1 : 0);
