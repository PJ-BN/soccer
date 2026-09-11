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
  .option('-t, --today', 'Analyze upcoming European matches using AI', true);

program.parse(process.argv);
const options = program.opts();

async function main() {
  console.log(chalk.bold.green(`\n⚽ EUROPEAN SOCCER AI PREDICTIVE ANALYST`));

  if (options.today) {
    const dataCollector = new FundamentalCollector();
    const analyst = new PredictiveAnalyst();
    const parlayEngine = new ParlayEngine();

    console.log(chalk.cyan(`\n[System] Pulling latest football fundamentals...`));
    const data = await dataCollector.getDailyData();
    
    if (!data || data.fixtures.length === 0) {
      console.log(chalk.yellow(`\nNo top league matches found in the next 48 hours. Exiting.`));
      return;
    }

    const allPredictions = [];
    
    console.log(chalk.cyan(`\n[System] Commencing deep tactical AI analysis on ${data.fixtures.length} matches...`));
    
    // We limit to max 20 to keep execution time under 2 minutes
    const matchesToAnalyze = data.fixtures.slice(0, 20);
    
    for (const fixture of matchesToAnalyze) {
      const pred = await analyst.analyzeMatch(fixture, data.standings, data.injuries);
      if (pred) {
        // Add context for the slip builder
        pred.gameId = fixture.fixture.id;
        pred.gameMatchup = `${fixture.teams.home.name} vs ${fixture.teams.away.name}`;
        pred.league = fixture.league.name;
        pred.decimalOdds = 'TBD';
        pred.modelProb = `${pred.confidence}%`;
        pred.edgePct = 'N/A';
        pred.kellyRaw = '1.0';
        
        allPredictions.push(pred);
      }
      // Brief pause
      await new Promise(r => setTimeout(r, 1000));
    }

    allPredictions.sort((a, b) => b.confidence - a.confidence);

    console.log(chalk.bold.magenta(`\n🔥 TOP AI ANALYST PICKS`));
    console.log(`────────────────────────────────────────────────────────────`);
    allPredictions.slice(0, 10).forEach((pred, idx) => {
      console.log(`${idx + 1}. ${pred.selection} (${pred.gameMatchup}) [${pred.league}]`);
      console.log(`   Predicted Score: ${pred.scoreline} | Confidence: ${pred.confidence}%`);
      console.log(`   Rationale: ${chalk.gray(pred.rationale)}\n`);
    });

    const parlays = parlayEngine.buildParlays(allPredictions);

    console.log(chalk.bold.cyan(`\n🎟️ RECOMMENDED ACCUMULATORS`));
    console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    
    const renderSlip = (slip) => {
      console.log(chalk.bold(slip.name) + ` — AI Confidence: ${slip.combinedModelProb}`);
      if (slip.status === 'Insufficient Matches') {
        console.log(`  [Not enough valid matches analyzed to build this slip today]\n`);
        return;
      }
      slip.legs.forEach((leg, i) => {
        console.log(`  ${i + 1}. ${leg.selection} (${leg.gameMatchup}) [Confidence: ${leg.confidence}%]`);
      });
      console.log(`  Rec. Stake: ${chalk.green(slip.recommendedStake)} \n`);
    };

    renderSlip(parlays.safeParlay);
    renderSlip(parlays.valueParlay);
    renderSlip(parlays.lotteryParlay);

    // Generate HTML Dashboard
    const htmlReporter = new HtmlReporter();
    const dashboardPath = htmlReporter.generateDashboard(allPredictions, parlays);
    console.log(chalk.bold.yellow(`\n📊 HTML Dashboard Generated:`));
    console.log(`   file:///${dashboardPath.replace(/\\/g, '/')}\n`);
  }
}

main().catch(err => {
  console.error(chalk.red(`Fatal Error: ${err.message}`));
});
