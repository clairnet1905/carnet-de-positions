// Tests de l'application assemblée (index.html), exécutés dans un vrai navigateur (Chromium via Playwright sur GitHub Actions).
// Chaque test repart de données vides : rien n'est envoyé, aucune clé n'est utilisée.
window.__appTests = async function () {
  const out = [];
  const near = (a, b, eps) => Math.abs(a - b) <= (eps == null ? 1e-6 : eps);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const reset = () => {
    S = normalize(defaultState());
    S.settings.startDate = '2020-01-01'; S.settings.initialCapital = 1000; S.settings.swap = { pct: 0, triple: 5 };
    Radar.hist = {}; Radar.loaded = true; Live.prices = {}; calcDraft = null; tab = 'dash';
    if (typeof closeSheet === 'function') try { closeSheet(); } catch (e) {}
  };
  // Les n derniers jours de semaine avant aujourd'hui, du plus ancien au plus récent.
  const days = n => { const d = []; let x = addDays(todayISO(), -1); while (d.length < n) { if (wdOf(x) >= 1 && wdOf(x) <= 5) d.unshift(x); x = addDays(x, -1); } return d; };
  const lot = o => Object.assign({ id: 'l' + uid(), ticker: 'AAA', date: days(60)[0], price: 100, qty: 10, leverage: 5, entryFee: 0, estExitFee: 0,
    stopInitial: 90, stopCurrent: 90, refCapital: 1000, riskInitial: 100, riskInitialPct: 10, motif: '', note: '', planOk: null, events: [] }, o);
  const t = async (name, fn) => {
    reset();
    try { const r = await fn(); out.push({ name, ok: r === true, msg: r === true ? '' : String(r) }); }
    catch (e) { out.push({ name, ok: false, msg: 'erreur : ' + (e && e.message) }); }
  };

  await t('Tous les onglets s’affichent sans erreur', () => {
    loadDemo();
    for (const k of ['dash', 'calc', 'pos', 'radar', 'ana', 'lab', 'earn', 'set']) { tab = k; render(); if ($('#view').innerHTML.length < 100) return 'onglet vide : ' + k; }
    return true;
  });

  await t('Stops à remonter : SMA rangées de la plus haute à la plus basse', () => {
    const D = days(60);
    Radar.hist.AAA = { bars: D.map((d, i) => [d, 100 + i]) };
    S.watch = [{ id: 'w20', ticker: 'AAA', period: 20, tf: 'D', sym: '' }, { id: 'w5', ticker: 'AAA', period: 5, tf: 'D', sym: '' }];
    S.lots = [lot()]; S.prices.AAA = [{ date: D[59], price: 160 }];
    const R = stopRaises();
    if (!R.length || R[0].opts.length !== 2) return 'propositions : ' + (R[0] ? R[0].opts.length : 0);
    return R[0].opts[0].w.period === 5 && R[0].opts[0].sma > R[0].opts[1].sma ? true : 'ordre : ' + R[0].opts.map(o => o.w.period).join(',');
  });

  await t('Performance : jours sans cours complétés par le radar (position saisie après coup)', () => {
    const D = days(30);
    S.settings.startDate = addDays(D[0], -1);
    S.lots = [lot({ ticker: 'AAA', date: D[0] }), lot({ ticker: 'BBB', date: D[0] })];
    S.prices.AAA = D.map((d, i) => ({ date: d, price: 100 + i * 0.5 }));
    S.watch = [{ id: 'wb', ticker: 'BBB', period: 20, tf: 'D', sym: '' }];
    Radar.hist.BBB = { bars: D.map((d, i) => [d, 100 - i * 0.2]) };
    const P = perf();
    return P.day && P.day.from === D[28] && P.day.to === D[29] ? true : 'Jour comparé à ' + (P.day && P.day.from);
  });

  await t('Calculateur : avertissement de risque global, taille calculée sur le stop', () => {
    S.lots = [lot({ stopCurrent: 80 })]; S.prices.AAA = [{ date: days(1)[0], price: 100 }];
    S.settings.riskLim = { heat: 1, margin: null, pos: null };
    calcDraft = Object.assign(freshDraft(), { ticker: 'ZZZ', entry: '50', stop: '45', example: false }); tab = 'calc'; render();
    const want = Core.sizePosition(calcInput()).q, box = $('#calcResult');
    const warn = box.querySelector('.banner.warn');
    if (!warn || !/La taille reste calculée sur votre stop/.test(warn.textContent)) return 'avertissement absent';
    return box.querySelector('.qty-big').textContent.includes(Core.qty(want)) ? true : 'quantité affichée différente de ' + want;
  });

  await t('Risque du portefeuille : perte si tous les stops sautent', () => {
    S.lots = [lot({ stopCurrent: 90 }), lot({ ticker: 'BBB', qty: 5, price: 200, stopCurrent: 180 })];
    S.prices.AAA = [{ date: days(1)[0], price: 110 }]; S.prices.BBB = [{ date: days(1)[0], price: 210 }];
    const P = portfolioRisk();
    return near(P.heat, 10 * (110 - 90) + 5 * (210 - 180), 0.01) && P.pos === 2 ? true : 'perte ' + P.heat;
  });

  await t('Rapprochement MT5 : le swap réel est réparti et l’app retombe sur MT5', async () => {
    const D = days(20); S.settings.swap = { pct: 6, triple: 5 }; syncSwap();
    S.lots = [lot({ date: D[0] }), lot({ ticker: 'BBB', date: D[5], qty: 4, price: 50, stopCurrent: 45 })];
    S.prices.AAA = D.map(d => ({ date: d, price: 105 })); S.prices.BBB = D.map(d => ({ date: d, price: 52 }));
    const date = lastWeekday(todayISO()), bk = swapBook(date), app0 = Core.accountState(S, date, 'last').equity, mt5 = Core.roundTo(app0 - 7.5, 2);
    sheetSnap(); await wait(50);
    const f = $('#sheetForm'); f.elements.netValue.value = String(mt5); f.elements.swap.value = String(-(bk.tot + 7.5).toFixed(2)); f.elements.fixSwap.checked = true;
    $('#sheetOk').click(); await wait(300); syncSwap();
    const app1 = Core.accountState(S, date, 'last').equity;
    return near(app1, mt5, 0.02) && S.snapshots.length === 1 ? true : `app ${app1} contre MT5 ${mt5}`;
  });

  await t('Corriger une position clôturée : la vente est modifiable', async () => {
    const l = lot({ events: [{ id: 'e1', type: 'sell', date: days(5)[0], qty: 10, price: 110, fee: 0 }] }); S.lots = [l];
    sheetEdit(l); await wait(50);
    const f = $('#sheetForm'); if (!f.elements.s0_price) return 'champ de vente absent';
    f.elements.s0_price.value = '105'; $('#sheetOk').click(); await wait(300);
    return l.events[0].price === 105 && Core.lotState(l).closed ? true : 'prix ' + l.events[0].price;
  });

  await t('Alertes du radar : une alerte vue peut être supprimée', () => {
    const D = days(40); S.watch = [{ id: 'wc', ticker: 'CCC', period: 5, tf: 'D', sym: '' }];
    Radar.hist.CCC = { bars: D.map((d, i) => [d, i < 37 ? 100 : 120]) };
    const a = radarAlerts().find(x => x.lvl === 'up'); if (!a) return 'aucun croisement détecté';
    markSeen([a.key]); if (!radarAlerts().find(x => x.key === a.key).seen) return 'pas marquée vue';
    markSeen(['x:' + a.key]); return radarAlerts().some(x => x.key === a.key) ? 'toujours affichée' : true;
  });

  await t('Qualité des sorties : gain et recul maximaux en R', () => {
    const D = days(30), px = { 10: 100, 11: 105, 12: 98, 13: 110, 14: 104 };
    Radar.hist.DDD = { bars: D.map((d, i) => [d, px[i] || 100]) };
    S.watch = [{ id: 'wd', ticker: 'DDD', period: 5, tf: 'D', sym: '' }];
    const l = lot({ ticker: 'DDD', date: D[10], events: [{ id: 's', type: 'sell', date: D[14], qty: 10, price: 104, fee: 0 }] }); S.lots = [l];
    const x = exitStats(l);   // 1 R = 1 % de 1 000 $ = 10 $
    return x && !x.none && near(x.mfe, 10) && near(x.mae, -2) && near(x.R, 4) && near(x.given, 6) ? true : JSON.stringify(x && { mfe: x.mfe, mae: x.mae, R: x.R });
  });

  await t('Motif : croisement de SMA suggéré d’après le radar', () => {
    const D = days(50); Radar.hist.EEE = { bars: D.map((d, i) => [d, i === 47 ? 99 : i === 48 ? 110 : 100]) };
    S.watch = [{ id: 'we', ticker: 'EEE', period: 10, tf: 'D', sym: '' }];
    const s = motifSuggest('EEE', D[49]);
    return s && s.k === 'xsma' ? true : JSON.stringify(s);
  });

  await t('Santé des données : position sans stop et cours faux repérés', () => {
    const d = days(3)[0];
    S.lots = [lot({ stopCurrent: null }), lot({ ticker: 'FFF', events: [{ id: 's', type: 'sell', date: d, qty: 10, price: 110 }] })];
    S.prices.FFF = [{ date: d, price: 100 }];
    const H = healthChecks().map(x => x.title).join(' | ');
    return /sans stop/.test(H) && /FFF : cours du/.test(H) ? true : H;
  });

  await t('S&P 500 : rendement de SPY aux dates du compte', () => {
    const D = days(20); S.settings.startDate = addDays(D[0], -1);
    S.lots = [lot({ date: D[0] })]; S.prices.AAA = D.map((d, i) => ({ date: d, price: 100 + i }));
    const D2 = days(25); Radar.hist.SPY = { bars: D2.map((d, i) => [d, 500 * (1 + i / 100)]) };
    const P = perf(), sel = P.itd, rp = P.pts.filter(p => p.date >= sel.from && p.date <= sel.to);
    const B = benchBlock(P, sel, rp); if (!B.at) return 'pas de comparaison';
    const want = (B.at(sel.to) / B.at(sel.from) - 1) * 100, got = 500 * (1 + D2.indexOf(sel.to) / 100) / B.at(sel.from) * 100 - 100;
    return near(want, got, 1e-9) && /S&amp;P 500/.test(B.tiles) ? true : `${want} / ${got}`;
  });

  await t('Limites de risque : choix de notification enregistrés, panneau inchangé', async () => {
    S.lots = [lot({ stopCurrent: 90 })]; S.prices.AAA = [{ date: days(1)[0], price: 110 }];
    const before = portfolioRisk().heat;
    sheetRiskLim(); await wait(50);
    const f = $('#sheetForm'); if (!f.elements.pushRisk || !f.elements.riskLevel) return 'cases absentes';
    f.elements.heat.value = '5'; f.elements.pushRisk.checked = false; f.elements.riskBack.checked = true;
    $('#sheetOk').click(); await wait(300);
    const o = riskPushOpt();
    return S.settings.pushRisk === false && o.back === true && o.level === true && S.settings.riskLim.heat === 5 && near(portfolioRisk().heat, before) && near(before, 200) ? true : JSON.stringify({ p: S.settings.pushRisk, o, before });
  });

  await t('Rattrapage : perte enregistrée, valeur et performance baissent, statistiques inchangées', async () => {
    const D = days(10); S.settings.startDate = addDays(D[0], -1);
    S.lots = [lot({ date: D[0], events: [{ id: 's', type: 'sell', date: D[2], qty: 10, price: 110, fee: 0 }] })];
    const n0 = Core.tradeStats(S, planR).count, e0 = Core.accountState(S, null, 'last').equity;
    sheetCatchup(); await wait(50);
    const f = $('#sheetForm'); f.elements.date.value = D[5]; f.elements.sign.value = '-1'; f.elements.amount.value = '101,38';
    $('#sheetOk').click(); await wait(300);
    const fl = S.flows[0], e1 = Core.accountState(S, null, 'last').equity, P = perf();
    tab = 'set'; render(); const shown = /Rattrapage/.test($('#view').textContent);
    return fl && fl.kind === 'pnl' && fl.amount === -101.38 && near(e1, e0 - 101.38, 1e-6) && Core.tradeStats(S, planR).count === n0 && P.itd && P.itd.r < 0 && shown ? true : JSON.stringify({ fl, e0, e1, r: P.itd && P.itd.r, shown });
  });

  await t('Santé des données : une action hors radar peut ne plus être signalée', () => {
    S.lots = [lot({ ticker: 'WKL' }), lot({ ticker: 'NEM' })];
    const has = () => healthChecks().some(x => /absente\(s\) du radar/.test(x.title));
    if (!has()) return 'pas signalée au départ';
    S.settings.radarSkip = ['WKL', 'NEM']; tab = 'set'; render();
    return !has() && /Jamais proposées au radar : NEM, WKL/.test($('#view').textContent) ? true : 'toujours signalée';
  });

  await t('Ce soir : stop remonté en un geste, croisement d’une action non détenue proposé', async () => {
    const D = days(60);
    Radar.hist.AAA = { bars: D.map((d, i) => [d, 100 + i]) };
    Radar.hist.CCC = { bars: D.map((d, i) => [d, i < 58 ? 100 : 120]) };
    S.watch = [{ id: 'w5', ticker: 'AAA', period: 5, tf: 'D', sym: '' }, { id: 'wc', ticker: 'CCC', period: 5, tf: 'D', sym: '' }, { id: 'wa', ticker: 'AAA', period: 3, tf: 'D', sym: '' }];
    S.lots = [lot()]; S.prices.AAA = [{ date: D[59], price: 160 }];
    tab = 'dash'; render();
    const card = $('#tonight'); if (!card) return 'carte absente';
    const st = card.querySelector('[data-act="tn-stop"]'); if (!st || st.dataset.t !== 'AAA') return 'stop absent';
    if (!card.querySelector('[data-act="tn-calc"]') || card.querySelector('[data-act="tn-calc"]').closest('.tnr').textContent.indexOf('CCC') < 0) return 'croisement CCC absent';
    if (/\bAAA\b.*Calculer/.test(card.textContent.replace(/\s+/g, ' ').split('2. ')[1] || '')) return 'action détenue proposée';
    const v = +st.dataset.v; st.click(); await wait(300);
    return near(S.lots[0].stopCurrent, v) && S.lots[0].events.some(e => e.type === 'stop' && e.to === v) ? true : 'stop ' + S.lots[0].stopCurrent;
  });

  await t('Stop atteint : jugé à la clôture de l’unité d’entrée (J chaque soir, S jeudi/vendredi, M fin de mois)', async () => {
    if (!stopWindow('W', '2026-11-05') || !stopWindow('W', '2026-11-06') || stopWindow('W', '2026-11-04')) return 'fenêtre hebdo';
    if (stopWindow('M', '2026-11-06') || !stopWindow('M', '2026-11-24') || !stopWindow('M', '2026-11-30') || stopWindow('M', '2026-11-23')) return 'fenêtre mensuelle';
    if (stopDue('M', '2026-10-05') !== '2026-10-30' || stopDue('W', '2026-11-04') !== '2026-11-06') return 'clôture qui compte';
    try { localStorage.removeItem(TN_KEY); } catch (e) {}
    const d = '2026-11-06', m = '2026-11-25';
    S.lots = [lot({ ticker: 'MMM', smas: ['M|10'] }), lot({ ticker: 'DDD', smas: ['D|50'] }), lot({ ticker: 'WWW', smas: ['D|50', 'W|13'] })];
    S.prices.MMM = [{ date: d, price: 85 }]; S.prices.DDD = [{ date: d, price: 85 }]; S.prices.WWW = [{ date: '2026-11-04', price: 85 }];
    const al = alertsList().filter(x => x.hit).map(x => x.txt).join(' ');
    if (!/DDD/.test(al) || /MMM|WWW/.test(al)) return 'alertes : ' + al.replace(/<[^>]+>/g, '');
    tab = 'dash'; render();
    let card = $('#tonight'); if (!card) return 'carte absente';
    if (card.querySelectorAll('[data-act="tn-hit"]').length !== 1 || !/2 sous le stop/.test(card.textContent)) return 'Ce soir : ' + card.textContent.replace(/\s+/g, ' ').slice(0, 200);
    tab = 'pos'; render();
    if (!/sous le stop · fin /.test($('#view').textContent)) return 'ligne position MMM';
    S.prices.MMM = [{ date: m, price: 85 }]; tab = 'dash'; render(); card = $('#tonight');
    if (card.querySelectorAll('[data-act="tn-hit"]').length !== 2) return 'fin de mois : MMM absent';
    card.querySelector('[data-act="tn-hit"]').click(); await wait(100);
    return $('#tonight').querySelectorAll('[data-act="tn-hit"]').length === 1 ? true : '« Fait » sans effet';
  });

  await t('Import MT5 : vente et dividende manquants, frais et swap réels, rapprochement, forex ignoré', async () => {
    const TXT = "Rapport d'historique de trading\nCompte: 1234567 (USD, Demo-MT5, real, Hedge)\nDate: 2026.11.08 08:41\nPositions\nHeure Position Symbole Type Volume Prix S / L T / P Heure Prix Commission Echange Profit\n2026.10.01 16:35:00 8000001 AAA.NYSE buy 4 / 10 100.00 2026.10.05 16:35:00 110.00 -0.04 -0.10 40.00\nTransactions\nHeure Op\u00e9ration Symbole Type Direction Volume Prix Ordre Commission Frais Echange Profit Solde Commentaire\n2026.10.01 16:35:00 9000001 AAA.NYSE buy in 10 100.00 8000001 -0.02 0.00 0.00 0.00 999.98\n2026.10.02 00:20:00 9000002 dividend in 0 0.00 0.00 0.00 0.00 1.50 1 001.48 Dividend 8000001 AAA.NYSE\n2026.10.05 16:35:00 9000003 AAA.NYSE sell out 4 110.00 8000002 -0.02 0.00 -0.10 40.00 1 041.36\n2026.10.06 10:00:00 9000004 EURUSD sell in 0.01 1.15000 8000003 0.00 0.00 0.00 0.00 1 041.36\n2026.10.06 18:00:00 9000005 EURUSD buy out 0.01 1.14000 8000004 0.00 0.00 0.10 10.00 1 051.46 [tp 1.14000]\n2026.10.07 14:52:22 9000006 balance 0.00 0.00 0.00 0.15 1 051.61 SWAP adjustment\n-0.04 0.00 0.00 50.15 1 051.61\nPositions ouvertes\nHeure Position Symbole Type Volume Prix S / L T / P Prix du march\u00e9 Echange Profit Commentaire\n2026.10.01 16:35:00 8000001 AAA.NYSE buy 6 100.00 105.00 -0.30 30.00\nSolde: 1 051.61 Marge libre: 961.61\nFacilit\u00e9s de cr\u00e9dit : 0.00 Marge: 120.00\nP/L flottant: 29.70 Niveau de la marge: 901.34%\nAction: 1 081.31";
    S.lots = [lot({ id: 'm1', ticker: 'AAA', date: '2026-10-01', price: 100, qty: 10, entryFee: 0, stopInitial: 90, stopCurrent: 90 })];
    sheetMt5(); $('#f-paste').value = TXT; $('#sheetOk').click(); await wait(300);
    const box = $('#mt5Diff'); if (!box) return 'écran de comparaison absent : ' + $('#sheetErr').textContent;
    const tx = box.textContent.replace(/\s+/g, ' ');
    if (!/Ventes absentes/.test(tx) || !/Dividendes/.test(tx) || !/Swap réel/.test(tx) || !/EURUSD/.test(tx)) return 'comparaison : ' + tx.slice(0, 300);
    if (/Positions ouvertes · [1-9]/.test(tx)) return 'quantité ouverte signalée à tort : ' + tx;
    const n = box.querySelectorAll('input[name="mt5i"]:checked').length;
    $('#sheetOk').click(); await wait(300);
    const L = S.lots[0], sell = L.events.find(e => e.type === 'sell'), div = L.events.find(e => e.type === 'dividend'), fund = L.events.filter(e => e.type === 'funding').reduce((a, e) => a + e.amount, 0);
    if (!sell || sell.qty !== 4 || sell.price !== 110 || !near(sell.fee, 0.02)) return 'vente ' + JSON.stringify(sell);
    if (!div || div.amount !== 1.5 || !near(L.entryFee, 0.02) || !near(fund, 0.4)) return 'dividende/frais/swap ' + JSON.stringify([div, L.entryFee, fund]);
    if (!S.flows.some(f => f.kind === 'pnl' && f.amount === 0.15) || !S.snapshots.some(x => x.netValue === 1081.31 && x.marginUsed === 120)) return 'opération ou rapprochement';
    if (!S.settings.mt5 || S.settings.mt5.upTo !== '2026-10-07' || n !== 6) return 'suivi ' + JSON.stringify(S.settings.mt5) + ' lignes ' + n;
    sheetMt5(); $('#f-paste').value = TXT; $('#sheetOk').click(); await wait(300);
    const again = $('#mt5Diff').querySelectorAll('input[name="mt5i"]').length; closeSheet();
    return again === 1 ? true : 'réimport : ' + again + ' ligne(s) proposée(s) au lieu du seul rapprochement';
  });

  await t('Import MT5 : swap réel d’un trade clôturé repris de la vente, rattrapage du solde au choix', async () => {
    const TXT = "Rapport d'historique de trading\nCompte: 1234567 (USD, Demo-MT5, real, Hedge)\nDate: 2026.11.08 08:41\nPositions\nHeure Position Symbole Type Volume Prix S / L T / P Heure Prix Commission Echange Profit\n2026.10.01 16:35:00 8000001 AAA.NYSE buy 4 / 10 100.00 2026.10.05 16:35:00 110.00 -0.04 -0.10 40.00\nTransactions\nHeure Op\u00e9ration Symbole Type Direction Volume Prix Ordre Commission Frais Echange Profit Solde Commentaire\n2026.10.01 16:35:00 9000001 AAA.NYSE buy in 10 100.00 8000001 -0.02 0.00 0.00 0.00 999.98\n2026.10.02 00:20:00 9000002 dividend in 0 0.00 0.00 0.00 0.00 1.50 1 001.48 Dividend 8000001 AAA.NYSE\n2026.10.05 16:35:00 9000003 AAA.NYSE sell out 4 110.00 8000002 -0.02 0.00 -0.10 40.00 1 041.36\n2026.10.05 18:00:00 9000010 BBB.NAS sell out 2 50.00 8000011 -0.02 0.00 -0.30 4.00 1 045.04\n2026.10.06 10:00:00 9000004 EURUSD sell in 0.01 1.15000 8000003 0.00 0.00 0.00 0.00 1 045.04\n2026.10.06 18:00:00 9000005 EURUSD buy out 0.01 1.14000 8000004 0.00 0.00 0.10 10.00 1 055.14 [tp 1.14000]\n2026.10.07 14:52:22 9000006 balance 0.00 0.00 0.00 0.15 1 055.29 SWAP adjustment\n-0.04 0.00 0.00 50.15 1 051.61\nPositions ouvertes\nHeure Position Symbole Type Volume Prix S / L T / P Prix du march\u00e9 Echange Profit Commentaire\n2026.10.01 16:35:00 8000001 AAA.NYSE buy 6 100.00 105.00 -0.30 30.00\nSolde: 1 055.29 Marge libre: 961.61\nFacilit\u00e9s de cr\u00e9dit : 0.00 Marge: 120.00\nP/L flottant: 29.70 Niveau de la marge: 901.34%\nAction: 1 084.99";
    S.lots = [lot({ id: 'm1', ticker: 'AAA', date: '2026-10-01', price: 100, qty: 10, entryFee: 0.02 }),
      lot({ id: 'm2', ticker: 'BBB', date: '2026-09-28', price: 48, qty: 2, entryFee: 0, events: [{ id: 'sb', type: 'sell', date: '2026-10-05', qty: 2, price: 50, fee: 0.02 }] })];
    S.lots[0].events.push({ id: 'sa', type: 'sell', date: '2026-10-05', qty: 4, price: 110, fee: 0.02 }, { id: 'da', type: 'dividend', date: '2026-10-02', amount: 1.5 });
    sheetMt5(); $('#f-paste').value = TXT; $('#sheetOk').click(); await wait(300);
    const box = $('#mt5Diff'); if (!box) return 'écran absent : ' + $('#sheetErr').textContent;
    if (!/1 trade\(s\) clôturé\(s\).*BBB/.test(box.textContent)) return 'swap du trade clôturé absent : ' + box.textContent.replace(/\s+/g, ' ').slice(0, 400);
    const g = $('#sheetForm').elements.mt5gap; if (!g) return 'pas de proposition de rattrapage';
    g.checked = true; g.dispatchEvent(new Event('input', { bubbles: true })); await wait(50);
    $('#sheetOk').click(); await wait(300);
    const fb = S.lots[1].events.filter(e => e.type === 'funding'), fl = S.flows.find(f => f.kind === 'pnl' && /Alignement/.test(f.note || ''));
    if (fb.length !== 1 || !near(fb[0].amount, 0.3) || fb[0].date !== '2026-10-05') return 'swap BBB ' + JSON.stringify(fb);
    if (!fl) return 'rattrapage absent';
    const A = mt5AppAcct(JSON.parse(JSON.stringify({ lots: S.lots, flows: S.flows, snapshots: S.snapshots, prices: S.prices, settings: S.settings })), mt5SnapDate(Core.parseMt5(TXT)), Core.parseMt5(TXT));
    return Math.abs(A.bal - 1055.29) < 0.006 && near(fl.amount, 10.1, 0.006) ? true : 'solde après ' + A.bal + ' rattrapage ' + fl.amount;
  });

  await t('Radar allégé : « À traiter » par défaut, baisses non détenues repliées, une ligne par action, par paquets de 30', async () => {
    const D = days(60);
    try { localStorage.removeItem(SEEN_KEY); } catch (e) {}
    Radar.hist.AAA = { bars: D.map((d, i) => [d, i < 58 ? 120 + i : 100]) };
    Radar.hist.BBB = { bars: D.map((d, i) => [d, i < 58 ? 100 : 120]) };
    Radar.hist.CCC = { bars: D.map((d, i) => [d, i < 58 ? 120 + i : 100]) };
    S.watch = [{ id: 'wa', ticker: 'AAA', period: 5, tf: 'D', sym: '' }, { id: 'wb', ticker: 'BBB', period: 5, tf: 'D', sym: '' }, { id: 'wc', ticker: 'CCC', period: 5, tf: 'D', sym: '' }];
    for (let k = 0; k < 35; k++) { const t = 'Z' + String(k).padStart(2, '0'); Radar.hist[t] = { bars: D.map((d, i) => [d, 100 + i]) }; S.watch.push({ id: 'z' + k, ticker: t, period: 5, tf: 'D', sym: '' }); }
    S.lots = [lot({ ticker: 'AAA', price: 110, stopInitial: 90, stopCurrent: 90 })]; S.prices.AAA = [{ date: D[59], price: 100 }];
    radarFilter = 'todo'; radarQuery = ''; tab = 'radar'; render(); await wait(50);
    const v = $('#rlist'); if (!v || !v.querySelector('.todo')) return 'vue À traiter absente';
    const tx = v.textContent.replace(/\s+/g, ' ');
    if (!/Vos positions · 1.*AAA/.test(tx) || !/Hausses à étudier · 1.*BBB/.test(tx) || !/Baisses sur actions non détenues · 1/.test(tx)) return 'sections : ' + tx.slice(0, 300);
    const dn = v.querySelector('details[data-lazy="downs"]'); if (dn.querySelector('.lazy').innerHTML) return 'baisses non repliées';
    dn.open = true; await wait(50); if (!/CCC/.test(dn.textContent)) return 'contenu des baisses non chargé à l’ouverture';
    $('[data-act="radar-seen-downs"]').click(); await wait(50);
    if (/Baisses sur actions non détenues/.test($('#rlist').textContent)) return 'baisses non marquées vues';
    $('[data-act="radar-filter"][data-f="all"]').click(); await wait(50);
    const rows = $('#rlist').querySelectorAll('details.rmini'); if (rows.length !== 30) return 'Toutes : ' + rows.length + ' lignes';
    if (rows[0].querySelector('.lazy').innerHTML) return 'carte construite avant ouverture';
    rows[0].open = true; await wait(50); if (!rows[0].querySelector('.rrow')) return 'carte non construite à l’ouverture';
    $('[data-act="radar-more"]').click(); await wait(50);
    if ($('#rlist').querySelectorAll('details.rmini').length !== 38) return 'Afficher plus : ' + $('#rlist').querySelectorAll('details.rmini').length;
    const q = $('#radar-q'); q.value = 'bbb'; q.dispatchEvent(new Event('input', { bubbles: true })); await wait(50);
    const n = $('#rlist').querySelectorAll('details.rmini').length; radarQuery = ''; radarFilter = 'todo';
    return n === 1 ? true : 'recherche : ' + n;
  });

  await t('Positions compactes : une ligne par action triée par distance au stop, carte construite à l’ouverture, une seule ouverte', async () => {
    const D = days(5);
    S.lots = [lot({ id: 'p1', ticker: 'AAA', price: 100, stopCurrent: 90 }), lot({ id: 'p2', ticker: 'BBB', price: 100, stopCurrent: 105 }), lot({ id: 'p3', ticker: 'CCC', price: 100, stopCurrent: 98 })];
    S.prices.AAA = [{ date: D[4], price: 120 }]; S.prices.BBB = [{ date: D[4], price: 130 }]; S.prices.CCC = [{ date: D[4], price: 99 }];
    posFilter = 'all'; posSort = 'risk'; tab = 'pos'; render(); await wait(50);
    const rows = [...document.querySelectorAll('details.pmini')];
    if (rows.length !== 3 || document.querySelector('.pcard')) return 'lignes ' + rows.length + (document.querySelector('.pcard') ? ' (carte déjà construite)' : '');
    if (rows[0].querySelector('.tk').textContent !== 'CCC' || rows.map(r => r.querySelector('.tk').textContent).join(',') !== 'CCC,BBB,AAA' || !rows[1].querySelector('.pill.win')) return 'tri ou « sans risque » : ' + rows.map(r => r.querySelector('.tk').textContent).join(',');
    rows[0].open = true; await wait(50); if (!rows[0].querySelector('.pcard')) return 'carte non construite';
    rows[1].open = true; await wait(50); if (rows[0].open) return 'deux cartes ouvertes';
    $('[data-act="pfilter"][data-f="safe"]').click(); await wait(50);
    if (document.querySelectorAll('details.pmini').length !== 1) return 'filtre sans risque';
    $('[data-act="pfilter"][data-f="all"]').click(); await wait(50);
    tab = 'dash'; render(); const ob = document.createElement('button'); ob.dataset.act = 'open-lot'; ob.dataset.lot = 'p1'; document.body.appendChild(ob); ob.click(); ob.remove(); await wait(100);
    const o = document.querySelector('details.pmini[open]');
    return o && o.querySelector('.tk').textContent === 'AAA' && o.querySelector('.pcard') ? true : 'Voir une position depuis une alerte';
  });

  await t('Passe visuelle : valeur puis Ce soir sur le bord, onglet Analyse, Réglages en Compte et Configuration', async () => {
    S.lots = [lot()]; S.prices.AAA = [{ date: days(2)[1], price: 105 }]; tab = 'dash'; render();
    const v = $('#view'), hero = v.querySelector('.hero-card'), tn = v.querySelector('#tonight');
    if (!hero || !tn || !(hero.compareDocumentPosition(tn) & Node.DOCUMENT_POSITION_FOLLOWING)) return 'valeur nette pas en tête';
    if (/Ce qui marche pour vous|Qualité des sorties/.test(v.textContent)) return 'statistiques encore sur le bord';
    if (!$('#tab-ana')) return 'onglet Analyse absent';
    $('#tab-ana').click(); await wait(50);
    if (!/Performance/.test($('#view').textContent) || !/Positions clôturées/.test($('#view').textContent)) return 'Analyse incomplète';
    tab = 'set'; setPart = 'acct'; render();
    if (!$('#setForm') || /Synchronisation et sauvegarde|Sauvegarde et données/.test($('#view').textContent)) return 'partie Compte';
    $('[data-act="set-part"][data-f="conf"]').click(); await wait(50);
    const ok = !$('#setForm') && /Synchronisation et sauvegarde|Sauvegarde et données/.test($('#view').textContent);
    setPart = 'acct'; return ok ? true : 'partie Configuration';
  });

  await t('ntfy : nom proposé, refus d’un nom trop court, canal enregistré et activé', async () => {
    tab = 'set'; setPart = 'conf'; render();
    if (!$('#ntfy')) { setPart = 'acct'; return 'carte ntfy absente'; }
    $('#ntfy-topic').value = 'court'; $('[data-act="ntfy-save"]').click(); await wait(50);
    if (S.settings.ntfy) { setPart = 'acct'; return 'nom trop court accepté'; }
    $('[data-act="ntfy-gen"]').click(); const v = $('#ntfy-topic').value;
    $('[data-act="ntfy-save"]').click(); await wait(100);
    const ok = /^carnet-[a-z0-9]{9}$/.test(v) && S.settings.ntfy && S.settings.ntfy.topic === v && S.settings.ntfy.on === true && $('[data-act="ntfy-on"]');
    setPart = 'acct'; return ok ? true : 'enregistrement ' + JSON.stringify(S.settings.ntfy);
  });

  await t('Dividendes à venir dans Ce soir et sur la position, actualités du robot dans la carte, contrôle des cours MT5', async () => {
    const keep = Radar.robot, td = todayISO();
    Radar.robot = { divcal: [{ t: 'AAA', ex: addDays(td, 2), amt: 0.5, pay: addDays(td, 20) }], news: { AAA: [{ t: 'Titre Reuters', s: 'Reuters', u: 'https://example.com/a', d: Date.now() - 3600e3 }, { t: 'Titre blog', s: 'Blog', u: 'https://example.com/b', d: Date.now() }] } };
    S.lots = [lot({ id: 'n1' })]; S.prices.AAA = [{ date: days(2)[1], price: 105 }];
    tab = 'dash'; render();
    const tn = $('#tonight') ? $('#tonight').textContent.replace(/\s+/g, ' ') : '';
    if (!/Dividendes d’ici 10 jours : AAA .* \+5,00/.test(tn)) { Radar.robot = keep; return 'Ce soir : ' + tn.slice(-300); }
    posFilter = 'all'; tab = 'pos'; render();
    const row = document.querySelector('details.pmini'); if (!/div\. /.test(row.textContent)) { Radar.robot = keep; return 'étiquette div. absente'; }
    row.open = true; await wait(50);
    const nl = row.querySelector('.newsl'), links = nl ? [...nl.querySelectorAll('a.newsi')] : [];
    const ok = links.length === 2 && links[0].href === 'https://example.com/b' && links[0].target === '_blank' && /Dividende : détachement/.test(row.textContent);
    Radar.robot = keep;
    if (!ok) return 'actualités ' + links.length;
    const rep = { acct: '1', gen: null, from: '2026-10-01', to: '2026-10-07', deals: [], ops: [], sum: {}, open: [{ date: '2026-10-01', time: '', pos: '9', sym: 'AAA.NYSE', type: 'buy', vol: 10, price: 100, mkt: 110, swap: 0, profit: 100 }] };
    S.prices.AAA = [{ date: '2026-10-07', price: 100 }];
    const d = mt5Diff(rep, '2026-10-01'), px = d.out.find(x => x.g === 'px');
    if (!px || px.on) return 'contrôle des cours absent ou coché d’office';
    const st = JSON.parse(JSON.stringify({ prices: S.prices })); px.fix(st);
    return st.prices.AAA.some(x => x.price === 110 && x.src === 'mt5') ? true : 'cours MT5 non repris';
  });

  await t('Actualités en français : titre traduit, anglais dessous, résumé traduit', async () => {
    const keep = Radar.robot, keepL = newsLive.ZZZ;
    Radar.robot = { news: { ZZZ: [{ t: 'Shares fall as clients delay projects', f: 'L’action recule, les clients repoussent leurs projets', s: 'Reuters', u: 'https://example.com/r', d: Date.now() - 7200e3 }] } };
    newsLive.ZZZ = { at: Date.now(), items: [{ t: 'Three takeaways from the call', s: 'Yahoo', u: 'https://example.com/y', d: Date.now(), x: 'Management kept its targets. Big deals slow next quarter.' }] };
    trCache['Three takeaways from the call'] = 'Trois points à retenir de la conférence';
    trCache['Management kept its targets. Big deals slow next quarter.'] = 'La direction maintient ses objectifs. Les grands contrats ralentissent.';
    const box = document.createElement('div'); box.innerHTML = newsHTML('ZZZ');
    Radar.robot = keep; if (keepL) newsLive.ZZZ = keepL; else delete newsLive.ZZZ;
    const a = [...box.querySelectorAll('a.newsi')], txt = box.textContent;
    if (a.length !== 2) return 'liens ' + a.length;
    const ok = /Trois points à retenir/.test(a[0].textContent) && /Résumé : La direction maintient/.test(a[0].textContent) && a[0].querySelector('.news-en').textContent === 'Three takeaways from the call'
      && /L’action recule/.test(a[1].textContent) && /Shares fall/.test(a[1].querySelector('.news-en').textContent) && /Traduction automatique/.test(txt)
      && isQuotePage('ACN Nov 2026 257.500 call (ACN261106C00257500) stock price, news, quote and history') && isQuotePage('Accenture PLC Cl A ACN (Chile: Santiago)') && !isQuotePage('Starbucks to cut 900 jobs | Reuters')
      && cutSum('Short') === '' && cutSum('One. Two. Three.'.repeat(1) + ' Padding text here.') === 'One. Two.';
    return ok ? true : txt.slice(0, 300);
  });

  await t('Journal des clôturées : par période, rangé par date de clôture, analyse visible', async () => {
    const td = todayISO(), mon = addDays(td, -((wdOf(td) + 6) % 7)), sell = d => [{ id: 's' + d, type: 'sell', date: d, qty: 10, price: 110, fee: 0 }];
    S.lots = [lot({ ticker: 'WK1', date: addDays(mon, -30), note: 'Clôture au-dessus de la SMA 50 hebdo', events: sell(mon) }),
      lot({ ticker: 'WK2', date: addDays(mon, -40), events: sell(td) }),
      lot({ ticker: 'OLD', date: addDays(mon, -90), events: sell(addDays(mon, -3)) }),
      lot({ ticker: 'OPN', date: addDays(mon, -5) })];
    journalFilter = 'closed'; tab = 'pos';
    const tks = () => [...document.querySelectorAll('#view details.lot .tk')].map(e => e.textContent).filter(t => t !== 'OPN' || true);
    jPeriod = 'w0'; render(); const a = tks(), txt = document.querySelector('#view').textContent;
    jPeriod = 'w1'; render(); const b = tks();
    jPeriod = 'all'; render(); const c = tks(), months = document.querySelectorAll('.jmonth').length;
    jPeriod = 'w0';
    const ok = a.join() === (td === mon ? 'WK1,WK2'.split(',').sort().join() === a.slice().sort().join() ? a.join() : 'x' : 'WK2,WK1') && b.join() === 'OLD' && c.length === 3 && !c.includes('OPN') && months >= 1
      && /Analyse : Clôture au-dessus de la SMA 50 hebdo/.test(txt) && /2 trades · 2 gagnants, 0 perdant/.test(txt);
    return ok ? true : JSON.stringify({ a, b, c, months, s: (txt.match(/Cette semaine[^·]*·[^·]*·[^·]*/) || [''])[0] });
  });

  await t('Graphique : une unité par onglet (bougies et SMA de l’unité seulement), stop, entrée et ventes', async () => {
    const D = days(400);
    const u = unpackHist({ s: D[0], o: D.map((d, i) => i ? Core.days(D[i - 1], d) : 0), c: D.map((d, i) => 100 + i), n: 400, x: D.slice(-70).flatMap(() => [-50, 120, -130]), xn: 70 });
    if (u.ohlc !== 70 || u.bars[399].length !== 5) return 'décodage bougies ' + u.ohlc;
    Radar.hist.AAA = u;
    S.watch = [{ id: 'wd', ticker: 'AAA', period: 5, tf: 'D', sym: '' }, { id: 'ww', ticker: 'AAA', period: 10, tf: 'W', sym: '' }, { id: 'wm', ticker: 'AAA', period: 3, tf: 'M', sym: '' }];
    S.lots = [lot({ date: D[340], price: 440, smas: ['W|10'], events: [{ id: 'st', type: 'stop', date: D[360], from: 90, to: 450 }, { id: 's', type: 'sell', date: D[370], qty: 4, price: 470, fee: 0 }] })];
    sheetChart('AAA'); await wait(30);
    if (chartSt.tf !== 'W') { closeSheet(); return 'onglet par défaut ' + chartSt.tf + ' (attendu : unité de la SMA d’entrée)'; }
    const lg = () => $('.chlg').textContent, nR = () => $('#chSvg').querySelectorAll('g rect').length;
    const w1 = lg(); if (!/SMA S10/.test(w1) || /SMA J5|SMA M3/.test(w1)) { closeSheet(); return 'hebdo : ' + w1; }
    if (!$('#chSvg .stp') || !$('#chSvg .m-in') || !$('#chSvg .m-out') || !$('#chSvg rect.tg-stop') || !$('#chSvg rect.tg-in')) { closeSheet(); return 'stop / entrée / ventes manquants'; }
    $('[data-act="ch-tf"][data-tf="D"]').click(); await wait(30);
    const d1 = lg(); if (!/SMA J5/.test(d1) || /SMA S10|SMA M3/.test(d1) || nR() !== 66) { closeSheet(); return 'journalier : ' + d1 + ' / ' + nR(); }
    $('[data-act="ch-range"][data-n="22"]').click(); await wait(30);
    if (nR() !== 22) { closeSheet(); return '1 M : ' + nR(); }
    $('[data-act="ch-tf"][data-tf="M"]').click(); await wait(30);
    const m1 = lg(), months = new Set(D.map(d => d.slice(0, 7))).size;
    if (!/SMA M3/.test(m1) || /SMA J5|SMA S10/.test(m1) || nR() !== Math.min(24, months)) { closeSheet(); return 'mensuel : ' + m1 + ' / ' + nR() + ' sur ' + months; }
    const ok = /reconstruites/.test($('#chWrap').textContent) && /au-dessus du stop|sous le stop/.test($('.chh').textContent);
    closeSheet();
    return ok ? true : 'mention bougies reconstruites ou distance au stop absente';
  });

  await t('S&P en Jour : cours en direct de SPY avant le robot, « — » sans cours, dernière clôture pour le mois', async () => {
    const D = days(30), last = D[29], today = nextWeekday(last), keep = Live.prices, pr = perfRange;
    Radar.hist.SPY = { bars: D.map((d, i) => [d, 500 + i]), n: 30, full: 1, last, ls: last, adj: 'splits' };
    const sel = { from: last, to: today, r: 0.5 }, pts = [{ date: last, index: 1, r: null }, { date: today, index: 1.005, r: 0.005 }], P = { pts, itd: null };
    const txt = () => { const m = document.createElement('div'); m.innerHTML = benchBlock(P, sel, pts).tiles; return m.textContent.replace(/\s+/g, ' '); };
    try {
      perfRange = 'day'; Live.prices = {};
      const a = txt(); if (!/S&P 500—/.test(a) || /0,00 %/.test(a) || !/ce soir/.test(a)) return 'sans cours : ' + a;
      Live.prices = { SPY: { date: today, price: 529 * 1.01, at: Date.now(), live: true } };
      const b = txt(); if (!/S&P 500\+1,00 %/.test(b) || !/direct/.test(b)) return 'direct : ' + b;
      perfRange = 'month'; Live.prices = {};
      const c = txt(); if (/S&P 500—/.test(c) || !/clôture du/.test(c)) return 'mois : ' + c;
      perfRange = 'day';
      { // jour sans séance (week-end, férié) juste après la dernière clôture : elle fait foi ; un jour de séance sans clôture : rien
        const keepH = Radar.hist.SPY; Radar.hist.SPY = { bars: [['2026-11-05', 500], ['2026-11-06', 510]], n: 2, full: 1, last: '2026-11-06', ls: '2026-11-06', adj: 'splits' };
        const at = spyAt(), ok = at('2026-11-08') === 510 && at('2026-11-07') === 510 && at('2026-11-09') == null;
        Radar.hist.SPY = keepH; if (!ok) return 'jour sans séance : ' + [at('2026-11-07'), at('2026-11-08'), at('2026-11-09')];
      }
      Radar.hist.SPY.bars.push([today, 529 * 1.02]); Radar.hist.SPY.last = today;
      const d = txt(); if (!/S&P 500\+2,00 %/.test(d) || !/clôture officielle/.test(d)) return 'après robot : ' + d;
      return true;
    } finally { Live.prices = keep; perfRange = pr; delete Radar.hist.SPY; }
  });

  await t('Horloge de New York : séance, avant l’ouverture, week-end, férié, séance courte, décalage d’heure d’été', async () => {
    const c = (d, h, m) => nyClock(nyToMs(d, h * 60 + m)), bad = [];
    const chk = (k, x, st, re) => { if (x.st !== st || !re.test(x.msg)) bad.push(k + ' : ' + x.st + ' / ' + x.msg); };
    const a = c('2026-11-09', 10, 42); if (a.time !== '10:42') bad.push('heure ' + a.time);
    chk('séance', a, 'open', /clôture dans 5 h 18 \(22:00 à Paris\)/);
    chk('avant', c('2026-11-09', 8, 55), 'ext', /Ouverture dans 35 min \(15:30 à Paris\)/);
    chk('soir', c('2026-11-09', 18, 10), 'ext', /Séance terminée · ouverture mar\. 10 nov\./);
    chk('week-end', c('2026-11-14', 12, 0), 'shut', /^Fermé · ouverture lun\. 16 nov\./);
    chk('Thanksgiving', c('2026-11-26', 10, 0), 'shut', /férié : Thanksgiving/);
    chk('séance courte', c('2026-11-27', 10, 0), 'open', /clôture dans 3 h 00 \(19:00 à Paris\) · séance courte/);
    chk('heure d’été décalée', c('2026-03-10', 9, 0), 'ext', /\(14:30 à Paris\)/);
    if (nyHolidays(2026).H['2026-04-03'] !== 'Vendredi saint' || nyHolidays(2026).H['2026-07-03'] !== 'Independence Day') bad.push('fériés 2026');
    nyTick(); const el = document.getElementById('nyc'); if (!el || !/^\d\d:\d\d$/.test(el.querySelector('b').textContent)) bad.push('pastille absente');
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Calendrier NYSE : jours fériés dans les séances, la clôture et la fiche', async () => {
    const bad = [];
    if (prevWeekday('2026-11-27') !== '2026-11-25') bad.push('séance avant le lendemain de Thanksgiving : ' + prevWeekday('2026-11-27'));
    if (nextWeekday('2026-12-24') !== '2026-12-28') bad.push('séance après la veille de Noël : ' + nextWeekday('2026-12-24'));
    if (marketOpen(nyToMs('2026-11-26', 600))) bad.push('ouvert à Thanksgiving');
    if (!marketOpen(nyToMs('2026-11-27', 700)) || marketOpen(nyToMs('2026-11-27', 800))) bad.push('séance courte du 27/11');
    if (lastSession(nyToMs('2026-11-26', 1000)) !== '2026-11-25') bad.push('dernière séance à Thanksgiving : ' + lastSession(nyToMs('2026-11-26', 1000)));
    if (lastSession(nyToMs('2026-11-27', 790)) !== '2026-11-27') bad.push('clôture courte du 27/11 non prise : ' + lastSession(nyToMs('2026-11-27', 790)));
    const ev = nyEvents('2026-11-09', 365), f = k => ev.find(e => e.t === k);
    if (!f('Thanksgiving') || f('Thanksgiving').d !== '2026-11-26' || f('Thanksgiving').k !== 'fe') bad.push('Thanksgiving dans la liste');
    if (!f('Lendemain de Thanksgiving') || !f('Veille de Noël')) bad.push('séances courtes : ' + ev.filter(e => e.k === 'co').map(e => e.d).join(','));
    const dst = ev.find(e => e.k === 'hr'); if (!dst || dst.d !== '2027-03-15' || !/14:30/.test(dst.sub) || !/ven\. 26 mars/.test(dst.sub)) bad.push('décalage horaire : ' + JSON.stringify(dst));
    sheetMarket(); await wait(20); const txt = $('#sheetBody').textContent; closeSheet();
    if (!/Prochains jours particuliers/.test(txt) || !/Thanksgiving/.test(txt)) bad.push('fiche');
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Coupure des ordres IC Markets : compte à rebours, jours courts, fiche, bandeau de Ce soir, écart lu dans MetaTrader', async () => {
    const bad = [], c = (d, h, m) => nyClock(nyToMs(d, h * 60 + m)), keep = Radar.mt5;
    try {
      Radar.mt5 = { sent: 1, gen: { date: '2026-12-08', time: '10:00:00' }, sum: {} };
      const a = c('2026-12-08', 14, 0); if (!a.cut || a.cut.stage !== '' || a.cut.left !== 115 || !/derniers ordres dans 1 h 55 \(21:54 à Paris\) · clôture dans 2 h 00/.test(a.msg)) bad.push('14:00 : ' + JSON.stringify(a.cut) + ' ' + a.msg);
      const w = c('2026-12-08', 15, 42); if (!w.cut || w.cut.stage !== 'warn' || w.cut.left !== 13) bad.push('15:42 : ' + JSON.stringify(w.cut));
      const l = c('2026-12-08', 15, 52); if (!l.cut || l.cut.stage !== 'last' || l.cut.left !== 3) bad.push('15:52 : ' + JSON.stringify(l.cut));
      const x = c('2026-12-08', 15, 57); if (!x.cut || x.cut.stage !== 'cut' || x.st !== 'open' || !/ordres fermés chez IC Markets depuis 21:55/.test(x.msg)) bad.push('15:57 : ' + x.msg);
      const s = c('2026-11-27', 12, 50); if (!s.cut || s.cut.stage !== 'last' || s.cut.last !== '18:54') bad.push('séance courte : ' + JSON.stringify(s.cut));
      if (c('2026-12-08', 17, 0).cut) bad.push('après la clôture');
      const ev = nyEvents('2026-11-09', 60).find(e => e.k === 'co'); if (!ev || !/derniers ordres 18:54/.test(ev.sub)) bad.push('jour court : ' + (ev && ev.sub));
      Radar.mt5 = { sent: 1, gen: { date: '2026-12-08', time: '13:20:50' }, sum: {}, sess: { sym: 'COST.NAS', from: '16:30', to: '22:50', off: 7200 } };
      const o = orderCut(); if (o.gap !== 10 || o.src !== 'mt5') bad.push('écart MT5 : ' + JSON.stringify(o));
      if (c('2026-12-08', 15, 42).cut.left !== 8) bad.push('compte à rebours avec l’écart MT5');
      Radar.mt5.sess.to = '23:59'; if (orderCut().gap !== 5) bad.push('écart aberrant non ignoré');
      Radar.mt5 = null;
      S.lots = [lot()]; S.prices.AAA = [{ date: days(1)[0], price: 85 }]; tab = 'dash'; render();
      const b = document.getElementById('cutban'), el = document.getElementById('nyc'); if (!b || !el) return 'bandeau ou pastille absents';
      nyTick(nyToMs('2026-12-08', 15 * 60 + 42));
      if (b.hidden || !/Derniers ordres dans 13 min \(21:54\)/.test(b.textContent) || el.dataset.cut !== 'warn' || !/ordres 13 min/.test(el.textContent)) bad.push('15:42 : ' + b.hidden + ' ' + b.textContent + ' / ' + el.dataset.cut + ' ' + el.textContent);
      nyTick(nyToMs('2026-12-08', 15 * 60 + 57)); if (b.hidden || !/Ordres fermés chez IC Markets depuis 21:55/.test(b.textContent) || !/fermés/.test(el.textContent)) bad.push('15:57 : ' + b.textContent);
      nyTick(nyToMs('2026-12-08', 14 * 60)); if (!b.hidden || el.dataset.cut !== '' || el.querySelector('.nyx').textContent) bad.push('14:00 : bandeau ou pastille encore en alerte');
      sheetMarket(); await wait(20); const txt = $('#sheetBody').textContent; closeSheet();
      if (!/Ordres IC Markets/.test(txt) || !/– 15:54 NY\)/.test(txt) || !/valeurs par défaut/.test(txt)) bad.push('fiche : ' + txt.slice(0, 160));
    } finally { Radar.mt5 = keep; nyTick(); }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Ouverture des ordres IC Markets : 5 min après la cloche, pastille, fiche, heure d’été décalée, bandeau après la coupure, écart lu dans MetaTrader', async () => {
    const bad = [], c = (d, h, m) => nyClock(nyToMs(d, h * 60 + m)), keep = Radar.mt5;
    try {
      Radar.mt5 = null;
      const o = orderOpen(); if (o.gap !== 5 || o.src !== 'def') bad.push('défaut : ' + JSON.stringify(o));
      const a = c('2026-12-08', 9, 12); if (a.pre || !/^Ouverture dans 18 min \(15:30 à Paris\) · premiers ordres IC Markets 15:35$/.test(a.msg)) bad.push('09:12 : ' + a.msg);
      const p = c('2026-12-08', 9, 32); if (!p.pre || p.pre.left !== 3 || p.pre.at !== '15:35' || p.st !== 'open' || p.msg !== 'Séance ouverte · IC Markets accepte les ordres dans 3 min (15:35 à Paris) · clôture dans 6 h 28 (22:00 à Paris)') bad.push('09:32 : ' + JSON.stringify(p.pre) + ' ' + p.msg);
      const q = c('2026-12-08', 9, 36); if (q.pre || !/^Séance ouverte · derniers ordres dans 6 h 19 \(21:54 à Paris\)/.test(q.msg)) bad.push('09:36 : ' + q.msg);
      if (!c('2026-11-27', 9, 31).pre) bad.push('séance courte sans attente à l’ouverture');
      if (!/premiers ordres IC Markets 14:35/.test(c('2026-03-10', 9, 0).msg)) bad.push('heure d’été décalée : ' + c('2026-03-10', 9, 0).msg);
      const dst = nyEvents('2026-11-09', 365).find(e => e.k === 'hr'); if (!dst || !/ouverture 14:30 à Paris · ordres 14:35/.test(dst.sub)) bad.push('ligne heure d’été : ' + (dst && dst.sub));
      const x = c('2026-12-08', 15, 57); if (!x.cut || x.cut.next !== 'demain' || x.cut.nextAt !== '15:35' || !/attendra demain : ordres possibles dès 15:35\./.test(cutBanHtml(x.cut, 0, 0))) bad.push('coupure du mardi : ' + JSON.stringify(x.cut));
      const f = c('2026-12-11', 15, 57); if (!f.cut || !/attendra lun\. 14 déc\. : ordres possibles dès 15:35/.test(cutBanHtml(f.cut, 0, 0))) bad.push('coupure du vendredi : ' + JSON.stringify(f.cut));
      S.lots = [lot()]; S.prices.AAA = [{ date: days(1)[0], price: 85 }]; tab = 'dash'; render();
      const el = document.getElementById('nyc'), b = document.getElementById('cutban'); if (!el || !b) return 'pastille ou bandeau absents';
      nyTick(nyToMs('2026-12-08', 9 * 60 + 32));
      if (el.dataset.cut !== 'pre' || !/ordres dans 3 min/.test(el.textContent) || !b.hidden) bad.push('pastille 09:32 : ' + el.dataset.cut + ' ' + el.textContent + ' / bandeau ' + (b.hidden ? 'caché' : 'visible'));
      nyTick(nyToMs('2026-12-08', 9 * 60 + 36)); if (el.dataset.cut !== '' || el.querySelector('.nyx').textContent) bad.push('pastille 09:36 : ' + el.dataset.cut + ' ' + el.textContent);
      Radar.mt5 = { sent: 1, gen: { date: '2026-12-08', time: '15:51:06' }, sum: {}, sess: { sym: 'COST.NAS', from: '16:35', to: '22:55', off: 7200 } };
      const m = orderOpen(), k = orderCut(); if (m.gap !== 5 || m.src !== 'mt5' || k.gap !== 5 || k.src !== 'mt5') bad.push('valeurs réelles de MT5 : ' + JSON.stringify([m, k]));
      sheetMarket(); await wait(20); const txt = $('#sheetBody').textContent; closeSheet();
      if (!/Ordres IC Markets\d\d:35 – \d\d:54 à Paris \(09:35 – 15:54 NY\)/.test(txt) || !/Ouverture 5 min après la cloche, coupure 5 min avant la clôture, lues dans MetaTrader\./.test(txt)) bad.push('fiche : ' + txt.slice(0, 240));
      Radar.mt5.sess.from = '16:40'; if (orderOpen().gap !== 10 || c('2026-12-08', 9, 32).pre.left !== 8) bad.push('écart MT5 de 10 min');
      Radar.mt5.sess.from = '15:00'; if (orderOpen().gap !== 5 || orderOpen().src !== 'def') bad.push('écart aberrant non ignoré');
      Radar.mt5.sess.from = '16:30'; if (orderOpen().gap !== 0 || c('2026-12-08', 9, 30).pre || /premiers ordres/.test(c('2026-12-08', 9, 12).msg)) bad.push('ouverture à la cloche');
    } finally { Radar.mt5 = keep; nyTick(); }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('En-tête sur ordinateur : deux lignes, les six onglets sur une seule ligne, rien ne chevauche les pastilles', async () => {
    if (innerWidth < 820) return true;   // téléphone : onglets en bas de l'écran
    try {
      nyTick(nyToMs(todayISO(), 9 * 60 + 32));
      const R = e => e.getBoundingClientRect(), nav = document.querySelector('nav.tabs'), tabs = [...nav.children], n = R(nav), bad = [];
      if (getComputedStyle(nav).position === 'fixed') return 'onglets en bas de l’écran sur ordinateur';
      if (new Set(tabs.map(x => Math.round(R(x).top))).size !== 1) bad.push('onglets sur plusieurs lignes');
      if (Math.round(R(tabs[tabs.length - 1]).right) > innerWidth || document.documentElement.scrollWidth > innerWidth) bad.push('« Réglages » sort de l’écran');
      for (const id of ['nyc', 'sync']) { const r = R(document.getElementById(id)); if (r.bottom > n.top + 1) bad.push(id + ' déborde sur les onglets (' + Math.round(r.bottom) + ' > ' + Math.round(n.top) + ')'); }
      if (R(document.querySelector('header.top')).height > 110) bad.push('en-tête trop haut : ' + Math.round(R(document.querySelector('header.top')).height));
      return bad.length ? bad.join(' | ') : true;
    } finally { nyTick(); }
  });

  await t('Santé des données : seul le cours récent compte ; saisie manuelle jamais complétée par le radar du même symbole', async () => {
    const D = days(30), today = todayISO();
    S.settings.startDate = addDays(D[0], -1); S.settings.manualTickers = ['EL'];
    S.lots = [lot({ ticker: 'WKL', date: D[0] }), lot({ ticker: 'EL', date: D[0] })];
    S.prices.WKL = [{ date: D[0], price: 75 }, { date: D[29], price: 88 }];   // trou ancien, cours d'hier saisi
    S.prices.EL = [{ date: D[0], price: 184 }, { date: D[20], price: 190 }];   // dernier cours il y a 9 jours de bourse
    S.watch = [{ id: 'we', ticker: 'EL', period: 21, tf: 'M', sym: '' }];
    Radar.hist.EL = { bars: D.map(d => [d, 110]) };   // EL du radar = Estée Lauder
    const h = healthChecks().find(x => /sans cours/.test(x.title));
    if (!h || /WKL/.test(h.sub) || !/EL : dernier cours/.test(h.sub)) return 'alerte : ' + (h ? h.sub : 'aucune');
    const pe = perfPrices().prices.EL || [];
    if (pe.some(x => x.price === 110)) return 'cours d’Estée Lauder mêlé à EL';
    S.prices.EL.push({ date: D[29], price: 191 });
    const h2 = healthChecks().find(x => /sans cours/.test(x.title));
    return h2 ? 'alerte restée après la saisie : ' + h2.sub : true;
  });

  await t('Performance : repères de temps sous la courbe, courbe heure par heure en vue Jour', async () => {
    const bad = [];
    const lab = dates => { const k = 600 / Math.max(1, Core.days(dates[0], dates[dates.length - 1])), xs = d => 60 + Core.days(dates[0], d) * k;
      return [...new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${timeAxis(dates, xs, 100, 700)}</svg>`, 'image/svg+xml').querySelectorAll('text')].map(n => n.firstChild.nodeValue); };
    const wk = lab(['2026-10-30', '2026-10-31', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'].slice(2)); if (lab(['2026-11-06', '2026-11-07', '2026-11-09']).join() !== 'ven.,lun.') bad.push('samedi affiché'); if (wk.join() !== 'lun.,mar.,mer.,jeu.,ven.') bad.push('semaine : ' + wk);
    const mo = lab(['2026-10-30', '2026-11-02', '2026-11-04', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-27']); if (mo.join() !== 'sem. 1,sem. 2,sem. 3,sem. 4') bad.push('mois : ' + mo);
    const yr = lab(['2026-09-07', '2026-09-30', '2026-10-01', '2026-10-20', '2026-11-02', '2026-11-09']); if (yr.join() !== 'sept.,oct.,nov.') bad.push('année : ' + yr);
    const keep = localStorage.getItem(ID_KEY), D = days(5), day = nextWeekday(D[4]);
    try {
      localStorage.setItem(ID_KEY, JSON.stringify({ day, pts: [{ t: nyToMs(day, 600), eq: 1010, spy: 101 }, { t: nyToMs(day, 700), eq: 1020, spy: 102 }, { t: nyToMs(day, 900), eq: 990, spy: 100 }] }));
      const P = { pts: [{ date: D[4], value: 1000, index: 1 }] }, svg = intradaySVG({ from: D[4], to: day, r: -1 }, P, () => 100);
      if (!/15h30|16h/.test(svg) || !/S&amp;P 500/.test(svg) || !/2,00 %/.test(svg)) bad.push('vue Jour : ' + svg.slice(0, 160));
      if (intradaySVG({ from: D[4], to: addDays(day, 1), r: 0 }, P, null)) bad.push('courbe d’un autre jour affichée');
    } finally { if (keep == null) localStorage.removeItem(ID_KEY); else localStorage.setItem(ID_KEY, keep); }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Labo : alléger ou pas (tableau de la fiche et résumé)', async () => {
    const row = [20, 15, 2.1, 30, 40, 55, 3, 0, 18, 14, 21, 15];
    const unit = po => ({ first: '2006-01-03', from: '2008-01-02', to: '2026-11-06', split: '2020-06-01', bars: 5000,
      ic: { sma: LAB_P.map((p, i) => i === 3 ? row : null), bh: [9, 30, 8, 20, 100], po }, tv: { sma: LAB_P.map((p, i) => i === 3 ? row : null), bh: [9, 30, 8, 20, 100], po } });
    const keepRes = Lab.res, keepQ = S.settings.labQueue;
    try {
      Lab.res = { AAA: { at: Date.now(), D: unit({ i: 3, v: [[20, 15, 3.2, 5, 30], [12, 12, 1.6, 5, 30], [15, 13, 2.2, 5, 30]] }) },
        BBB: { at: Date.now(), D: unit(null) } };
      S.settings.labQueue = ['AAA', 'BBB']; labMode = 'all'; tab = 'lab'; labOpen.clear(); render();
      const v = $('#view').textContent;
      if (!/Alléger ou pas \?/.test(v) || !/meilleur CAGR ÷ drawdown dans 1 cas sur 1/.test(v) || !/1 action\(s\) en attente/.test(v)) return 'résumé : ' + (v.match(/Alléger ou pas[^.]*\.[^.]*\./) || [''])[0];
      labOpen.add('AAA'); render();
      const tb = $('.lpo table'); if (!tb || !/½ à \+2 R/.test(tb.textContent) || !tb.querySelector('tr.best') || !/^Sans/.test(tb.querySelector('tr.best').textContent)) return 'fiche : ' + (tb ? tb.textContent : 'absente');
      if (!/\+3,2 R/.test(tb.textContent)) return 'R moyen : ' + tb.textContent;
      return true;
    } finally { Lab.res = keepRes; S.settings.labQueue = keepQ; labOpen.clear(); tab = 'dash'; }
  });

  await t('EODHD : codes des actions européennes et import des clôtures du robot', async () => {
    const D = days(10);
    S.settings.manualTickers = ['EL']; S.settings.eodSym = {};
    S.lots = [lot({ ticker: 'EL', date: D[0] }), lot({ ticker: 'WKL', date: D[0] })];
    S.prices.EL = [{ date: D[0], price: 184 }, { date: D[5], price: 190 }];
    S.prices.WKL = [{ date: D[0], price: 75 }, { date: D[1], price: 76 }, { date: D[2], price: 77 }];
    tab = 'set'; const keepPart = setPart; setPart = 'conf'; render(); setPart = keepPart;
    const inEL = $('[data-eod="EL"]'), inW = $('[data-eod="WKL"]');
    if (!inEL || !inW || inEL.value !== 'EL.PA' || inW.value !== 'WKL.AS') return 'champs : ' + (inEL && inEL.value) + ' / ' + (inW && inW.value);
    $('[data-act="eod-save"]').click(); await wait(20);
    if (S.settings.eodSym.EL !== 'EL.PA' || !manualSet().has('WKL')) return 'enregistrement : ' + JSON.stringify(S.settings.eodSym) + ' ' + [...manualSet()];
    const got = importEU({ px: { EL: [[D[5], 191], [D[8], 193.5]], WKL: [[D[9], 88.5]], ZZZ: [[D[9], 1]] } });
    const el = S.prices.EL.map(x => x.date + ':' + x.price + (x.src || '')).join(' ');
    if (!/190$|190 /.test(el.split(' ')[1]) || !el.includes(D[8] + ':193.5eod')) return 'EL : ' + el;   // le cours saisi du jour D[5] est gardé
    if (!S.prices.WKL.some(x => x.date === D[9] && x.src === 'eod') || S.prices.ZZZ) return 'WKL / ZZZ : ' + JSON.stringify(S.prices.WKL);
    return got.join() === 'EL,WKL' ? true : 'import : ' + got;
  });

  await t('Synchro : un réglage ajouté sur un appareil n’est pas effacé par l’autre (code EODHD), code proposé signalé', async () => {
    const bad = [], clone = x => normalize(JSON.parse(JSON.stringify(x)));
    const base = normalize(defaultState()); base.updatedAt = 1000;
    // Mac : code EL.PA et secteur choisis puis synchronisés ; autre appareil, copie plus ancienne : relevé MT5 enregistré plus tard
    const rem = clone(base); rem.settings.eodSym = { EL: 'EL.PA' }; rem.settings.sect = { WKL: 'Industrie' }; rem.updatedAt = 2000;
    const loc = clone(base); loc.snapshots.push({ id: 's1', date: '2026-12-09', value: 750 }); loc.updatedAt = 3000;
    let m = mergeState(base, loc, rem);
    if (JSON.stringify(m.settings.eodSym) !== '{"EL":"EL.PA"}' || !m.settings.sect || m.snapshots.length !== 1) bad.push('ajout perdu : ' + JSON.stringify([m.settings.eodSym, m.settings.sect, m.snapshots.length]));
    m = mergeState(base, rem, loc);   // mêmes données vues de l'autre appareil
    if (JSON.stringify(m.settings.eodSym) !== '{"EL":"EL.PA"}' || m.snapshots.length !== 1) bad.push('ajout perdu (sens inverse)');
    // Suppression voulue d'un côté : reste supprimée ; modifié des deux côtés : le plus récent gagne
    const rem2 = clone(rem); delete rem2.settings.eodSym; rem2.updatedAt = 2500;
    const loc2 = clone(rem); loc2.snapshots.push({ id: 's2', date: '2026-12-10', value: 751 }); loc2.updatedAt = 3000;
    m = mergeState(rem, loc2, rem2); if (m.settings.eodSym !== undefined) bad.push('suppression ignorée : ' + JSON.stringify(m.settings.eodSym));
    const loc3 = clone(rem); loc3.settings.eodSym = { EL: 'EL.PAR' }; loc3.updatedAt = 3000; const rem3 = clone(rem); rem3.settings.eodSym = { EL: 'EL.XETRA' }; rem3.updatedAt = 2600;
    if (mergeState(rem, loc3, rem3).settings.eodSym.EL !== 'EL.PAR') bad.push('conflit');
    // Réglages › Cours européens : un code seulement proposé est signalé jusqu'à l'enregistrement
    S.settings.manualTickers = ['EL']; S.settings.eodSym = {}; S.lots = [lot({ ticker: 'EL' })];
    const box = document.createElement('div'); box.innerHTML = eodPanel();
    if (!/proposé, pas encore enregistré/.test(box.textContent) || !/EL : code proposé mais pas encore enregistré/.test(box.textContent)) bad.push('code proposé non signalé : ' + box.textContent.slice(0, 160));
    S.settings.eodSym = { EL: 'EL.PA' }; box.innerHTML = eodPanel();
    if (/pas encore enregistré/.test(box.textContent)) bad.push('signalé à tort');
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Clôtures du robot : positions sans cours du soir complétées, rien d’écrasé, EL et saut de cours exclus, bandeau nommé', async () => {
    const D = days(12), ls = lastSession(Date.now()), bad = [];
    S.settings.manualTickers = ['EL'];
    S.watch = ['AAA', 'EL', 'BBB', 'CCC', 'ZZZ'].map((x, i) => ({ id: 'w' + i, ticker: x, period: 50, tf: 'D', sym: '' }));
    S.lots = [lot({ ticker: 'AAA', date: D[0] }), lot({ ticker: 'EL', date: D[0], price: 190 }), lot({ ticker: 'BBB', date: D[0] }), lot({ ticker: 'CCC', date: D[0], price: 50 }),
      lot({ ticker: 'DDD', date: D[0] }), lot({ ticker: 'ZZZ', date: D[0], events: [{ type: 'sell', date: D[2], qty: 10, price: 101, fee: 0 }] })];
    S.prices.AAA = [{ date: D[0], price: 100, src: 'auto' }, { date: D[3], price: 103 }];
    S.prices.EL = [{ date: D[3], price: 190 }]; S.prices.BBB = [{ date: D[3], price: 100 }]; S.prices.CCC = [{ date: D[3], price: 50 }]; S.prices.ZZZ = [{ date: D[1], price: 101 }];
    const hist = f => ({ bars: D.map((d, i) => [d, f(i)]).concat([[addDays(ls, 1), 999]]), n: 12, full: 1, last: D[11], adj: adjMode() });
    Radar.hist.AAA = hist(i => 100 + i); Radar.hist.EL = hist(i => 80 + i); Radar.hist.BBB = hist(i => 200 + i); Radar.hist.CCC = hist(i => 50 + i / 10); Radar.hist.ZZZ = hist(i => 101);
    const got = importRobotCloses(), want = D.filter(d => d > D[3] && d <= ls);
    if (got.join() !== 'AAA,CCC') bad.push('actions : ' + got.join());
    const aaa = S.prices.AAA.map(x => x.date + ':' + x.price + ':' + (x.src || ''));
    if (aaa[0] !== D[0] + ':100:auto' || aaa[1] !== D[3] + ':103:' || aaa.length !== 2 + want.length) bad.push('AAA : ' + aaa.join(' '));
    if (want.some(d => !S.prices.AAA.some(x => x.date === d && x.src === 'auto' && x.price === 100 + D.indexOf(d)))) bad.push('clôtures AAA manquantes');
    if (S.prices.AAA.some(x => x.date > ls || x.date === D[1] || x.date === D[2])) bad.push('AAA hors période : ' + aaa.join(' '));
    if (S.prices.EL.length !== 1 || S.prices.BBB.length !== 1 || S.prices.ZZZ.length !== 1 || S.prices.DDD) bad.push('EL / saut / clôturée / sans radar modifiés');
    if (!S.prices.CCC.some(x => x.date === want[want.length - 1] && x.src === 'auto')) bad.push('CCC : ' + JSON.stringify(S.prices.CCC.slice(-2)));
    if (importRobotCloses().length) bad.push('second import non vide');
    const b = document.createElement('div'); b.innerHTML = staleBanner({ stale: true, age: 10, date: D[3] });
    if (!/Valorisation datée de 10 jours .*dernier cours ancien pour BBB, DDD, EL\. Mettez ces cours à jour/.test(b.textContent)) bad.push('bandeau : ' + b.textContent);
    if (staleBanner({ stale: false })) bad.push('bandeau sans retard');
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Stop trop serré (mouvement du jour), contexte FRED, capital plein avec position à remplacer', async () => {
    const D = days(60), bad = [];
    S.watch = [{ id: 'wa', ticker: 'AAA', period: 5, tf: 'D', sym: '' }];
    Radar.hist.AAA = { bars: D.map((d, i) => [d, 100 * (i % 2 ? 1.02 : 1)]), n: 60, full: 1, last: D[59], adj: adjMode() };
    const m = dailyMove('AAA'); if (!m || Math.abs(m.pct - 1.96) > 0.1) bad.push('mouvement : ' + JSON.stringify(m));
    calcDraft = Object.assign(freshDraft(), { ticker: 'AAA', entry: '100', stop: '99.6', example: false }); tab = 'calc'; render();
    if (!/Stop à 0,4.*bouge en moyenne de/.test($('#calcResult').textContent)) bad.push('avertissement absent');
    calcDraft = Object.assign(freshDraft(), { ticker: 'AAA', entry: '100', stop: '95', example: false }); render();
    if (/bouge en moyenne de/.test($('#calcResult').textContent)) bad.push('avertissement à tort');
    const keepR = Radar.robot; Radar.robot = Object.assign({}, keepR || {}, { macro: { vix: ['2026-11-13', 27.4], hy: ['2026-11-13', 3.2], t10: ['2026-11-13', 4.18, 4.05] } });
    const ml = document.createElement('div'); ml.innerHTML = macroLine(); const mt = ml.textContent;
    if (!/27,4/.test(mt) || !/nerveux/.test(mt) || !/\+0,13 sur 1 mois/.test(mt)) bad.push('FRED : ' + mt);
    Radar.robot = keepR;
    S.settings.riskLim = { heat: null, margin: null, pos: 1 };
    S.lots = [lot({ ticker: 'BBB', date: D[10], price: 100, qty: 1, riskPlan: 10 })]; S.prices.BBB = [{ date: D[59], price: 95 }];
    const w = weakestPos(); if (!w || w.t !== 'BBB' || Math.abs(w.r + 0.5) > 0.01) bad.push('position faible : ' + JSON.stringify(w));
    if (!capitalFull()) bad.push('capital plein non détecté');
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Labo : filtres de fausses cassures, positions testées, gain brut', async () => {
    const row = [20, 15, 2.1, 30, 40, 55, 3, 0, 18, 14, 21, 15];
    const fi = { i: 3, v: [[18, 24, 41, 35], [17, 19, 27, 28], [19, 18, 24, 24], [16, 17, 19, 14], null], sv: [59, 44, 81] };
    const unit = { first: '2006-01-03', from: '2008-01-02', to: '2026-11-06', split: '2020-06-01', bars: 5000,
      ic: { sma: LAB_P.map((p, i) => i === 3 ? row : i === 0 ? [-3, 40, 0.8, 30, 30, 50, -1, 0, -2, 30, -3, 40] : null), bh: [9, 30, 8, 20, 100], fi, po: { i: 3, v: [[20, 15, 3, 5, 30], [12, 10, 1.6, 5, 30], [15, 11, 2.2, 5, 30]] } } };
    unit.tv = unit.ic;
    const keepRes = Lab.res, keepQ = S.settings.labQueue;
    try {
      S.lots = [lot({ ticker: 'AAA' })]; S.watch = [{ id: 'w5', ticker: 'AAA', period: 5, tf: 'D', sym: '' }];
      Lab.res = { AAA: { at: Date.now(), D: unit } }; S.settings.labQueue = [];
      if (labQueue().join() !== 'AAA') return 'positions dans le Labo : ' + labQueue();
      labMode = 'pos'; tab = 'lab'; labOpen.clear(); render();
      const pr = (($('.lprow[data-t="AAA"]') || {}).textContent || '').replace(/\s+/g, ' ');
      if (!/J 5/.test(pr) || !/meilleure J 21/.test(pr) || !/faible/.test(pr)) return 'SMA faibles : ' + pr;
      labMode = 'all'; render();
      const v = $('#view').textContent;
      if (!/Meilleur gain brut \(CAGR\) : ne pas alléger dans 1 cas sur 1/.test(v)) return 'gain brut : ' + (v.match(/Alléger ou pas.{0,260}/) || [''])[0];
      labOpen.add('AAA'); labSel.AAA = ['D', 3]; render();
      const d = [...document.querySelectorAll('details.lpo')].find(x => /Fausses cassures/.test(x.textContent));
      if (!d || !/meilleure entrée : marge \+1 %/.test(d.textContent) || !/41 % de faux signaux/.test(d.textContent) || !/volume indisponible/.test(d.textContent) || !/81 %/.test(d.textContent)) return 'filtres : ' + (d ? d.textContent.slice(0, 200) : 'absent');
      return true;
    } finally { Lab.res = keepRes; S.settings.labQueue = keepQ; labOpen.clear(); delete labSel.AAA; tab = 'dash'; }
  });

  await t('Secteurs (ETF), gros gagnant à alléger, stop sur la SMA dans le calculateur', async () => {
    const D = days(120), bad = [];
    S.watch = [{ id: 'wq', ticker: 'QQQ', period: 89, tf: 'D', sym: '', idx: true }];
    addSectors();
    const nT = () => new Set(S.watch.filter(w => w.sect).map(w => w.ticker)).size, nS = S.watch.filter(w => w.sect).length;
    if (nT() !== 11 || nS !== 32) bad.push('11 secteurs, 32 lignes : ' + nT() + ' / ' + nS);
    if (sectWatch('XLV').map(w => w.tf + w.period).join(' ') !== 'D987 W233 M34 M21') bad.push('SMA XLV : ' + sectWatch('XLV').map(w => w.tf + w.period).join(' '));
    if (sectWatch('XLRE').length || !S.watch.some(w => w.ticker === 'XLRE' && w.nosma) || !labQueue().includes('XLRE')) bad.push('XLRE sans SMA, au Labo');
    if (radarAlerts().some(x => x.w.nosma)) bad.push('alerte sur XLRE');
    S.settings.sectV = 0; S.watch = S.watch.filter(w => !w.sect).concat([{ id: 'sect-XLK-W21', ticker: 'XLK', period: 21, tf: 'W', sym: '', idx: true, sect: true }]); migrateSect();
    if (nT() !== 11 || S.watch.some(w => w.id === 'sect-XLK-W21')) bad.push('migration W 21 provisoire');
    if (/Suivre les 11/.test(sectorCard.toString()) || !/sectorBook/.test(sectorCard.toString())) bad.push('carte exposition par secteur écrasée');
    setIdx('SPY J 200');
    if (nT() !== 11 || !S.watch.some(w => w.ticker === 'SPY')) bad.push('secteurs perdus après réglage des indices');
    Radar.hist.SPY = { bars: D.map((d, i) => [d, 100 + i * 0.1]), n: 120, full: 1, last: D[119], adj: adjMode() };
    Radar.hist.XLK = { bars: D.map((d, i) => [d, 100 + i * 0.5]), n: 120, full: 1, last: D[119], adj: adjMode() };
    sectMemo.clear(); const ss = sectStrength('Technologie');
    if (!ss || ss.etf !== 'XLK' || !(ss.rs3 > 0)) bad.push('force XLK : ' + JSON.stringify(ss && { rs3: ss.rs3, dist: ss.dist }));
    tab = 'dash'; render(); if (!/Techno/.test(($('.sect') || {}).textContent || '')) bad.push('carte secteurs');
    S.lots = [lot({ ticker: 'WIN', date: D[0], price: 100, qty: 3, riskPlan: 10, leverage: 5 })]; S.prices.WIN = [{ date: D[119], price: 120 }];
    const bw = biggestWinner(); if (!bw || bw.t !== 'WIN' || Math.abs(bw.r - 6) > 0.01 || Math.abs(bw.mg - 72) > 0.01) bad.push('gros gagnant : ' + JSON.stringify(bw));
    S.watch.push({ id: 'wz', ticker: 'ZZZ', period: 5, tf: 'D', sym: '' }); Radar.hist.ZZZ = { bars: D.map((d, i) => [d, 50 + (i % 3)]), n: 120, full: 1, last: D[119], adj: adjMode() };
    calcDraft = Object.assign(freshDraft(), { ticker: 'ZZZ', entry: '60', stop: '40', example: false }); tab = 'calc'; render();
    const chip = $('[data-act="calc-stop"]'); if (!chip) bad.push('bouton SMA absent'); else { chip.click(); await wait(20); if (calcDraft.stop !== chip.dataset.v) bad.push('stop non appliqué : ' + calcDraft.stop); }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('VIX en séance, nouveaux résultats comparés, ligne Europe, radar au Labo, alléger cliquable', async () => {
    const bad = [], keepR = Radar.robot, keepL = Radar.macroLive, keepRes = Lab.res, keepE = JSON.stringify({ map: Earn.map, hist: Earn.hist });
    try {
      // 1. VIX : CBOE plus récent que FRED
      const now = new Date(Date.now() - 600000).toISOString().replace(/\.\d+Z$/, 'Z'), today = nyParts(Date.now()).date;
      Radar.robot = Object.assign({}, keepR || {}, { macro: { at: 1, vix: ['2026-01-02', 19.3], hy: ['2026-01-02', 3.23], t10: ['2026-01-02', 5.15, 5.01] } });
      Radar.macroLive = { at: Date.now(), vix: [now, 22.91, 19.3], tnx: [now, 5.121, 5.15] };
      const M = macroNow(); if (!M || M.v !== 22.91 || !M.live || M.t !== 5.121 || M.hy !== 3.23) bad.push('macro : ' + JSON.stringify(M));
      const ml = macroLine(); if (!/22,9/.test(ml) || !/CBOE, différé jusqu’à 15 min/.test(ml) || !/\+3,61 aujourd’hui/.test(ml) || !/FRED/.test(ml)) bad.push('ligne VIX : ' + ml.replace(/<[^>]+>/g, ' ').slice(0, 220));
      Radar.macroLive = { at: 1, vix: ['2025-12-01T20:00:00Z', 30, 29] };
      if (macroNow().v !== 19.3 || macroNow().live) bad.push('CBOE périmé gardé');
      // 2. Résultats : nouveau trimestre en tête, comparé au précédent et à il y a 1 an
      const d = addDays(todayISO(), -2);
      Earn.map.NNN = [[d, 'amc', 1.19, 1.28, 37.1e9, 39.3e9, 3, 2027]];
      Earn.hist.NNN = { at: addDays(d, -30), q: [['2026-07-31', 1.05, 1.01, 2, 2027], ['2026-04-30', 0.96, 0.93, 1, 2027], ['2026-01-31', 0.9, 0.88, 4, 2026], ['2025-10-31', 0.81, 0.75, 3, 2026]] };
      if (!earnHot('NNN', todayISO())) bad.push('publication récente pas relue en priorité');
      const ht = earnHistTable('NNN', Earn.map.NNN[0]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      if (!/T3 2027 · nouveau/.test(ht) || !/il y a 1 an/.test(ht) || !/\+22 % sur le trimestre précédent/.test(ht) || !/\+58 % sur 1 an/.test(ht)) bad.push('table résultats : ' + ht.replace(/\s+/g, ' ').slice(0, 260));
      Earn.hist.NNN.q.unshift(['2026-10-31', 1.28, 1.19, 3, 2027]); Earn.hist.NNN.try = 0;
      if (earnHot('NNN', todayISO())) bad.push('relu alors que le trimestre est là');
      // 3. Ligne Europe à la place de « Saisie manuelle »
      const D = days(5);
      S.settings.manualTickers = ['EL', 'ABC']; S.settings.eodSym = { EL: 'EL.PA' };
      S.lots = [lot({ ticker: 'EL', date: D[0] }), lot({ ticker: 'ABC', date: D[0] })]; S.prices.EL = [{ date: D[4], price: 182.35, src: 'eod' }];
      const lb = (typeof liveBar === 'function' && quoteKey()) ? liveBar() : null;
      if (lb != null && (!/Europe \(EODHD/.test(lb) || !/EL 182,35/.test(lb) || /Saisie manuelle : EL/.test(lb) || !/Saisie manuelle : ABC/.test(lb))) bad.push('ligne Europe : ' + lb.replace(/<[^>]+>/g, ' ').slice(0, 200));
      if (!/Europe \(EODHD/.test(liveBar.toString())) bad.push('ligne Europe absente du code');
      // 4. Radar au Labo, sens unique
      S.settings.manualTickers = []; S.settings.labQueue = ['MAN'];
      S.watch = [{ id: 'r1', ticker: 'RAD', period: 50, tf: 'D', sym: '' }, { id: 'r2', ticker: 'SPY', period: 200, tf: 'D', sym: '', idx: true }, { id: 'r3', ticker: 'EUX', period: 50, tf: 'D', sym: 'EUX.PA' }];
      const q = labQueue(); if (!q.includes('RAD') || q.includes('SPY') || q.includes('EUX') || !q.includes('MAN')) bad.push('liste Labo : ' + q.join(','));
      Lab.res = {}; labMode = 'all'; tab = 'lab'; render();
      if ($('.lq [data-act="lab-del"][data-t="RAD"]')) bad.push('action du radar retirable du Labo');
      const del = $('.lq [data-act="lab-del"][data-t="MAN"]'); if (!del) bad.push('× absent'); else { del.click(); await wait(20); if ((S.settings.labQueue || []).length || S.watch.length !== 3) bad.push('retrait : ' + JSON.stringify(S.settings.labQueue)); }
      S.watch = S.watch.filter(w => w.ticker !== 'RAD'); if (labQueue().includes('RAD')) bad.push('RAD reste après retrait du radar');
      // 5. Alléger : cases cliquables
      const row = [20, 15, 2.1, 30, 40, 55, 3, 0, 18, 14, 21, 15];
      const unit = po => ({ first: '2006-01-03', from: '2008-01-02', to: '2026-11-06', split: '2020-06-01', bars: 5000, ic: { sma: LAB_P.map((p, i) => i === 3 ? row : null), bh: [9, 30, 8, 20, 100], po }, tv: { sma: LAB_P.map((p, i) => i === 3 ? row : null), bh: [9, 30, 8, 20, 100], po } });
      Lab.res = { AAA: { at: Date.now(), D: unit({ i: 3, v: [[20, 15, 3.2, 5, 30], [12, 12, 1.6, 5, 30], [15, 13, 2.2, 5, 30]] }) }, CCC: { at: Date.now(), D: unit({ i: 3, v: [[10, 20, 2, 3, 30], [14, 12, 1.6, 5, 30], [11, 13, 2.2, 5, 30]] }) } };
      S.settings.labQueue = ['AAA', 'CCC']; labPoPick = -1; labOpen.clear(); render();
      const tile = $('[data-act="lab-po-pick"][data-i="1"]'); if (!tile) bad.push('case ½ non cliquable'); else { tile.click(); await wait(20);
        const chips = [...document.querySelectorAll('[data-act="lab-po-go"]')].map(b => b.dataset.t); if (chips.join() !== 'CCC') bad.push('actions ½ : ' + chips.join());
        const go = $('[data-act="lab-po-go"]'); if (go) { go.click(); await wait(20); if (!labOpen.has('CCC')) bad.push('fiche non ouverte'); } }
    } finally { Radar.robot = keepR; Radar.macroLive = keepL; Lab.res = keepRes; const E = JSON.parse(keepE); Earn.map = E.map; Earn.hist = E.hist; labPoPick = -1; labOpen.clear(); tab = 'dash'; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Labo : « Mes positions » à jour seule, « Toutes les actions » avec recherche et tri', async () => {
    const bad = [], keepRes = Lab.res, D = days(5);
    try {
      const row = [20, 15, 2.1, 30, 40, 55, 3, 0, 18, 14, 21, 15], weak = [-3, 40, 0.8, 30, 30, 50, -1, 0, -2, 30, -3, 40];
      const unit = sma => ({ first: '2006-01-03', from: '2008-01-02', to: '2026-11-06', split: '2020-06-01', bars: 5000, ic: { sma, bh: [9, 30, 8, 20, 100], po: { i: 3, v: [[20, 15, 3, 5, 30], [12, 10, 1.6, 5, 30], [15, 11, 2.2, 5, 30]] } }, tv: { sma, bh: [9, 30, 8, 20, 100] } });
      Lab.res = { GOOD: { at: Date.now(), D: unit(LAB_P.map((p, i) => i === 3 ? row : null)) }, BAD: { at: Date.now(), D: unit(LAB_P.map((p, i) => i === 3 ? row : i === 0 ? weak : null)) }, ZZZ: { at: Date.now(), D: unit(LAB_P.map((p, i) => i === 3 ? row : null)) } };
      S.settings.manualTickers = ['EUR']; S.settings.labQueue = ['ZZZ']; S.settings.labPositions = true;
      S.lots = [lot({ ticker: 'GOOD', date: D[0] }), lot({ ticker: 'BAD', date: D[0] }), lot({ ticker: 'NEW', date: D[0] }), lot({ ticker: 'EUR', date: D[0] })];
      S.watch = [{ id: 'g', ticker: 'GOOD', period: 21, tf: 'D', sym: '' }, { id: 'b', ticker: 'BAD', period: 5, tf: 'D', sym: '' }];
      labMode = 'pos'; tab = 'lab'; labOpen.clear(); render();
      const rows = [...document.querySelectorAll('.lprow')].map(r => r.textContent.replace(/\s+/g, ' '));
      if (rows.length !== 4) bad.push('lignes : ' + rows.length);
      const f = t => { const el = $(`.lprow[data-t="${t}"]`) || [...document.querySelectorAll('.lprow')].find(r => r.querySelector('.tk').textContent === t); return el ? el.textContent.replace(/\s+/g, ' ') : ''; };
      if (!/bonne/.test(f('GOOD')) || !/faible/.test(f('BAD')) || !/en attente/.test(f('NEW')) || !/actions US/.test(f('EUR'))) bad.push('verdicts : ' + rows.join(' / '));
      if (/ZZZ/.test(rows.join())) bad.push('action hors positions');
      const g = $('.lprow[data-t="GOOD"]'); if (g) { g.click(); await wait(20); if (!labOpen.has('GOOD')) bad.push('fiche non ouverte'); }
      S.lots = S.lots.filter(l => l.ticker !== 'BAD'); render();
      if ($('.lprow[data-t="BAD"]')) bad.push('position fermée restée');
      $('[data-act="lab-mode"][data-m="all"]').click(); await wait(20);
      if (labMode !== 'all' || !$('#lab-q')) bad.push('mode toutes');
      $('[data-act="lab-sort"][data-k="own"]').click(); await wait(20);
      const first = ($('.lcard[data-lab]') || {}).dataset; if (!first || first.lab !== 'ZZZ') bad.push('tri ajoutées à la main : ' + (first && first.lab));
      const inp = $('#lab-q'); inp.value = 'goo'; inp.dispatchEvent(new Event('input', { bubbles: true }));
      const vis = [...document.querySelectorAll('.lcard[data-lab]')].filter(c => !c.hidden).map(c => c.dataset.lab); if (vis.join() !== 'GOOD') bad.push('recherche : ' + vis.join());
    } finally { Lab.res = keepRes; labMode = 'pos'; labSort = 'score'; labQ = ''; labOpen.clear(); tab = 'dash'; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Secteurs : jour, 1, 3, 6 mois, YTD et 1 an en %, cours en direct, tri par colonne', async () => {
    const bad = [], keepLive = Live.prices;
    try {
      // 400 jours de bourse : SPY +0,1 par jour, XLK +0,2, XLE en baisse
      const D = []; let x = addDays(todayISO(), -1); while (D.length < 400) { if (wdOf(x) >= 1 && wdOf(x) <= 5) D.unshift(x); x = addDays(x, -1); }
      const H = f => ({ bars: D.map((d, i) => [d, f(i)]), n: 400, full: 1, last: D[399], adj: adjMode() });
      S.watch = []; addSectors();
      Radar.hist.SPY = H(i => 100 + i * 0.1); Radar.hist.XLK = H(i => 100 + i * 0.2); Radar.hist.XLE = H(i => 200 - i * 0.1);
      Live.prices = {}; sectMemo.clear();
      const P = etfPerf('XLK'), y1i = D.findIndex(d => d >= (() => { const z = new Date(D[399] + 'T12:00:00Z'); z.setUTCMonth(z.getUTCMonth() - 12); return addDays(z.toISOString().slice(0, 10), 1); })()) - 1;
      const exp = (D.length - 1 - y1i) * 0.2 / (100 + y1i * 0.2) * 100;
      if (!P || Math.abs(P.y1 - exp) > 0.01 || !(P.m6 > P.m3 && P.m3 > P.m1 && P.m1 > 0) || P.ytd == null || Math.abs(P.d - 0.2 / (100 + 398 * 0.2) * 100) > 1e-6) bad.push('perf XLK : ' + JSON.stringify(P));
      if (!(etfPerf('XLE').m3 < 0)) bad.push('XLE en baisse');
      Live.prices = { XLK: { date: todayISO(), price: 200, live: true, at: Date.now(), dp: 1 } };
      const L = etfPerf('XLK'); if (L.date !== todayISO() || Math.abs(L.d - (200 / (100 + 399 * 0.2) - 1) * 100) > 1e-6 || !L.live) bad.push('cours en direct ignoré : ' + JSON.stringify(L));
      Live.prices = {}; tab = 'dash'; sectSort = 'm3'; render();
      const card = $('.sect'), tx = card ? card.textContent.replace(/\s+/g, ' ') : '';
      if (!/S&P 500 ?SPY/.test(tx) || !/6 m/.test(tx) || !/YTD/.test(tx) || !/1 an/.test(tx) || !/en %/.test(tx)) bad.push('carte : ' + tx.slice(0, 200));
      const names = () => [...card.ownerDocument.querySelectorAll('.sect tbody tr:not(.spx) td:first-child')].map(td => td.textContent.replace(/\s+/g, ' '));
      if (!/^.*Techno/.test(names()[0] || '')) bad.push('tri 3 m : ' + names().join(' / '));
      const xk = [...document.querySelectorAll('.sect tbody tr')].find(r => /XLK/.test(r.textContent)), xe = [...document.querySelectorAll('.sect tbody tr')].find(r => /XLE/.test(r.textContent));
      if (!xk || !xk.querySelector('td.gain') || !xe || !xe.querySelector('td.loss')) bad.push('couleurs vs S&P');
      $('[data-act="sect-sort"][data-k="d"]').click(); await wait(20); if (sectSort !== 'd') bad.push('tri jour');
      const XL = S.watch.find(w => w.ticker === 'XLRE'); if (!XL || XL.period !== 60) bad.push('historique XLRE : ' + (XL && XL.period));
    } finally { Live.prices = keepLive; sectSort = 'm3'; delete Radar.hist.XLE; tab = 'dash'; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Labo : un résultat incomplet n’empêche pas d’afficher les autres', async () => {
    const keepRes = Lab.res, keepQ = S.settings.labQueue, D = days(5);
    try {
      const row = [20, 15, 2.1, 30, 40, 55, 3, 0, 18, 14, 21, 15];
      const ok = { first: '2006-01-03', from: '2008-01-02', to: '2026-11-06', split: '2020-06-01', bars: 5000, ic: { sma: LAB_P.map((p, i) => i === 3 ? row : null), bh: [9, 30, 8, 20, 100] }, tv: { sma: LAB_P.map((p, i) => i === 3 ? row : null), bh: [9, 30, 8, 20, 100] } };
      Lab.res = { GOOD: { at: Date.now(), D: ok }, BROK: { at: Date.now(), D: { ic: { sma: 'x' }, tv: null } } };
      S.settings.labQueue = ['GOOD', 'BROK']; S.lots = [lot({ ticker: 'BROK', date: D[0] })]; S.watch = [{ id: 'b', ticker: 'BROK', period: 21, tf: 'D', sym: '' }];
      labMode = 'all'; tab = 'lab'; labOpen.add('BROK'); render();
      const v = $('#view').textContent;
      if (!/GOOD/.test(v) || !/Résultat illisible/.test(v)) return 'mode toutes : ' + v.slice(0, 200);
      labMode = 'pos'; render();
      if (!/Résultat illisible|illisible/.test($('#view').textContent)) return 'mode positions : ' + $('#view').textContent.slice(0, 200);
      return true;
    } finally { Lab.res = keepRes; S.settings.labQueue = keepQ; labMode = 'pos'; labOpen.clear(); tab = 'dash'; }
  });

  await t('Largeur du radar (J / S / M), mémorisée jour après jour et fusionnée entre appareils', async () => {
    const bad = [], keepLive = Live.prices, keepLoaded = Radar.loaded, D = days(160);
    try {
      const H = f => ({ bars: D.map((d, i) => [d, f(i)]), n: 160, full: 1, last: D[159], adj: adjMode() });
      Radar.hist.UPA = H(i => 100 + i); Radar.hist.DNB = H(i => 300 - i); Radar.hist.UPC = H(i => 50 + i * 0.5); Radar.hist.SPY = H(i => 100 + i * 0.1);
      S.watch = [{ id: 'a', ticker: 'UPA', period: 5, tf: 'D', sym: '' }, { id: 'b', ticker: 'DNB', period: 5, tf: 'D', sym: '' }, { id: 'c', ticker: 'UPC', period: 4, tf: 'W', sym: '' },
        { id: 'd', ticker: 'DNB', period: 3, tf: 'M', sym: '' }, { id: 'i', ticker: 'SPY', period: 5, tf: 'D', sym: '', idx: true }];
      S.breadth = { v: 1, rows: [] }; Live.prices = {}; Radar.loaded = true;
      const N = brNow(); if (N.D.join() !== '1,2' || N.W.join() !== '1,1' || N.M.join() !== '0,1') bad.push('maintenant : ' + JSON.stringify(N));
      const rows = brComputed(), L = rows[rows.length - 1];
      if (!L || L[0] !== D[159] || L[1] !== 1 || L[2] !== 2 || L[3] !== 1 || L[5] !== 0 || L[7] !== 1 || L[8] !== 1) bad.push('dernière ligne : ' + JSON.stringify(L));
      if (rows.length < 100) bad.push('historique court : ' + rows.length);
      const b = brAt(D[150]); if (!b || b.D !== 50 || b.I !== 100) bad.push('à une date : ' + JSON.stringify(b));
      tab = 'dash'; render();
      const card = $('.brd'), tx = card ? card.textContent.replace(/\s+/g, ' ') : '';
      if (!/Largeur du radar/.test(tx) || !/Journalières ?50 %/.test(tx) || !/Hebdo ?100 %/.test(tx) || !/Mensuelles ?0 %/.test(tx) || !card.querySelector('svg.brsp polyline')) bad.push('carte : ' + tx.slice(0, 200));
      if (!brSync() || S.breadth.rows.length !== rows.filter(r => r[0] <= lastSession(Date.now())).length) bad.push('mémorisation : ' + S.breadth.rows.length);
      if (brSync()) bad.push('mémorisé deux fois');
      // Les jours mémorisés restent quand l'historique du radar ne les couvre plus
      const old = ['2020-01-02', 3, 4, null, null, null, null, null, null]; S.breadth.rows.unshift(old); brMemo.allKey = '';
      if (!brAt('2020-01-03') || brAt('2020-01-03').D !== 75) bad.push('jour ancien perdu');
      const A = normalize({ updatedAt: 2, breadth: { rows: [['2026-01-02', 1, 2, null, null, null, null, null, null]] } }), B = normalize({ updatedAt: 1, breadth: { rows: [['2026-01-05', 2, 2, null, null, null, null, null, null], ['2026-01-02', 0, 2, null, null, null, null, null, null]] } });
      const mg = mergeState(null, A, B).breadth.rows; if (mg.length !== 2 || mg[0][1] !== 1) bad.push('fusion : ' + JSON.stringify(mg));
    } finally { Live.prices = keepLive; Radar.loaded = keepLoaded; S.breadth = { v: 1, rows: [] }; brMemo.key = ''; tab = 'dash'; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Force de l’action face au S&P 500 (rang du radar) et photo du contexte à l’achat', async () => {
    const bad = [], keepLive = Live.prices, keepR = Radar.robot, D = days(160);
    try {
      const H = f => ({ bars: D.map((d, i) => [d, f(i)]), n: 160, full: 1, last: D[159], adj: adjMode() });
      Radar.hist.SPY = H(i => 100 + i * 0.1); S.watch = [];
      for (let k = 0; k < 12; k++) { const t = 'R' + String.fromCharCode(65 + k); Radar.hist[t] = H(i => 100 + i * 0.05 * k); S.watch.push({ id: 'w' + k, ticker: t, period: 5, tf: 'D', sym: '' }); }
      // RL (la plus forte) : repasse au-dessus de sa SMA avant-hier → signal d'achat
      Radar.hist.RL = H(i => i === 157 ? 50 : 100 + i * 0.6); Live.prices = {}; rsMemo.key = '';
      const T = rsTable(); if (T.size !== 12 || T.get('RL').rk !== 100 || T.get('RA').rk !== 0) bad.push('rangs : ' + JSON.stringify([...T].slice(0, 3)));
      if (!/plus forte que 100 % du radar/.test(rsNote('RL')) || !/vs S&amp;P/.test(rsNote('RL')) || !/plus faible que 100 % du radar/.test(rsNote('RA'))) bad.push('note : ' + rsNote('RL'));
      const pk = tonightPicks(), rl = pk.top.find(p => p.x.w.ticker === 'RL');
      if (!rl || !rl.notes.some(n => /plus forte que 100 %/.test(n))) bad.push('classement : ' + JSON.stringify(pk.top.map(p => [p.x.w.ticker, p.score, p.notes])));
      const ra = rsAt('RL', D[159]); if (!(ra > 10)) bad.push('force à une date : ' + ra);
      // Photo à l'achat, puis catégories de « Ce qui marche pour vous »
      Radar.robot = Object.assign({}, keepR || {}, { macro: { at: 1, vix: [D[159], 18.4], vixH: D.map(d => [d, 18.4]) } }); S.breadth = { v: 1, rows: [] }; brMemo.key = '';
      const c = buyCtx('RL', D[100]); if (!c.br || c.vix !== 18.4 || !(c.rs > 5)) bad.push('photo : ' + JSON.stringify(c));
      const lotX = lot({ ticker: 'RL', date: D[100] }); lotX.ctx = { br: [80, 60, 50], vix: 27, rs: -9 };
      const k = dim => edgeKey(dim, { lot: lotX, date: D[120] });
      if (!/forte/.test(k('larg')) || !/nerveux/.test(k('vix')) || !/Plus faible/.test(k('force'))) bad.push('catégories : ' + ['larg', 'vix', 'force'].map(k).join(' / '));
      const lotY = lot({ ticker: 'RL', date: D[100] }); if (!/calme/.test(edgeKey('vix', { lot: lotY, date: D[120] }))) bad.push('VIX retrouvé : ' + edgeKey('vix', { lot: lotY, date: D[120] }));
      if (!/ctx: \(\(\) =>/.test(sheetBuy.toString())) bad.push('photo absente à l’achat');
      if (!EDGE_DIMS.some(d => d[0] === 'larg') || !EDGE_DIMS.some(d => d[0] === 'force')) bad.push('boutons Analyse');
    } finally { Live.prices = keepLive; Radar.robot = keepR; rsMemo.key = ''; brMemo.key = ''; S.breadth = { v: 1, rows: [] }; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Performance : Jour et Semaine suivent la séance après Thanksgiving et un week-end, point du week-end compté au vendredi', async () => {
    const bad = [], keepLive = Live.prices;
    try {
      // Lundi 30 nov. 2026 : séance ouverte ; Thanksgiving jeudi 26 ; dernier cours d'une position en saisie manuelle : mercredi 25.
      const today = todayISO(), mon = today, sess = []; let d = addDays(mon, -28);
      while (d < mon) { if (wdOf(d) >= 1 && wdOf(d) <= 5) sess.push(d); d = addDays(d, 1); }
      const fri = sess[sess.length - 1], wed = sess[sess.length - 3];
      S.settings.startDate = sess[0]; S.settings.initialCapital = 1000; S.settings.manualTickers = ['EUX']; S.settings.staleDays = 4;
      S.lots = [lot({ ticker: 'USA', date: sess[0], price: 100 }), lot({ ticker: 'EUX', date: sess[0], price: 50 })]; S.flows = []; S.snapshots = [];
      S.prices = { USA: sess.map((x, i) => ({ date: x, price: 100 + i, src: 'auto' })), EUX: sess.filter(x => x <= wed).map((x, i) => ({ date: x, price: 50 + i * 0.5 })) };
      Live.prices = { USA: { date: mon, price: 130, live: true, at: Date.now(), dp: 1 } };
      // jours de semaine entre le dernier cours (mercredi) et aujourd'hui : 3 si aujourd'hui est lundi et que jeudi, vendredi comptent
      if (wdGap(wed, mon) > 4) bad.push('écart en jours de semaine : ' + wdGap(wed, mon));
      const saved = S.prices; S.prices = withLive(saved); const P = perf(); S.prices = saved;
      if (wdOf(mon) >= 1 && wdOf(mon) <= 5) {
        if (!P.day || P.day.to !== mon || P.day.from !== fri) bad.push('Jour : ' + JSON.stringify(P.day && [P.day.from, P.day.to]));
        if (!P.week || P.week.to !== mon) bad.push('Semaine : ' + JSON.stringify(P.week && [P.week.from, P.week.to]));
      }
      // Clôture du vendredi connue seulement par le radar : reportée au lundi
      S.settings.manualTickers = []; Live.prices = {};
      S.prices = { USA: sess.filter(x => x <= wed).map((x, i) => ({ date: x, price: 100 + i })), EUX: sess.map((x, i) => ({ date: x, price: 50 })).concat([{ date: mon, price: 51 }]) };
      S.watch = [{ id: 'u', ticker: 'USA', period: 5, tf: 'D', sym: '' }];
      Radar.hist.USA = { bars: sess.map((x, i) => [x, 100 + i]), n: sess.length, full: 1, last: fri, adj: adjMode() };
      const pp = perfPrices(), u = pp.prices.USA.find(x => x.date === mon), uf = pp.prices.USA.find(x => x.date === fri);
      if (!uf || uf.price !== 100 + sess.length - 1 || !u || u.price !== uf.price) bad.push('report de la clôture du radar : ' + JSON.stringify([uf, u]));
      // Point du week-end (relevé saisi un samedi) : compté pour le vendredi, pas écarté
      const sat = addDays(fri, 1);
      if (sat < today) {
        S.prices = { USA: sess.map((x, i) => ({ date: x, price: 100 + i })), EUX: sess.map(x => ({ date: x, price: 50 })) };
        S.snapshots = [{ id: 'sn', date: sat, netValue: 2000 }];
        const P2 = perf(); if (!P2.day || P2.day.to !== fri || !(P2.day.r > 20)) bad.push('point du samedi : ' + JSON.stringify(P2.day && [P2.day.from, P2.day.to, P2.day.r]));
      }
    } finally { Live.prices = keepLive; S.snapshots = []; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('Performance : un relevé du courtier recale le calcul sans aller-retour (mois de novembre inchangé par un relevé du 31 oct.)', async () => {
    const bad = [], keepLive = Live.prices;
    try {
      const sess = []; let d = '2026-10-20'; while (d <= '2026-11-27') { if (wdOf(d) >= 1 && wdOf(d) <= 5 && d !== '2026-11-26') sess.push(d); d = addDays(d, 1); }
      const month = snaps => {
        S.settings.startDate = '2026-10-19'; S.settings.initialCapital = 1000; S.settings.manualTickers = [];
        S.lots = [lot({ ticker: 'USA', date: '2026-10-20', price: 100, qty: 2 })]; S.flows = []; S.watch = []; S.snapshots = snaps;
        S.prices = { USA: sess.map((x, i) => ({ date: x, price: 100 + i * 0.3 })) }; Live.prices = {};
        const P = perf(); return { m: P.month && P.month.r, all: P.itd && P.itd.r, P };
      };
      const ref = month([]), sat = month([{ id: 'a', date: '2026-10-31', netValue: 1060 }]), wd = month([{ id: 'b', date: '2026-11-11', netValue: 1060 }]), same = month([{ id: 'c', date: '2026-11-11', netValue: null }]);
      if (!(Math.abs(sat.m - ref.m) < 0.05)) bad.push(`relevé du samedi 31 oct. : mois ${fmtNum(sat.m, 2)} % au lieu de ${fmtNum(ref.m, 2)} %`);
      // Relevé en novembre plus haut que l'app : l'écart compte une fois en novembre, il ne revient pas le lendemain
      const a11 = wd.P.obs.find(o => o.date === '2026-11-11'), gap = a11 && (a11.value / a11.appValue - 1) * 100;
      if (!(gap > 2) || !(wd.m > ref.m + gap * 0.8)) bad.push(`relevé du 11 nov. : écart ${gap && fmtNum(gap, 2)} %, mois ${fmtNum(wd.m, 2)} % vs ${fmtNum(ref.m, 2)} %`);
      // Depuis le début : l'écart du relevé du 31 oct. reste compté (une fois)
      if (!(sat.all > ref.all + 3)) bad.push(`depuis le début : ${fmtNum(sat.all, 2)} % vs ${fmtNum(ref.all, 2)} %`);
      const txt = relGaps(wd.P.pts); if (!/Relevé du mer\. 11 nov\./.test(txt) || !/compté ce jour-là/.test(txt)) bad.push('explication : ' + txt.replace(/<[^>]+>/g, ''));
    } finally { Live.prices = keepLive; S.snapshots = []; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('VIX : la valeur la plus récente gagne (robot ou iPhone), source affichée', async () => {
    const bad = [], keepR = Radar.robot, keepL = Radar.macroLive, keepP = MacroPh.data;
    try {
      const t1 = new Date(Date.now() - 3600000).toISOString().replace(/\.\d+Z$/, 'Z'), t2 = new Date(Date.now() - 600000).toISOString().replace(/\.\d+Z$/, 'Z');
      Radar.robot = Object.assign({}, keepR || {}, { macro: { at: 1, vix: ['2026-01-02', 19.3], hy: ['2026-01-02', 3.2], t10: ['2026-01-02', 5.1, 5.0] } });
      Radar.macroLive = { at: 1, src: 'Yahoo', vix: [t1, 21, 20], tnx: [t1, 4.9, 4.8] };
      MacroPh.data = { at: 2, src: 'Finnhub', vix: [t2, 23.5, 20], tnx: null };
      const M = macroNow(); if (!M || M.v !== 23.5 || M.src !== 'Finnhub' || M.t !== 4.9) bad.push('plus récente : ' + JSON.stringify(M && { v: M.v, src: M.src, t: M.t }));
      if (!/VIX et taux 10 ans : Finnhub/.test(macroLine())) bad.push('source affichée : ' + macroLine().replace(/<[^>]+>/g, ' ').slice(0, 200));
      MacroPh.data = { at: 2, src: 'Finnhub', vix: ['2025-01-02T15:00:00Z', 40, 39] };
      if (macroNow().v !== 21 || macroNow().src !== 'Yahoo') bad.push('ancienne valeur iPhone gagnée');
    } finally { Radar.robot = keepR; Radar.macroLive = keepL; MacroPh.data = keepP; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('MetaTrader en direct : compte, écarts (stop, vente, achat) et relevé automatique hors séance', async () => {
    const bad = [], keepM = Radar.mt5, D = days(30), sent = Math.floor(Date.now() / 1000) - 120;
    try {
      S.settings.mt5 = null; S.settings.startDate = D[0]; S.flows = []; S.snapshots = [];
      S.lots = [lot({ ticker: 'NVDA', date: D[5], price: 100, qty: 2, stopCurrent: 90 }), lot({ ticker: 'PLTR', date: D[6], price: 30, qty: 4 })];
      const M = { v: 1, src: 'ea', sent, acct: '123', gen: { date: D[29], time: '19:30:00' }, from: D[1], to: D[29], days: 90,
        sum: { balance: 1517, equity: 1482, margin: 1385, free: 97, level: 107, call: 100, stopout: 50, leverage: 5, currency: 'USD' },
        open: [{ date: D[5], time: '16:40:00', pos: '1', sym: 'NVDA.NAS', type: 'buy', vol: 2, price: 100, mkt: 110, sl: 95, tp: 0, swap: -1.2, profit: 20 },
               { date: D[20], time: '16:45:00', pos: '2', sym: 'CRM.NYSE', type: 'buy', vol: 0.5, price: 318.2, mkt: 320, sl: 300, tp: 0, swap: 0, profit: 1 }],
        deals: [{ date: D[5], time: '16:40:00', id: '10', sym: 'NVDA.NAS', type: 'buy', dir: 'in', vol: 2, price: 100, order: '1', pos: '1', comm: 0, fee: 0, swap: 0, profit: 0, comment: '' },
                { date: D[6], time: '16:41:00', id: '11', sym: 'PLTR.NAS', type: 'buy', dir: 'in', vol: 4, price: 30, order: '2', pos: '3', comm: 0, fee: 0, swap: 0, profit: 0, comment: '' },
                { date: D[25], time: '20:00:00', id: '12', sym: 'PLTR.NAS', type: 'sell', dir: 'out', vol: 4, price: 31.9, order: '3', pos: '3', comm: -0.08, fee: 0, swap: -0.5, profit: 7.6, comment: '' },
                { date: D[20], time: '16:45:00', id: '13', sym: 'CRM.NYSE', type: 'buy', dir: 'in', vol: 0.5, price: 318.2, order: '4', pos: '2', comm: 0, fee: 0, swap: 0, profit: 0, comment: '' }],
        ops: [] };
      Radar.mt5 = M;
      const rep = mt5LiveRep(M), d = mt5Diff(rep, D[0]), g = k => d.out.filter(x => x.g === k).map(x => x.txt.replace(/<[^>]+>/g, '')).join(' / ');
      if (!/NVDA : stop de l’app 90,00 \$ → 95,00 \$/.test(g('stop'))) bad.push('stop : ' + g('stop'));
      if (!/PLTR/.test(g('sell'))) bad.push('vente PLTR : ' + g('sell'));
      if (!/CRM .*absent de l’app/.test(g('buy'))) bad.push('achat CRM : ' + g('buy'));
      if (d.cnt.buyOk < 2) bad.push('achats déjà dans l’app : ' + d.cnt.buyOk);
      // la correction du stop enregistre un événement et le nouveau stop
      const st = JSON.parse(JSON.stringify({ lots: S.lots })); d.out.find(x => x.g === 'stop').fix(st);
      const nv = st.lots.find(l => l.ticker === 'NVDA'); if (nv.stopCurrent !== 95 || !nv.events.some(e => e.type === 'stop' && e.to === 95)) bad.push('correction du stop');
      // carte du tableau de bord : niveau de marge et alerte
      tab = 'dash'; render(); const c = $('.m5'), tx = c ? c.textContent.replace(/\s+/g, ' ') : '';
      if (!/Compte MT5/.test(tx) || !/107 %/.test(tx) || !/Niveau de marge sous 120 %/.test(tx) || !/baisse d’environ/.test(tx) || !/écart/.test(tx)) bad.push('carte : ' + tx.slice(0, 220));
      // relevé automatique : pas pendant la séance US (heure du serveur), oui la nuit ; jamais deux fois ni à la place d'un relevé saisi
      if (mt5AutoSnap(M) || S.snapshots.length) bad.push('relevé pendant la séance');
      const tue = D.find(x => wdOf(x) === 2), mon = addDays(tue, -1);
      const night = Object.assign({}, M, { gen: { date: tue, time: '02:10:00' } });
      if (!mt5AutoSnap(night) || S.snapshots.length !== 1 || S.snapshots[0].date !== mon || S.snapshots[0].netValue !== 1482 || S.snapshots[0].src !== 'mt5-auto') bad.push('relevé de la nuit : ' + JSON.stringify(S.snapshots));
      if (mt5AutoSnap(night)) bad.push('relevé en double');
      const late = Object.assign({}, M, { gen: { date: tue, time: '23:30:00' } }); S.snapshots.push({ id: 'man', date: tue, netValue: 1500 });
      if (mt5AutoSnap(late) || S.snapshots.find(x => x.date === tue).netValue !== 1500) bad.push('relevé saisi remplacé');
      // l'écran de comparaison s'ouvre sur les données en direct
      tab = 'set'; render(); if (!/MetaTrader en direct/.test($('#view').textContent)) bad.push('réglages');
      const b = $('[data-act="mt5-live"]'); if (!b) bad.push('bouton Comparer'); else { b.click(); await wait(30); const box = $('#mt5Diff'); if (!box || !/Stops \(MT5\)/.test(box.textContent)) bad.push('écran : ' + (box ? box.textContent.slice(0, 160) : 'absent')); closeSheet(); }
    } finally { Radar.mt5 = keepM; tab = 'dash'; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('MetaTrader : symbole différent chez IC Markets (MVRS = META) proposé, relié au clic, listé et retiré dans Réglages', async () => {
    const bad = [], keepM = Radar.mt5, D = days(30), sent = Math.floor(Date.now() / 1000) - 60;
    try {
      S.settings.mt5 = null; S.settings.startDate = D[0]; S.flows = []; S.snapshots = []; S.settings.mt5Alias = {}; S.settings.mt5AliasNo = [];
      const m1 = lot({ ticker: 'META', date: D[2], price: 640.23, qty: 0.1 }); m1.events.push({ id: 'ms', type: 'sell', date: D[4], qty: 0.1, price: 629.71, fee: 0 });
      S.lots = [m1, lot({ ticker: 'META', date: D[20], price: 637.38, qty: 0.1 }), lot({ ticker: 'EL', date: D[3], price: 300, qty: 1 })];
      const dl = (id, d, sym, type, dir, vol, price) => ({ date: d, time: '16:40:00', id, sym, type, dir, vol, price, order: id, pos: id, comm: 0, fee: 0, swap: 0, profit: 0, comment: '' });
      const M = { v: 1, src: 'ea', sent, acct: '123', gen: { date: D[29], time: '19:30:00' }, from: D[1], to: D[29], days: 90,
        sum: { balance: 1000, equity: 1000, margin: 100, free: 900, level: 1000, call: 100, stopout: 50, leverage: 5, currency: 'USD' },
        open: [{ date: D[20], time: '16:40:00', pos: '3', sym: 'MVRS.NAS', type: 'buy', vol: 0.1, price: 637.38, mkt: 650, sl: 0, tp: 0, swap: 0, profit: 1.3 },
               { date: D[3], time: '10:00:00', pos: '4', sym: 'EL.PAR', type: 'buy', vol: 1, price: 300, mkt: 301, sl: 0, tp: 0, swap: 0, profit: 1 }],
        deals: [dl('1', D[2], 'MVRS.NAS', 'buy', 'in', 0.1, 640.23), dl('2', D[4], 'MVRS.NAS', 'sell', 'out', 0.1, 629.71), dl('3', D[20], 'MVRS.NAS', 'buy', 'in', 0.1, 637.38), dl('4', D[3], 'EL.PAR', 'buy', 'in', 1, 300)],
        ops: [] };
      Radar.mt5 = M;
      const txt = d => d.out.map(x => x.g + ':' + x.txt.replace(/<[^>]+>/g, '')), cnt = () => { mt5DiffMemo.k = ''; return mt5DiffCount(M); };
      let d = mt5Diff(mt5LiveRep(M), D[0]);
      const sug = d.out.filter(x => x.g === 'alias');
      if (sug.length !== 1 || sug[0].b !== 'MVRS' || sug[0].t !== 'META' || !/achat du .*vente du .*achat du /.test(sug[0].txt)) bad.push('proposition : ' + JSON.stringify(sug.map(x => [x.b, x.t, x.txt])));
      if (!txt(d).some(x => /MVRS : ouverte dans MT5/.test(x))) bad.push('écart avant la correspondance absent');
      if (cnt() < 2) bad.push('écarts avant : ' + cnt());
      // « Relier » dans la fiche Comparer enregistre la correspondance et met la fiche à jour
      sheetMt5Diff(mt5LiveRep(M)); await wait(20);
      const btn = $('#mt5Diff [data-act="mt5-alias"]'); if (!btn) bad.push('bouton Relier absent'); else { btn.click(); await wait(20); }
      if ((S.settings.mt5Alias || {}).MVRS !== 'META') bad.push('correspondance non enregistrée : ' + JSON.stringify(S.settings.mt5Alias));
      const sh = $('#mt5Diff') ? $('#mt5Diff').textContent : ''; if (!/META = MVRS chez IC Markets : relié/.test(sh) || /Même action sous deux noms/.test(sh)) bad.push('fiche après le clic : ' + sh.slice(0, 200));
      closeSheet();
      d = mt5Diff(mt5LiveRep(M), D[0]);
      const left = txt(d).filter(x => /META|MVRS/.test(x) && !/^(px|acct|fee|swap):/.test(x)); if (left.length) bad.push('écarts restants : ' + left.join(' / '));
      if (d.cnt.openOk < 2 || d.cnt.buyOk < 3 || d.cnt.sellOk < 1) bad.push('rapprochement : ' + JSON.stringify(d.cnt));
      if (cnt() !== 0) bad.push('écarts après : ' + cnt());
      // Réglages › MetaTrader : liste, retrait, ajout à la main avec le suffixe de MetaTrader
      tab = 'set'; render();
      const box = $('.m5a'); if (!box || !/MVRS chez IC Markets = META dans le carnet/.test(box.textContent)) bad.push('Réglages : ' + (box ? box.textContent.slice(0, 120) : 'absent'));
      const del = $('.m5a [data-act="mt5-alias-del"]'); if (del) { del.click(); await wait(10); }
      if ((S.settings.mt5Alias || {}).MVRS) bad.push('retrait');
      $('#m5aB').value = 'mvrs.nas'; $('#m5aT').value = 'meta'; $('.m5a [data-act="mt5-alias-add"]').click(); await wait(10);
      if ((S.settings.mt5Alias || {}).MVRS !== 'META') bad.push('ajout à la main : ' + JSON.stringify(S.settings.mt5Alias));
      // « Ce n'est pas la même » : la proposition ne revient pas
      S.settings.mt5Alias = {}; S.settings.mt5AliasNo = ['MVRS>META'];
      if (mt5Diff(mt5LiveRep(M), D[0]).out.some(x => x.g === 'alias')) bad.push('proposition refusée encore affichée');
    } finally { Radar.mt5 = keepM; closeSheet(); tab = 'dash'; }
    return bad.length ? bad.join(' | ') : true;
  });

  await t('CarnetSync : liste des stops dans le Gist MetaTrader (symbole IC Markets, unité, jours fériés, rappel), réécrite seulement si elle change ; cases « Sous le stop » dans Réglages', async () => {
    const bad = [], keep = { cfg: Store.cfg, fetch: window.fetch, mt5: Radar.mt5, ntfy: S.settings.ntfy }, calls = [];
    let box = null;
    try {
      S.settings.mt5Alias = { MVRS: 'META' }; delete S.settings.mt5Hit; delete S.settings.pushHit; delete S.settings.cutRemind;
      const closed = lot({ ticker: 'AMD', stopCurrent: 120 }); closed.events.push({ id: 'x', type: 'sell', date: days(5)[4], qty: 10, price: 130, fee: 0 });
      S.lots = [lot({ ticker: 'META', stopCurrent: 600, smas: ['W|13'] }), lot({ ticker: 'META', stopCurrent: 610.5, smas: ['D|50'] }), lot({ ticker: 'NVDA', stopCurrent: 170, smas: ['D|200'] }), closed, lot({ ticker: 'EL', stopCurrent: 0 })];
      const L = stopsTxt().trim().split('\n'), hol = L[3].split(' ').slice(1);
      if (L[0] !== 'carnet-stops 1' || L[1] !== 'on 1' || L[2] !== 'rem 0') bad.push('en-tête : ' + L.slice(0, 3).join(' / '));
      if (hol[0] === undefined || L[3].indexOf('hol ') !== 0 || hol.length < 9 || hol.some(d => d < todayISO() || !nyHolidays(+d.slice(0, 4)).H[d])) bad.push('fériés : ' + L[3]);
      if (!/^early( \d{4}-\d\d-\d\d)+$/.test(L[4])) bad.push('séances courtes : ' + L[4]);
      if (L.slice(5).join(' / ') !== 'MVRS META 610.5 W / NVDA NVDA 170 D') bad.push('stops : ' + L.slice(5).join(' / '));
      if (/\$|AMD|EL /.test(L.join(' '))) bad.push('contenu en trop : ' + L.join(' / '));
      S.settings.mt5Hit = false; if (stopsTxt().split('\n')[1] !== 'on 0') bad.push('alerte désactivée non transmise');
      delete S.settings.mt5Hit;
      // Un seul PATCH du fichier carnet-stops.txt dans le Gist MT5 ; rien de plus tant que la liste ne change pas
      localStorage.removeItem(STOPS_KEY);
      Store.cfg = { token: 'test', gistId: null, mt5Id: 'gist-mt5-test' };
      window.fetch = async (u, o) => { calls.push([String(u), o && o.method, o && o.body]); return new Response('{}', { status: 200 }); };
      await pushStopsMt5(); await pushStopsMt5();
      const c = calls.filter(x => /gist-mt5-test/.test(x[0]));
      if (c.length !== 1 || c[0][1] !== 'PATCH') bad.push('envois : ' + JSON.stringify(c.map(x => x[1])));
      else { const f = JSON.parse(c[0][2]).files; if (Object.keys(f).join() !== 'carnet-stops.txt' || f['carnet-stops.txt'].content !== stopsTxt()) bad.push('fichier envoyé : ' + c[0][2].slice(0, 160)); }
      S.lots[2].stopCurrent = 172; await pushStopsMt5();
      if (calls.filter(x => /gist-mt5-test/.test(x[0])).length !== 2) bad.push('stop remonté non renvoyé');
      Store.cfg = keep.cfg; window.fetch = keep.fetch;
      // Réglages › Notifications ntfy : deux cases cochées par défaut, état de CarnetSync
      S.settings.ntfy = { topic: 'carnet-testtesttest', on: true };
      Radar.mt5 = { sum: { balance: 1 }, sent: 1, ver: '1.04', stops: 2 };
      box = document.createElement('div'); box.innerHTML = ntfyCard(); document.body.appendChild(box);
      const hit = box.querySelector('[data-k="pushHit"]'), m5 = box.querySelector('[data-k="mt5Hit"]'), rem = box.querySelector('[data-k="cutRemind"]');
      if (!hit || !hit.checked || !m5 || !m5.checked || !rem || rem.checked) bad.push('cases : ' + [!!hit, hit && hit.checked, !!m5, m5 && m5.checked, !!rem, rem && rem.checked]);
      if (!/CarnetSync 1\.04 : 2 stop\(s\) lus/.test(box.textContent) || !/un seul message qui regroupe tout/.test(box.textContent)) bad.push('état CarnetSync : ' + (box.querySelector('#mt5hit') || box).textContent.slice(0, 120));
      if (m5) { m5.click(); await wait(10); }
      if (S.settings.mt5Hit !== false || stopsTxt().split('\n')[1] !== 'on 0') bad.push('case avant la coupure : ' + S.settings.mt5Hit);
      if (rem) { rem.click(); await wait(10); }
      if (S.settings.cutRemind !== true || stopsTxt().split('\n')[2] !== 'rem 1') bad.push('case rappel sans stop : ' + S.settings.cutRemind);
      Radar.mt5 = { sum: { balance: 1 }, sent: 1, ver: '1.03' };
      if (!/à mettre à jour \(version 1\.04, installée : 1\.03\)/.test(mt5HitHint())) bad.push('ancienne version : ' + mt5HitHint().slice(0, 100));
    } finally { Store.cfg = keep.cfg; window.fetch = keep.fetch; Radar.mt5 = keep.mt5; S.settings.ntfy = keep.ntfy; delete S.settings.mt5Hit; delete S.settings.cutRemind; localStorage.removeItem(STOPS_KEY); if (box) box.remove(); }
    return bad.length ? bad.join(' | ') : true;
  });

  reset(); tab = 'dash';
  return out;
};
