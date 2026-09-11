import fs from 'fs';
import path from 'path';
import chalk from 'chalk';
import axios from 'axios';

export class CLVTracker {
  constructor() {
    this.ledgerPath = path.join(process.cwd(), 'data', 'tracked_bets.json');
    this.apiKey = process.env.ODDS_API_KEY;
    this.baseUrl = 'https://api.the-odds-api.com/v4/sports';
  }

  logBets(bets) {
    let ledger = [];
    if (fs.existsSync(this.ledgerPath)) {
      ledger = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8'));
    }

    let added = 0;
    for (const bet of bets) {
      // Check if we already logged this exact bet
      const exists = ledger.find(b => b.gameId === bet.gameId && b.selection === bet.selection && b.type === bet.type);
      if (!exists) {
        ledger.push({
          ...bet,
          loggedAt: new Date().toISOString(),
          status: 'OPEN'
        });
        added++;
      }
    }

    if (added > 0) {
      fs.writeFileSync(this.ledgerPath, JSON.stringify(ledger, null, 2));
      console.log(chalk.gray(`[CLVTracker] Logged ${added} new +EV bets to the local ledger.`));
    }
  }

  async runCLVReport() {
    if (!fs.existsSync(this.ledgerPath)) {
      console.log(chalk.yellow('No tracked bets found. Run `node index.js --today` first.'));
      return;
    }

    const ledger = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8'));
    const openBets = ledger.filter(b => b.status === 'OPEN');
    
    if (openBets.length === 0) {
      console.log(chalk.yellow('No open bets to track.'));
      return;
    }

    console.log(chalk.blue(`\n[CLVTracker] Polling live market odds for ${openBets.length} open bets...`));

    // Group by league to minimize API calls
    const leagues = [...new Set(openBets.map(b => b.league))];
    const liveOdds = {};

    for (const league of leagues) {
      try {
        const res = await axios.get(`${this.baseUrl}/${league}/odds`, {
          params: {
            apiKey: this.apiKey,
            regions: 'eu,uk',
            bookmakers: 'onexbet',
            markets: 'h2h,totals,spreads',
            oddsFormat: 'decimal'
          }
        });
        liveOdds[league] = res.data;
      } catch (error) {
        console.warn(chalk.yellow(`[CLVTracker] Failed to fetch odds for ${league}: ${error.message}`));
      }
    }

    console.log(chalk.magenta.bold('\n📈 CLOSING LINE VALUE (CLV) REPORT'));
    console.log(chalk.gray('────────────────────────────────────────────────────────────'));

    let totalCLV = 0;
    let beats = 0;

    for (const bet of openBets) {
      const leagueOdds = liveOdds[bet.league] || [];
      const liveGame = leagueOdds.find(g => g.id === bet.gameId);

      if (!liveGame) {
        console.log(chalk.gray(`${bet.selection} (${bet.gameMatchup}) - Game started or missing`));
        continue;
      }

      const bookmaker = liveGame.bookmakers[0];
      if (!bookmaker) continue;

      let currentOdds = null;

      if (bet.type === '1X2') {
        const h2h = bookmaker.markets.find(m => m.key === 'h2h');
        if (h2h) {
          if (bet.selection.includes('Home')) currentOdds = h2h.outcomes.find(o => o.name === liveGame.home_team)?.price;
          if (bet.selection.includes('Away')) currentOdds = h2h.outcomes.find(o => o.name === liveGame.away_team)?.price;
          if (bet.selection.includes('Draw')) currentOdds = h2h.outcomes.find(o => o.name.toLowerCase() === 'draw')?.price;
        }
      } else if (bet.type === 'Total Goals') {
        const totals = bookmaker.markets.find(m => m.key === 'totals');
        if (totals) {
          if (bet.selection.includes('Over')) currentOdds = totals.outcomes.find(o => o.name.toLowerCase() === 'over' && o.point === 2.5)?.price;
          if (bet.selection.includes('Under')) currentOdds = totals.outcomes.find(o => o.name.toLowerCase() === 'under' && o.point === 2.5)?.price;
        }
      } else if (bet.type === 'Asian Handicap') {
        const spreads = bookmaker.markets.find(m => m.key === 'spreads');
        if (spreads) {
          const ptMatch = bet.selection.match(/([+-]?\d+\.?\d*)/);
          const pt = ptMatch ? parseFloat(ptMatch[0]) : null;
          if (bet.selection.includes('Home')) currentOdds = spreads.outcomes.find(o => o.name === liveGame.home_team && o.point === pt)?.price;
          if (bet.selection.includes('Away')) currentOdds = spreads.outcomes.find(o => o.name === liveGame.away_team && o.point === pt)?.price;
        }
      }

      if (!currentOdds) {
        console.log(chalk.gray(`${bet.selection} (${bet.gameMatchup}) - Line no longer offered`));
        continue;
      }

      const clv = (bet.decimalOdds / currentOdds) - 1;
      totalCLV += clv;
      if (clv > 0) beats++;

      const clvPct = (clv * 100).toFixed(2);
      const color = clv > 0 ? chalk.green : (clv < 0 ? chalk.red : chalk.gray);
      const symbol = clv > 0 ? '📈' : (clv < 0 ? '📉' : '➖');

      console.log(`${symbol} ${chalk.white(bet.selection)} (${bet.gameMatchup})`);
      console.log(`   Our Odds: ${chalk.cyan(bet.decimalOdds)} ➔ Current: ${chalk.cyan(currentOdds)} | CLV: ${color((clv > 0 ? '+' : '') + clvPct + '%')}`);
    }

    console.log(chalk.gray('────────────────────────────────────────────────────────────'));
    if (openBets.length > 0) {
      const avgCLV = (totalCLV / openBets.length) * 100;
      const summaryColor = avgCLV > 0 ? chalk.green.bold : chalk.red.bold;
      console.log(`Beating the Closing Line on ${beats}/${openBets.length} bets.`);
      console.log(`Average Portfolio CLV: ${summaryColor((avgCLV > 0 ? '+' : '') + avgCLV.toFixed(2) + '%')}\n`);
    }
  }
}
