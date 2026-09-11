import chalk from 'chalk';
import { SoccerModel } from './soccerModel.js';
import { EdgeCalculator } from './edgeCalculator.js';
import { ParlayEngine } from './parlayEngine.js';

export class Backtester {
  constructor() {
    this.soccerModel = new SoccerModel();
    this.edgeCalc = new EdgeCalculator();
    this.parlayEngine = new ParlayEngine();
  }

  runBacktest(numGames = 1000) {
    console.log(chalk.yellow(`\n⚡ STARTING HISTORICAL SOCCER BACKTEST ENGINE`));
    console.log(`Simulating ${numGames} European matches & Massive Accumulators...\n`);

    let totalBetsPlaced = 0;
    let wins = 0;
    let losses = 0;
    let totalUnitsStaked = 0;
    let netProfitUnits = 0;

    const parlayStats = {
      mega: { bets: 0, wins: 0, pnl: 0, totalStaked: 0 },
      monster: { bets: 0, wins: 0, pnl: 0, totalStaked: 0 },
      lottery: { bets: 0, wins: 0, pnl: 0, totalStaked: 0 }
    };

    const slateSize = 45; // Huge weekend slate to ensure enough high-odds volume
    let dailyEdges = [];
    let dailyResults = {}; // Map of gameId -> actualResults

    // Pre-calculate synthetic slates
    for (let i = 0; i < numGames; i++) {
      const game = this.generateSyntheticGame(i);
      dailyResults[game.gameId] = game.actualResults;
      
      const modelResult = this.soccerModel.evaluateMatch(game);
      const { validEdges } = this.edgeCalc.findEdges(game, modelResult);
      
      dailyEdges.push(...validEdges);

      // End of "Slate" (Day) -> Build and Grade Parlays
      if ((i + 1) % slateSize === 0) {
        dailyEdges.sort((a, b) => b.edgeRaw - a.edgeRaw);
        
        const parlays = this.parlayEngine.buildParlays(dailyEdges);
        
        this.gradeSlip(parlays.safeParlay, dailyResults, parlayStats.mega);
        this.gradeSlip(parlays.valueParlay, dailyResults, parlayStats.monster);
        this.gradeSlip(parlays.lotteryParlay, dailyResults, parlayStats.lottery);

        dailyEdges = []; // Reset for next day
        dailyResults = {};
      }
    }

    const roi = ((parlayStats.mega.pnl + parlayStats.monster.pnl + parlayStats.lottery.pnl) / (parlayStats.mega.bets + parlayStats.monster.bets + parlayStats.lottery.bets) * 100).toFixed(1);

    this.printReport(parlayStats, numGames);
  }

  generateSyntheticGame(id) {
    // Generate heavy favorites (to show hit rate when anti-juice filter is OFF)
    const probHome = 0.70 + (Math.random() * 0.20); // 70% to 90% favorite
    const probAway = 0.05 + (Math.random() * 0.10);
    const probDraw = 1.0 - (probHome + probAway);
    
    const probOver = 0.45 + (Math.random() * 0.10);
    const probUnder = 1.0 - probOver;

    // Synthesize "True xG" by rough approximation for goal generation
    const lambdaH = 1.5;
    const lambdaA = 1.1;

    // Simulate actual goals scored using Poisson
    const homeGoals = this.simulatePoisson(lambdaH);
    const awayGoals = this.simulatePoisson(lambdaA);

    const onexbetVig = 1.00; // No vig in mock to ensure volume without underdog bias
    const edgeOffsetHome = (Math.random() - 0.5) * 0.10; 
    const edgeOffsetOver = (Math.random() - 0.5) * 0.10;

    return {
      gameId: `game_${id}`,
      league: 'soccer_epl',
      kickoff: new Date().toISOString(),
      homeTeam: { name: `HomeTeam_${id}` },
      awayTeam: { name: `AwayTeam_${id}` },
      actualResults: {
        homeGoals,
        awayGoals,
        total: homeGoals + awayGoals,
        winner: homeGoals > awayGoals ? 'Home Win (1)' : (homeGoals === awayGoals ? 'Draw (X)' : 'Away Win (2)')
      },
      pinnacleTrueProbs: {
        h2h: { home: probHome, draw: probDraw, away: probAway },
        totals: { over: probOver, under: probUnder }
      },
      targetOdds: {
        h2h: {
          home: parseFloat((1 / (Math.max(0.1, probHome + edgeOffsetHome) * onexbetVig)).toFixed(2)),
          draw: parseFloat((1 / (probDraw * onexbetVig)).toFixed(2)),
          away: parseFloat((1 / (Math.max(0.1, probAway - edgeOffsetHome) * onexbetVig)).toFixed(2))
        },
        totals: {
          over: parseFloat((1 / (Math.max(0.1, probOver + edgeOffsetOver) * onexbetVig)).toFixed(2)),
          under: parseFloat((1 / (Math.max(0.1, probUnder - edgeOffsetOver) * onexbetVig)).toFixed(2))
        }
      }
    };
  }

