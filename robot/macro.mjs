// VIX et taux à 10 ans (CBOE, sinon Yahoo ; différés jusqu'à 15 min, sans clé), lancé par .github/workflows/macro.yml.
// GitHub saute la plupart des passages programmés pendant la séance (heures chargées) : chaque passage, même tardif, enregistre
// donc la dernière valeur connue (la clôture une fois le marché fermé). En séance, l'app essaie aussi vos clés depuis l'iPhone.
// Écrit dans un petit Gist à part (« carnet-macro.json ») pour que l'app ne retélécharge pas le gros fichier du radar à chaque fois.
const { GIST_TOKEN, FORCE } = typeof process === "undefined" ? {} : process.env;
export const MACRO_FILE = 'carnet-macro.json';
const log = (...a) => console.log(...a);

// Heure de New York : séance 9 h 30 – 16 h, du lundi au vendredi (sert au journal, plus à bloquer l'écriture).
export function nyWindow(ms) {
  const P = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) P[x.type] = x.value;
  const m = +P.hour * 60 + +P.minute;
  return !['Sat', 'Sun'].includes(P.weekday) && m >= 9 * 60 + 25 && m <= 16 * 60 + 45;
}
// Une cotation CBOE → [heure UTC ISO, dernier, clôture de la veille]. Le TNX vaut 10 × le taux (51,21 → 5,121 %).
export function cboeQuote(j, div = 1) {
  const d = j && j.data; if (!d || !(d.current_price > 0)) return null;
  const at = /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(j.timestamp || '') ? j.timestamp.replace(' ', 'T') + 'Z' : new Date().toISOString();
  const prev = d.prev_day_close > 0 ? d.prev_day_close : d.close > 0 && d.price_change != null ? d.current_price - d.price_change : null;
  const r = v => v == null ? null : Math.round(v / div * 1000) / 1000;
  return [at, r(d.current_price), r(prev)];
}
// Une cotation Yahoo (graphique du jour) → même forme. ^TNX de Yahoo est déjà en % (4,978).
export function yahooQuote(j) {
  const m = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta; if (!m || !(m.regularMarketPrice > 0)) return null;
  const prev = m.chartPreviousClose > 0 ? m.chartPreviousClose : m.previousClose > 0 ? m.previousClose : null;
  const r = v => v == null ? null : Math.round(v * 1000) / 1000;
  return [new Date((m.regularMarketTime || Date.now() / 1000) * 1000).toISOString().replace(/\.\d+Z$/, 'Z'), r(m.regularMarketPrice), r(prev)];
}

async function main() {
  if (!GIST_TOKEN) { console.error('Secret GIST_TOKEN manquant.'); process.exit(1); }
  const H = { 'User-Agent': 'Mozilla/5.0 carnet-macro' };
  const cboe = async s => { const r = await fetch(`https://cdn.cboe.com/api/global/delayed_quotes/quotes/${s}.json`, { redirect: 'follow', headers: H, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('CBOE ' + s + ' HTTP ' + r.status); return r.json(); };
  const yahoo = async s => { const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=5m`, { headers: H, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('Yahoo ' + s + ' HTTP ' + r.status); return r.json(); };
  let vix = null, tnx = null, src = 'CBOE';
  try { vix = cboeQuote(await cboe('_VIX')); tnx = cboeQuote(await cboe('_TNX'), 10); } catch (e) { log(e.message); }
  if (!vix) {
    src = 'Yahoo';
    try { vix = yahooQuote(await yahoo('^VIX')); } catch (e) { log(e.message); }
    try { tnx = yahooQuote(await yahoo('^TNX')); } catch (e) { log(e.message); }
  }
  if (!vix && !tnx) { log('CBOE et Yahoo : rien reçu.'); process.exit(1); }
  log(`${src} (${nyWindow(Date.now()) || FORCE === 'true' ? 'séance' : 'hors séance : dernière valeur'}) : VIX ${vix ? vix[1] + ' (veille ' + vix[2] + ')' : '-'} · taux 10 ans ${tnx ? tnx[1] + ' %' : '-'} · ${(vix || tnx)[0]}`);
  const gh = async (path, opts = {}) => {
    const r = await fetch('https://api.github.com' + path, { ...opts, headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + GIST_TOKEN, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'carnet-macro', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
    if (!r.ok) throw new Error('GitHub ' + r.status); return r.json();
  };
  let id = null;
  for (let page = 1; page <= 10 && !id; page++) { const list = await gh('/gists?per_page=100&page=' + page); const g = list.find(x => x.files && x.files[MACRO_FILE]); if (g) id = g.id; if (list.length < 100) break; }
  // Rien de neuf (même valeur, même heure) : pas d'écriture.
  if (id) {
    try { const f = (await gh('/gists/' + id)).files[MACRO_FILE], old = JSON.parse(f.content || '{}');
      if (JSON.stringify([old.vix, old.tnx]) === JSON.stringify([vix, tnx])) { log('Déjà à jour.'); return; } } catch (e) {}
  }
  const body = { description: 'Carnet de positions : VIX et taux 10 ans (robot)', files: { [MACRO_FILE]: { content: JSON.stringify({ v: 1, at: Date.now(), src, vix, tnx }) } } };
  if (id) await gh('/gists/' + id, { method: 'PATCH', body: JSON.stringify(body) });
  else { await gh('/gists', { method: 'POST', body: JSON.stringify({ ...body, public: false }) }); log('Gist secret « carnet-macro.json » créé.'); }
  log('Enregistré.');
}
if (typeof process !== "undefined" && process.argv[1] && process.argv[1].endsWith('macro.mjs')) main().catch(e => { console.error(e.message); process.exit(1); });
