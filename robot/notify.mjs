// Un seul message le soir : toutes les notifications du robot regroupées, la plus importante d'abord (une seule vibration).
// Priorité haute seulement s'il y a un stop touché. Une seule notification à envoyer : envoyée telle quelle.
// nb : version ntfy, sans les montants du compte (champ nb de chaque notification quand il existe).
const ORDER = [['hitnow', 'Stop touché'], ['risk', 'Risque'], ['stops', 'Stops à remonter'], ['radar', 'Croisements'], ['earn', 'Résultats'],
  ['eu', 'Cours Europe manquant'], ['week', 'Bilan de la semaine'], ['weak', 'Labo'], ['lab', 'Labo'], ['test', 'Test']];
const kind = p => { const t = p.tag || ''; const i = ORDER.findIndex(([k]) => t === k || t.startsWith(k + '-')); return i < 0 ? ORDER.length : i; };
const pl = (n, one, many) => `${n} ${n > 1 ? many : one}`;
function headOf(p) {
  const k = (ORDER[kind(p)] || [''])[0], n = p.badge || 0;
  if (k === 'hitnow') return pl(n || 1, 'stop touché', 'stops touchés');
  if (k === 'stops') return pl(n || 1, 'stop à remonter', 'stops à remonter');
  if (k === 'radar') return n ? pl(n, 'croisement', 'croisements') : 'radar';
  return { risk: 'limite de risque', earn: 'résultats', eu: 'cours Europe', week: 'bilan', weak: 'Labo', lab: 'Labo', test: 'test' }[k] || p.title;
}
export function digest(payloads, nb, ls) {
  const txt = p => String(nb ? p.nb || p.body : p.body || '');
  if (payloads.length <= 1) return payloads.map(p => Object.assign({}, p, { body: txt(p), hot: kind(p) === 0 }));
  const ps = [...payloads].sort((a, b) => kind(a) - kind(b)), body = [];
  for (const p of ps) {
    const label = kind(p) < ORDER.length ? ORDER[kind(p)][1] : p.title;
    const lines = txt(p).split('\n').filter(l => l.trim() && !/à vous de voir\.?$/.test(l));
    if (lines.length === 1) { body.push(`${label} : ${lines[0]}`); continue; }
    body.push(label + ' :', ...lines.slice(0, 5).map(l => '· ' + l));
    if (lines.length > 5) body.push(`· + ${lines.length - 5} autre(s) dans l’app`);
  }
  const heads = [...new Set(ps.map(headOf))];
  return [{ title: 'Ce soir · ' + heads.slice(0, 3).join(' · ') + (heads.length > 3 ? ' …' : ''), body: body.join('\n'), tag: 'soir-' + ls, url: './#dash',
    badge: ps.reduce((a, p) => a + (p.badge || 0), 0) || undefined, hot: ps.some(p => kind(p) === 0) }];
}