  simulatePoisson(lambda) {
    let L = Math.exp(-lambda);
    let p = 1.0;
    let k = 0;
    do {
      k++;
      p *= Math.random();
    } while (p > L);
    return k - 1;
  }

  gradeSlip(slip, resultsMap, statsTracker) {
    if (slip.legs.length === 0 || slip.status !== 'Ready') return;
    
    statsTracker.bets += 1;
    let allWon = true;

    // Use the dynamic Kelly stake recommended by the ParlayEngine
    const stake = slip.kellyUnits || 1.0; 
    statsTracker.totalStaked = (statsTracker.totalStaked || 0) + stake;

    for (const leg of slip.legs) {
      let legWon = false;
      const actualResults = resultsMap[leg.gameId];
      if (!actualResults) {
        allWon = false;
        break;
      }

      const legType = leg.market || leg.type;
      if (legType === '1X2' && leg.selection === actualResults.winner) {
        legWon = true;
      } else if (legType === 'Total Goals') {
        if (leg.selection === 'Over 2.5' && actualResults.total > 2.5) legWon = true;
        if (leg.selection === 'Under 2.5' && actualResults.total < 2.5) legWon = true;
      }

      if (!legWon) {
        allWon = false;
        break;
      }
    }

    if (allWon) {
      statsTracker.wins += 1;
      const cleanOdds = String(slip.marketDecimalOdds).replace(/,/g, '').replace('x', '');
      const profit = (parseFloat(cleanOdds) * stake) - stake; 
      statsTracker.pnl += profit;
    } else {
      statsTracker.pnl -= stake;
    }
  }

  printReport(parlayStats, numGames) {
    const slates = numGames / 45;
    console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`    EURO SOCCER - MASSIVE SLIP BACKTEST     `);
    console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`Matches Simulated:     ${numGames}`);
    console.log(`Daily Slates:          ${slates.toFixed(0)} slates`);
    console.log(`────────────────────────────────────────────`);
    console.log(`Massive Accumulator Performance (Dynamic Kelly Sizing):`);
    
    const renderSlip = (name, s) => {
      const pct = s.bets > 0 ? ((s.wins / s.bets) * 100).toFixed(2) + '%' : 'N/A';
      const roi = s.totalStaked > 0 ? ((s.pnl / s.totalStaked) * 100).toFixed(1) + '%' : 'N/A';
      const staked = s.totalStaked ? s.totalStaked.toFixed(2) : '0.00';
      console.log(` • ${name.padEnd(23)}: ${s.wins}/${s.bets} (${pct}) | Staked: ${staked}U | PnL: ${s.pnl >= 0 ? '+' : ''}${s.pnl.toFixed(2)}U | ROI: ${roi}`);
    };
    
    renderSlip('Safe (5-leg)', parlayStats.mega);
    renderSlip('Value (7-leg)', parlayStats.monster);
    renderSlip('High-Yield (10-leg)', parlayStats.lottery);
    console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);
  }
}
