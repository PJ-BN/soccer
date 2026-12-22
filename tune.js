// Replays past seasons (football-data.co.uk CSVs in data/history) through the agent's model and betting rules.
// Settings are compared on 2021-24 ("train") and judged on 2024-26 ("test"). Usage: node tune.js
import fs from 'fs';
import { SoccerModel } from './src/soccerModel.js';
import { DataCollector } from './src/dataCollector.js';

const DIR = 'data/history';
const model = new SoccerModel();
const { removeVig } = DataCollector.prototype;
const num = (v) => (Number(v) > 1 ? Number(v) : null);

function book(r, h2h, totals) {
  const o = {};
  const [home, draw, away] = ['H', 'D', 'A'].map(x => num(r[h2h + x]));
  if (home && draw && away) o.h2h = { home, draw, away };
  const over = num(r[`${totals}>2.5`]), under = num(r[`${totals}<2.5`]);
  if (over && under) o.totals = { point: 2.5, over, under };
  return o.h2h ? o : null;
}

export function load(dir = DIR) {
  const rows = [];
  for (const file of fs.readdirSync(dir).filter(f => /^\d{4}_\w+\.csv$/.test(f))) {
    const [head, ...lines] = fs.readFileSync(`${dir}/${file}`, 'latin1').split(/\r?\n/).filter(l => l.replace(/,/g, ''));
    const cols = head.split(',');
    const matches = lines.map(l => Object.fromEntries(l.split(',').map((v, i) => [cols[i], v]))).filter(r => r.FTHG !== '').map(r => {
      const [d, m, y] = r.Date.split('/');
      return { r, utcDate: `${y.length === 2 ? '20' + y : y}-${m}-${d}`, homeTeam: { id: r.HomeTeam }, awayTeam: { id: r.AwayTeam },
        score: { fullTime: { home: +r.FTHG, away: +r.FTAG } } };
    });
    for (const m of matches) {
      const pin = book(m.r, 'PS', 'P');
      if (!pin?.totals) continue;
      const own = model.lambdasFromResults(matches, m.homeTeam.id, m.awayTeam.id, m.utcDate);
      if (!own) continue;
      const fair = removeVig(pin);
      const x = model.solveImpliedXG(fair);
      const close = book(m.r, 'PSC', 'PC');
      rows.push({ season: file.slice(0, 4), league: file.slice(5, -4), own, fair, market: { home: x.lambdaH, away: x.lambdaA }, close: close?.totals ? removeVig(close) : null,
        books: { bet365: book(m.r, 'B365', 'B365'), '1xbet': book(m.r, '1XB', '1XB'), best: book(m.r, 'Max', 'Max') },
        h: +m.r.FTHG, a: +m.r.FTAG });
    }
  }
  return rows;
}

const blend = (m, w) => ({ home: w * m.market.home + (1 - w) * m.own.home, away: w * m.market.away + (1 - w) * m.own.away });
const result = (m) => (m.h > m.a ? 'home' : m.h < m.a ? 'away' : 'draw');
const overUnder = (m) => (m.h + m.a > 2.5 ? 'over' : 'under');
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Average forecast error (log loss) for win/draw/loss and over/under; lower is better. */
export function forecastError(rows, probsOf) {
  const p = rows.map(probsOf);
  return [mean(rows.map((m, i) => -Math.log(p[i].h2h[result(m)]))), mean(rows.map((m, i) => -Math.log(p[i].totals[overUnder(m)])))];
}

/** One best bet per match under the agent's rules, one unit each. */
export function bet(rows, bookName, { w, minEv, guard = true, markets = ['h2h', 'totals'], maxEv = 0.15, floor = 0.45 }) {
  const bets = [];
  for (const m of rows) {
    const odds = m.books[bookName];
    if (!odds) continue;
    const p = model.evaluate(blend(m, w)), mk = model.evaluate(m.market);
    let best = null;
    for (const market of markets) for (const side of market === 'h2h' ? ['home', 'draw', 'away'] : ['over', 'under']) {
      const price = odds[market]?.[side];
      const prob = p[market][side];
      if (!price || prob < floor || (guard && mk[market][side] * price <= 1)) continue;
      const ev = prob * price - 1;
      if (ev >= minEv && ev <= maxEv && (!best || ev > best.ev)) best = { market, side, price, ev };
    }
    if (!best) continue;
    const won = side => side === result(m) || side === overUnder(m);
    bets.push({ ...best, profit: won(best.side) ? best.price - 1 : -1, clv: m.close ? best.price * m.close[best.market][best.side] - 1 : null });
  }
  if (!bets.length) return { n: 0 };
  const roi = mean(bets.map(b => b.profit));
  const clv = bets.filter(b => b.clv != null).map(b => b.clv);
  const se = (xs, mu) => Math.sqrt(mean(xs.map(x => (x - mu) ** 2)) / xs.length);
  return { n: bets.length, roi, roiSe: se(bets.map(b => b.profit), roi), clv: mean(clv), clvSe: se(clv, mean(clv)) };
}

const show = (r) => (r.n ? `${String(r.n).padStart(5)} bets  return ${(r.roi * 100).toFixed(1).padStart(6)}% ±${(r.roiSe * 196).toFixed(1).padStart(4)}  vs closing price ${(r.clv * 100).toFixed(1).padStart(5)}% ±${(r.clvSe * 196).toFixed(1)}` : '    0 bets');

if (process.argv[1]?.endsWith('tune.js')) {
  const rows = load();
  const train = rows.filter(m => m.season < '2425'), test = rows.filter(m => m.season >= '2425');
  console.log(`train ${train.length} matches, test ${test.length} matches`);
  const err = (f) => [train, test].map(s => forecastError(s, f).map(x => x.toFixed(4)).join(' / ')).join('   |   ');
  console.log('\nForecast error, result / goals (train | test)');
  console.log('Pinnacle direct  ', err(m => m.fair));
  for (const w of [0, 0.5, 0.7, 0.8, 0.9, 1]) console.log(`Pinnacle weight ${w}`.padEnd(18), err(m => model.evaluate(blend(m, w))));
  for (const [name, set] of [['TRAIN', train], ['TEST', test]]) for (const b of ['bet365', '1xbet', 'best']) {
    if (!set.some(m => m.books[b])) continue;
    console.log(`\n${name}, prices: ${b}`);
    for (const w of [0.8, 0.9, 1]) for (const minEv of [0.01, 0.03, 0.05]) console.log(` weight ${w} min edge ${minEv}`, show(bet(set, b, { w, minEv })));
  }
  console.log('\nBy market, weight 0.8, min edge 0.03');
  for (const [name, set] of [['TRAIN', train], ['TEST', test]]) for (const b of ['bet365', 'best']) for (const mk of ['h2h', 'totals']) console.log(name, b.padEnd(7), mk.padEnd(7), show(bet(set, b, { w: 0.8, minEv: 0.03, markets: [mk] })));
}
