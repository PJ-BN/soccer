import { Command } from 'commander';
import chalk from 'chalk';
import 'dotenv/config';
import { FundamentalCollector } from './src/fundamentalCollector.js';
import { DataCollector, ODDS_LEAGUES } from './src/dataCollector.js';
import { SoccerModel } from './src/soccerModel.js';
import { PredictiveAnalyst } from './src/predictiveAnalyst.js';
import { EdgeCalculator } from './src/edgeCalculator.js';
import { ParlayEngine, stakeText } from './src/parlayEngine.js';
import { CLVTracker } from './src/clvTracker.js';
import { runBacktest } from './src/backtester.js';
import { HtmlReporter } from './src/htmlReporter.js';
import { findSameMatch } from './src/teamMatch.js';

const CONCURRENCY = 4;
const MARKET_WEIGHT = 0.8; // Pinnacle's price is a stronger forecast than season results, so it leads the blend

const program = new Command();
program
  .name('euro-soccer-agent')
  .description('Value finder for European soccer, reviewed by Claude')
  .version('3.0.0')
  .option('-t, --today', 'Analyze matches kicking off in the next 24 hours (default)')
  .option('-w, --week', 'Analyze matches kicking off in the next 7 days')
  .option('--no-ai', 'Show model numbers only: skips Claude and recommends no bets')
  .option('--record', 'Grade logged bets and show results so far')
  .option('--clv', 'Compare open bets with current prices')
  .option('--backtest', "Replay this season's finished matches through the goals model");
program.parse(process.argv);
const options = program.opts();

if (options.today && options.week) {
  console.error(chalk.red('Pass either --today or --week, not both.'));
  process.exit(1);
}

const pct = (n, digits = 0) => `${(n * 100).toFixed(digits)}%`;

/** Run `fn` over items, at most `limit` at a time. */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }));
  return results;
}

/** Expected goals from Pinnacle alone, and blended with season results. */
function baseline(model, fixture, seasonMatches, game) {
  const own = model.lambdasFromResults(seasonMatches, fixture.homeTeam.id, fixture.awayTeam.id, fixture.utcDate);
  if (!game?.pinnacleTrueProbs?.h2h) return { market: null, base: own };
  const { lambdaH, lambdaA } = model.solveImpliedXG(game.pinnacleTrueProbs);
  const market = { home: lambdaH, away: lambdaA };
  if (!own) return { market, base: market };
  const blend = (side) => MARKET_WEIGHT * market[side] + (1 - MARKET_WEIGHT) * own[side];
  return { market, base: { home: blend('home'), away: blend('away') } };
}

