// Stop touché à la clôture : notification du robot du soir (ntfy et notifications de l'app), selon l'unité d'entrée de la position
// (la plus longue de ses SMA : M, sinon S, sinon J), comme « Sous le stop » dans Ce soir.
// Seulement le soir où la clôture compte : J chaque séance, S la dernière séance de la semaine, M la dernière du mois.
// Les autres soirs, rien (pas de message « on attend »). Une position déjà vendue ce soir dans MetaTrader n'est pas signalée.
// Cours des actions seulement : ni montant du compte, ni quantité. Rien n'est jamais vendu par le robot.
import { addDays } from './sma.mjs';

const wdOf = d => new Date(d + 'T12:00:00Z').getUTCDay();
// Jours fériés et séances courtes de la Bourse de New York (même calcul que l'app : nyHolidays dans carnet/app.js).
const CAL = {};
export function nyHol(y) {
  if (CAL[y]) return CAL[y];
  const iso = (m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const nth = (m, wd, n) => { let d = 1; while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== wd) d++; return iso(m, d + 7 * (n - 1)); };
  const lastMon = m => { let d = new Date(Date.UTC(y, m, 0)).getUTCDate(); while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== 1) d--; return iso(m, d); };
  const obs = (m, d) => { const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w === 6 ? addDays(iso(m, d), -1) : w === 0 ? addDays(iso(m, d), 1) : iso(m, d); };
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((8 * b + 13) / 25)) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4) - 7 * Math.floor((h + 11 * Math.floor(c / 4)) / 29)) % 7;
  const em = Math.floor((h + l + 114) / 31), ed = ((h + l + 114) % 31) + 1, nov4 = nth(11, 4, 4);
  const H = new Set([nth(1, 1, 3), nth(2, 1, 3), addDays(iso(em, ed), -2), lastMon(5), obs(6, 19), obs(7, 4), nth(9, 1, 1), nov4, obs(12, 25)]);
  if (new Date(Date.UTC(y, 0, 1)).getUTCDay() !== 6) H.add(obs(1, 1));
  const early = new Set([addDays(nov4, 1)]);
  for (const d of [iso(7, 3), iso(12, 24)]) { const w = wdOf(d); if (w >= 1 && w <= 5 && !H.has(d)) early.add(d); }
  return (CAL[y] = { H, early });
}
export const openDay = d => { const w = wdOf(d); return w >= 1 && w <= 5 && !nyHol(+d.slice(0, 4)).H.has(d); };
export function nextOpen(d) { do { d = addDays(d, 1); } while (!openDay(d)); return d; }
// Séance dont la clôture compte pour l'unité, à partir du jour d (inclus) : d (J), dernière séance de la semaine (S) ou du mois (M).
export function stopDue(tf, d) {
  if (tf === 'D') return d;
  let e = d;
  for (let x = addDays(d, 1); tf === 'W' ? wdOf(x) !== 6 && wdOf(x) !== 0 : x.slice(0, 7) === d.slice(0, 7); x = addDays(x, 1)) if (openDay(x)) e = x;
  return e;
}
// Heure de Paris d'une heure de New York (minutes depuis minuit) un jour donné : changements d'heure des deux côtés pris en compte.
const nyMin = ms => { const p = {}; for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) p[x.type] = x.value; return Date.parse(`${p.year}-${p.month}-${p.day}T00:00:00Z`) + (+p.hour * 60 + +p.minute) * 6e4; };
export function parisAt(d, min) {
  const want = Date.parse(d + 'T00:00:00Z') + min * 6e4; let t = want;
  for (let k = 0; k < 2; k++) t -= nyMin(t) - want;
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
}
const WD = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const TFL = { D: 'J', W: 'S', M: 'M' }, CL = { D: 'clôture', W: 'clôture hebdo', M: 'clôture mensuelle' };
const fr = x => x.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayLbl = (d, ref) => d === addDays(ref, 1) ? 'demain' : `${WD[wdOf(d)]} ${d.slice(8)}/${d.slice(5, 7)}`;
// Écart d'IC Markets : premiers ordres 5 min après l'ouverture (valeur lue dans MetaTrader par l'app).
const OPEN_NY = 570 + 5;

// lastPx(ticker) : { date, price } de la dernière clôture connue. notified : clés déjà envoyées (R.notified).
// sold : tickers vendus ce soir dans MetaTrader et plus ouverts (voir mt5Sold). Rend les notifications et les clés à mémoriser après envoi.
export function hitCheck(S, lastPx, ls, notified, sold) {
  const out = { payloads: [], keys: [] };
  if (!S.settings || S.settings.pushHit === false) return out;
  const rem = l => l.qty - (l.events || []).filter(e => e.type === 'sell').reduce((a, e) => a + e.qty, 0);
  const by = new Map();
  for (const l of S.lots || []) if (!l.demo && rem(l) > 1e-9) (by.get(l.ticker) || by.set(l.ticker, []).get(l.ticker)).push(l);
  const now = [];
  for (const [t, L] of [...by].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    if (sold && sold.has(String(t).toUpperCase())) continue;
    const px = lastPx(t); if (!px || px.date !== ls || !(px.price > 0)) continue;   // seulement la clôture de ce soir
    const st = Math.max(0, ...L.map(l => l.stopCurrent > 0 && px.price <= l.stopCurrent ? l.stopCurrent : 0)); if (!st) continue;
    const u = L.flatMap(l => l.smas || []).map(k => String(k).split('|')[0]), tf = u.includes('M') ? 'M' : u.includes('W') ? 'W' : 'D';
    const key = `hit|${t}|${ls}`;
    if (stopDue(tf, ls) !== ls || notified[key]) continue;   // la clôture de ce soir ne compte pas pour cette unité
    now.push(`${t} ${TFL[tf]} · ${CL[tf]} ${fr(px.price)} sous ${fr(st)}`); out.keys.push(key);
  }
  if (now.length) {
    const nx = nextOpen(ls);
    out.payloads.push({ title: `Stop touché à la clôture · ${now.length}`, body: now.slice(0, 8).join('\n') + (now.length > 8 ? `\n+ ${now.length - 8} autre(s) dans l’app` : '')
      + `\nPas encore vendu ? Ordres possibles ${dayLbl(nx, ls)} dès ${parisAt(nx, OPEN_NY)}.`, tag: 'hitnow-' + ls, url: './#dash', badge: now.length });
  }
  return out;
}
// Positions vendues ce soir dans MetaTrader (CarnetSync) : une vente du jour et plus aucune position ouverte sur le symbole.
// Données de moins de 12 heures seulement ; sinon rien n'est écarté (mieux vaut une alerte de trop qu'une alerte manquée).
export function mt5Sold(M, ls, alias, nowMs) {
  const out = new Set();
  if (!M || !Array.isArray(M.open) || !(M.sent * 1000 > (nowMs || Date.now()) - 12 * 3600e3)) return out;
  const tk = s => { const b = String(s || '').split('.')[0].toUpperCase(); return (alias || {})[b] || b; };
  const open = new Set(M.open.map(o => tk(o.sym)));
  for (const d of M.deals || []) if (d.type === 'sell' && d.dir === 'out' && d.date === ls && !open.has(tk(d.sym))) out.add(tk(d.sym));
  return out;
}
