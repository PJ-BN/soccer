import { Command } from 'commander';
import chalk from 'chalk';
import dotenv from 'dotenv';
import { FundamentalCollector } from './src/fundamentalCollector.js';
import { PredictiveAnalyst } from './src/predictiveAnalyst.js';
import { ParlayEngine } from './src/parlayEngine.js';
import { HtmlReporter } from './src/htmlReporter.js';

dotenv.config();

const program = new Command();

program
  .name('euro-soccer-agent')
  .description('AI Predictive Analyst for European Soccer')
  .version('2.0.0')
  .option('-t, --today', 'Analyze matches kicking off in the next 24 hours')
  .option('-w, --week', 'Analyze matches kicking off in the next 7 days');

program.parse(process.argv);
const options = program.opts();

if (options.today && options.week) {
  console.error(chalk.red('Pass either --today or --week, not both.'));
  process.exit(1);
}

const mode = options.week ? 'week' : 'today';
const windowHours = mode === 'week' ? 24 * 7 : 24;
const legTargets = mode === 'week' ? [30] : [5, 7, 9];

async function main() {
  console.log(chalk.bold.green(`\n⚽ EUROPEAN SOCCER AI PREDICTIVE ANALYST`));
  console.log(chalk.gray(`Mode: ${mode === 'week' ? 'Next 7 days' : 'Next 24 hours'} | Only showing picks with >75% confidence\n`));

  const dataCollector = new FundamentalCollector();
  const analyst = new PredictiveAnalyst();
  const parlayEngine = new ParlayEngine();

  console.log(chalk.cyan(`\n[System] Pulling latest football fundamentals...`));
  const data = await dataCollector.getDailyData(windowHours);

  if (!data || data.fixtures.length === 0) {
    console.log(chalk.yellow(`\nNo top league matches found in this window. Exiting.`));
    return;
  }

  const allPredictions = [];

  console.log(chalk.cyan(`\n[System] Commencing deep tactical AI analysis on ${data.fixtures.length} matches...`));

  for (const fixture of data.fixtures) {
    const pred = await analyst.analyzeMatch(fixture, data.standingsByCompetition);
    if (pred) {
      pred.gameId = fixture.id;
      pred.gameMatchup = `${fixture.homeTeam.name} vs ${fixture.awayTeam.name}`;
      pred.league = fixture.competitionName;
      pred.decimalOdds = 'TBD';
      pred.modelProb = `${pred.confidence}%`;
      pred.edgePct = 'N/A';
      pred.kellyRaw = '1.0';

      allPredictions.push(pred);
    }
    await new Promise(r => setTimeout(r, 500));
  }

  const qualifyingPredictions = allPredictions
    .filter(p => p.confidence > 75)
    .sort((a, b) => b.confidence - a.confidence);

  console.log(chalk.bold.magenta(`\n🔥 TOP AI ANALYST PICKS (Confidence > 75%)`));
  console.log(`────────────────────────────────────────────────────────────`);
  if (qualifyingPredictions.length === 0) {
    console.log(chalk.yellow(`No picks cleared the 75% confidence bar this run.\n`));
  }
  qualifyingPredictions.slice(0, 15).forEach((pred, idx) => {
    console.log(`${idx + 1}. ${pred.selection} (${pred.gameMatchup}) [${pred.league}]`);
    console.log(`   Predicted Score: ${pred.scoreline} | Confidence: ${pred.confidence}%`);
    console.log(`   Rationale: ${chalk.gray(pred.rationale)}\n`);
  });

  const slips = parlayEngine.buildParlays(allPredictions, legTargets);

  console.log(chalk.bold.cyan(`\n🎟️ RECOMMENDED ${mode === 'week' ? 'WEEKLY SLIP' : 'ACCUMULATORS'}`));
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);

  const renderSlip = (slip) => {
    console.log(chalk.bold(slip.name) + ` — AI Confidence: ${slip.combinedModelProb}`);
    if (slip.status === 'Insufficient Matches') {
      console.log(`  [No matches cleared 75% confidence to build this slip]\n`);
      return;
    }
    if (slip.legCount < slip.targetLegCount) {
      console.log(chalk.gray(`  [Only ${slip.legCount}/${slip.targetLegCount} legs cleared 75% confidence - shipping a smaller slip]`));
    }
    slip.legs.forEach((leg, i) => {
      console.log(`  ${i + 1}. ${leg.selection} (${leg.gameMatchup}) [Confidence: ${leg.confidence}%]`);
    });
    console.log(`  Rec. Stake: ${chalk.green(slip.recommendedStake)} \n`);
  };

  slips.forEach(renderSlip);

  const allSorted = [...allPredictions].sort((a, b) => b.confidence - a.confidence);
  console.log(chalk.bold.blue(`\n📋 ALL ${allSorted.length} GAMES ANALYZED THIS ${mode === 'week' ? 'WEEK' : 'PERIOD'} (every bet, any confidence)`));
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  allSorted.forEach((pred, idx) => {
    const flag = pred.confidence > 75 ? chalk.green('✓') : chalk.gray('·');
    console.log(`${flag} ${idx + 1}. ${pred.selection} (${pred.gameMatchup}) [${pred.league}] — ${pred.confidence}% | Score: ${pred.scoreline}`);
  });

  // Generate HTML Dashboard
  const htmlReporter = new HtmlReporter();
  const dashboardPath = htmlReporter.generateDashboard(qualifyingPredictions, slips, allSorted);
  console.log(chalk.bold.yellow(`\n📊 HTML Dashboard Generated:`));
  console.log(`   file:///${dashboardPath.replace(/\\/g, '/')}\n`);
}

main().catch(err => {
  console.error(chalk.red(`Fatal Error: ${err.message}`));
});