async function main() {
  const collector = new FundamentalCollector();
  const tracker = new CLVTracker();

  if (options.clv) return tracker.runCLVReport();

  console.log(chalk.cyan('[System] Getting season results and fixtures...'));
  const season = await collector.getSeason();
  if (options.backtest) return runBacktest(season);

  tracker.grade(season);
  if (options.record) return tracker.printRecord(season);

  const hours = options.week ? 24 * 7 : 24;
  const fixtures = collector.upcoming(season, hours);
  if (fixtures.length === 0) {
    console.log(chalk.yellow(`\nNo matches in the next ${options.week ? '7 days' : '24 hours'}.`));
    return;
  }

  let games = [];
  try {
    const codes = [...new Set(fixtures.map(f => f.competitionCode))];
    games = await new DataCollector().fetchUpcomingMatches(hours, codes);
  } catch (error) {
    console.log(chalk.yellow(`[Odds] ${error.message} Continuing without prices, so no bets can be recommended.`));
  }

  const model = new SoccerModel();
  const edges = new EdgeCalculator();
  const analyst = options.ai ? new PredictiveAnalyst() : null;
  console.log(chalk.cyan(`[System] Analyzing ${fixtures.length} matches${analyst ? ', reviewed by Claude Opus 5.6' : ''}...`));

  const analyzed = await mapLimit(fixtures, CONCURRENCY, async (f) => {
    const seasonMatches = season[f.competitionCode];
    const matchup = `${f.homeTeam.name} vs ${f.awayTeam.name}`;
    const game = findSameMatch(
      { home: f.homeTeam.name, away: f.awayTeam.name, kickoff: f.utcDate },
      games.filter(g => g.code === f.competitionCode)
    );
    const { market, base } = baseline(model, f, seasonMatches, game);
    if (!base) {
      console.log(chalk.gray(` · ${matchup}: skipped, no price and too few results`));
      return null;
    }

    const usesMarket = Boolean(market);
    const review = analyst && await analyst.analyzeMatch({
      id: f.id,
      matchup,
      competition: f.competitionName,
      kickoff: f.utcDate,
      form: `${f.homeTeam.name}: ${collector.recentForm(seasonMatches, f.homeTeam.id)}. ${f.awayTeam.name}: ${collector.recentForm(seasonMatches, f.awayTeam.id)}`,
      lambdas: base,
      usesMarket
    });
    const final = review
      ? { home: base.home * (1 + review.homeGoalsAdjPct / 100), away: base.away * (1 + review.awayGoalsAdjPct / 100) }
      : base;

    const o = game?.targetOdds;
    const before = model.evaluate(base, o);
    const probs = model.evaluate(final, o);
    console.log(` ${chalk.green('✓')} ${matchup}${review ? '' : chalk.gray(' (no AI review)')}`);

    const goals = o?.totals?.point === 2.5 ? o.totals : null;
    const [likely] = [
      { selection: 'Home Win', prob: probs.h2h.home, decimalOdds: o?.h2h?.home },
      { selection: 'Draw', prob: probs.h2h.draw, decimalOdds: o?.h2h?.draw },
      { selection: 'Away Win', prob: probs.h2h.away, decimalOdds: o?.h2h?.away },
      { selection: 'Over 2.5', prob: probs.totals.over, decimalOdds: goals?.over },
      { selection: 'Under 2.5', prob: probs.totals.under, decimalOdds: goals?.under }
    ].sort((a, b) => b.prob - a.prob);

    const shared = {
      gameId: f.id,
      gameMatchup: matchup,
      league: f.competitionName,
      code: f.competitionCode,
      kickoff: f.utcDate,
      scoreline: probs.scoreline,
      rationale: review
        ? [review.rationale, ...review.keyNews.map(n => `• ${n}`)].join('\n')
        : 'Model numbers only; team news was not checked.'
    };
    return {
      shared, before, probs,
      likely: { ...shared, ...likely, ev: likely.decimalOdds ? likely.prob * likely.decimalOdds - 1 : null },
      // A bet needs both a sharp price to compare against and a team-news check.
      bets: review && usesMarket
        ? edges.findEdges(game, probs, model.evaluate(market, o)).map(b => ({ ...shared, ...b, oddsId: game.oddsId, oddsLeague: ODDS_LEAGUES[f.competitionCode] }))
        : []
    };
  });

  const done = analyzed.filter(Boolean);
  // Bets on the same match are correlated, so keep only the best one per match.
  const bets = done.map(d => d.bets[0]).filter(Boolean).sort((a, b) => b.ev - a.ev);
  const all = done.map(d => d.likely).sort((a, b) => b.prob - a.prob);
  const slips = new ParlayEngine().buildParlays(bets, options.week ? [30] : [5, 7, 9]);

  if (analyst) {
    tracker.logBets(bets);
    tracker.logForecasts(done);
  }

  console.log(chalk.bold.magenta('\n🔥 VALUE BETS (1xBet price beats our probability)'));
  if (bets.length === 0) console.log(chalk.yellow(analyst ? 'None. No bet is the right bet when nothing is mispriced.' : 'Not checked: bets need the Claude team-news review.'));
  bets.forEach((b, i) => {
    console.log(`${i + 1}. ${chalk.bold(b.selection)} @ ${b.decimalOdds}  ${b.gameMatchup} [${b.league}]`);
    console.log(`   Our chance ${pct(b.prob)} | Edge ${chalk.green('+' + pct(b.ev, 1))} | Stake ${stakeText(b.stakePct)}`);
    console.log(chalk.gray(`   ${b.rationale.split('\n')[0]}`));
  });

  if (slips.length) console.log(chalk.bold.cyan('\n🎟️  ACCUMULATORS'));
  slips.forEach(s => {
    console.log(`${chalk.bold(s.name)} @ ${s.marketDecimalOdds} | ${s.description} Stake ${s.recommendedStake}`);
    s.legs.forEach((l, i) => console.log(`  ${i + 1}. ${l.selection} @ ${l.decimalOdds} (${l.gameMatchup})`));
  });

  console.log(chalk.bold.blue('\n📋 ALL MATCHES (most likely outcome, not a bet)'));
  all.forEach(p => {
    const price = p.decimalOdds ? `@ ${p.decimalOdds}, edge ${pct(p.ev, 1)}` : 'no price';
    console.log(` ${pct(p.prob).padStart(4)} ${p.selection.padEnd(9)} ${p.gameMatchup} [${p.league}] ${chalk.gray(`${price}, likely ${p.scoreline}`)}`);
  });

  const file = new HtmlReporter().generateDashboard(bets, slips, all);
  console.log(chalk.bold.yellow(`\n📊 Dashboard: file:///${file.replace(/\\/g, '/')}\n`));
}

main().catch(err => {
  console.error(chalk.red(`\nStopped: ${err.message}`));
  process.exit(1);
});
