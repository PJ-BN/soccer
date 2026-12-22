import chalk from 'chalk';
import { SoccerModel } from './soccerModel.js';

/**
 * Walk-forward replay: each finished league match is forecast using only earlier results.
 * This tests the goals model alone. Past prices aren't available, so it says nothing about profit.
 */
export function backtest(season) {
  const model = new SoccerModel();
  const stats = { matches: 0, modelLoss: 0, baseLoss: 0, buckets: { 0.55: null, 0.65: null, 0.75: null } };
  for (const t of Object.keys(stats.buckets)) stats.buckets[t] = { picks: 0, won: 0, expected: 0 };

  for (const [code, matches] of Object.entries(season)) {
    if (code === 'CL') continue; // too few games per team
    const finished = matches.filter(m => m.status === 'FINISHED').sort((a, b) => a.utcDate.localeCompare(b.utcDate));
    for (const m of finished) {
      const lambdas = model.lambdasFromResults(finished, m.homeTeam.id, m.awayTeam.id, m.utcDate);
      if (!lambdas) continue;
      const { home, away } = m.score.fullTime;
      const outcome = home > away ? 'home' : home < away ? 'away' : 'draw';
      const p = model.evaluate(lambdas);

      const earlier = finished.filter(e => e.utcDate < m.utcDate);
      const same = earlier.filter(e => Math.sign(e.score.fullTime.home - e.score.fullTime.away) === Math.sign(home - away)).length;
      stats.matches++;
      stats.modelLoss -= Math.log(p.h2h[outcome]);
      stats.baseLoss -= Math.log(Math.max(same, 1) / earlier.length);

      const [best] = [
        [p.h2h.home, outcome === 'home'], [p.h2h.draw, outcome === 'draw'], [p.h2h.away, outcome === 'away'],
        [p.totals.over, home + away > 2.5], [p.totals.under, home + away < 2.5]
      ].sort((a, b) => b[0] - a[0]);
      for (const [t, b] of Object.entries(stats.buckets)) {
        if (best[0] > Number(t)) { b.picks++; b.won += best[1]; b.expected += best[0]; }
      }
    }
  }
  stats.modelLoss /= stats.matches;
  stats.baseLoss /= stats.matches;
  return stats;
}

export function runBacktest(season) {
  const s = backtest(season);
  if (!s.matches) return console.log(chalk.yellow('Not enough finished matches this season yet.'));
  console.log(chalk.bold(`\nGoals model on ${s.matches} real matches this season`));
  console.log(`Win/draw/loss error (lower is better): model ${s.modelLoss.toFixed(3)}, league averages ${s.baseLoss.toFixed(3)}`);
  for (const [t, b] of Object.entries(s.buckets)) {
    if (b.picks) console.log(`Picks above ${Math.round(t * 100)}%: ${b.picks}, expected ${(b.expected / b.picks * 100).toFixed(0)}% to win, actually won ${(b.won / b.picks * 100).toFixed(0)}%`);
  }
  console.log(chalk.gray('Tests the goals model only, not Claude, bookmaker prices or profit.\n'));
}
