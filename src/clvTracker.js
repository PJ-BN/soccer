import fs from 'fs';
import path from 'path';
import chalk from 'chalk';
import axios from 'axios';
import { ODDS_LEAGUES } from './dataCollector.js';
import { findSameMatch } from './teamMatch.js';

/** WON, LOST or VOID (stake refunded). */
export function settle(selection, home, away) {
  const handicap = selection.match(/^(Home|Away) ([+-]?\d+(?:\.\d+)?)$/);
  if (handicap) {
    const margin = (handicap[1] === 'Home' ? home - away : away - home) + Number(handicap[2]);
    return margin > 0 ? 'WON' : margin < 0 ? 'LOST' : 'VOID';
  }
  const total = selection.match(/^(Over|Under) (\d+(?:\.\d+)?)$/);
  if (total) {
    const diff = (home + away - Number(total[2])) * (total[1] === 'Over' ? 1 : -1);
    return diff > 0 ? 'WON' : diff < 0 ? 'LOST' : 'VOID';
  }
  const won = {
    'Home Win': home > away, Draw: home === away, 'Away Win': away > home
  }[selection.replace(/ \([12X]\)$/, '')];
  if (won === undefined) throw new Error(`Cannot grade unknown selection: ${selection}`);
  return won ? 'WON' : 'LOST';
}

export class CLVTracker {
  constructor() {
    this.ledgerPath = path.join(process.cwd(), 'data', 'tracked_bets.json');
    this.forecastPath = path.join(process.cwd(), 'data', 'forecasts.json');
    this.apiKey = process.env.ODDS_API_KEY;
    this.baseUrl = 'https://api.the-odds-api.com/v4/sports';
  }

  read(file) {
    // Only a missing file means "empty": a corrupt ledger must stop the run, not be overwritten.
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  }

  logBets(bets) {
    const ledger = this.read(this.ledgerPath) || [];
    let added = 0;
    for (const bet of bets) {
      // One bet per match: a rerun with moved prices must not add a second position.
      if (ledger.some(b => b.fixtureId === bet.gameId)) continue;
      ledger.push({
        gameId: bet.oddsId, // The Odds API id, used by the price comparison
        fixtureId: bet.gameId,
        code: bet.code,
        league: bet.oddsLeague,
        gameMatchup: bet.gameMatchup,
        kickoff: bet.kickoff,
        type: bet.type,
        selection: bet.selection,
        decimalOdds: bet.decimalOdds,
        prob: bet.prob,
        ev: bet.ev,
        stakePct: bet.stakePct,
        loggedAt: new Date().toISOString(),
        status: 'OPEN'
      });
      added++;
    }
    if (added > 0) {
      fs.writeFileSync(this.ledgerPath, JSON.stringify(ledger, null, 2));
      console.log(chalk.gray(`[Tracker] Logged ${added} new bets.`));
    }
  }

  /** Keep each match's forecast before and after Claude's adjustment, to measure whether Claude helps. */
  logForecasts(analyzed) {
    const log = this.read(this.forecastPath) || {};
    for (const { shared, before, probs } of analyzed) {
      log[shared.gameId] = { code: shared.code, matchup: shared.gameMatchup, before: before.h2h, after: probs.h2h };
    }
    fs.writeFileSync(this.forecastPath, JSON.stringify(log, null, 2));
  }

  grade(season) {
    const ledger = this.read(this.ledgerPath);
    if (!ledger) return;
    const finished = Object.entries(season).flatMap(([code, ms]) => ms
      .filter(m => m.status === 'FINISHED')
      .map(m => ({ code, id: m.id, home: m.homeTeam.name, away: m.awayTeam.name, kickoff: m.utcDate, score: m.score })));

    let graded = 0;
    for (const bet of ledger) {
      if (bet.status !== 'OPEN') continue;
      const [home, away] = bet.gameMatchup.split(' vs ');
      const match = bet.fixtureId
        ? finished.find(m => m.id === bet.fixtureId)
        : findSameMatch({ home, away, kickoff: bet.kickoff }, finished.filter(m => ODDS_LEAGUES[m.code] === bet.league));
      if (!match) continue;
      // Bets settle on 90 minutes, so ignore extra time and penalties
      const goals = match.score.regularTime ?? match.score.fullTime;
      bet.status = settle(bet.selection, goals.home, goals.away);
      bet.result = `${goals.home}-${goals.away}`;
      graded++;
    }
    if (graded > 0) {
      fs.writeFileSync(this.ledgerPath, JSON.stringify(ledger, null, 2));
      console.log(chalk.gray(`[Tracker] Graded ${graded} bets.`));
    }
  }

  printRecord(season) {
    const ledger = this.read(this.ledgerPath) || [];
    const report = (label, bets) => {
      const settled = bets.filter(b => b.status !== 'OPEN');
      const won = settled.filter(b => b.status === 'WON').length;
      const lost = settled.filter(b => b.status === 'LOST').length;
      const profit = settled.reduce((s, b) => s + (b.status === 'WON' ? b.decimalOdds - 1 : b.status === 'LOST' ? -1 : 0), 0);
      console.log(`${chalk.bold(label)}: ${won} won, ${lost} lost, ${settled.length - won - lost} refunded, ${bets.length - settled.length} open` +
        (settled.length ? ` | ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} units at 1 unit per bet` : ''));
    };
    console.log('');
    report('Current version', ledger.filter(b => b.fixtureId));
    report('Older version', ledger.filter(b => !b.fixtureId));

    const log = this.read(this.forecastPath) || {};
    let n = 0, before = 0, after = 0;
    for (const m of Object.values(season).flat()) {
      const f = log[m.id];
      if (!f || m.status !== 'FINISHED') continue;
      const { home, away } = m.score.regularTime ?? m.score.fullTime;
      const outcome = home > away ? 'home' : home < away ? 'away' : 'draw';
      n++; before -= Math.log(f.before[outcome]); after -= Math.log(f.after[outcome]);
    }
    console.log(n
      ? `${chalk.bold("Claude's effect")} on ${n} matches (error, lower is better): ${(before / n).toFixed(3)} before, ${(after / n).toFixed(3)} after`
      : chalk.gray("Claude's effect: no reviewed matches have finished yet."));
    console.log(chalk.gray('Fewer than a few hundred bets is mostly luck either way.\n'));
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

    console.log(chalk.magenta.bold('\n📈 OPEN BETS VS CURRENT PRICES'));
    console.log(chalk.gray('────────────────────────────────────────────────────────────'));

    let totalCLV = 0;
    let beats = 0;
    let compared = 0;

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
        const line = parseFloat(bet.selection.split(' ')[1]);
        const totals = bookmaker.markets.find(m => m.key === 'totals');
        if (totals) {
          if (bet.selection.includes('Over')) currentOdds = totals.outcomes.find(o => o.name.toLowerCase() === 'over' && o.point === line)?.price;
          if (bet.selection.includes('Under')) currentOdds = totals.outcomes.find(o => o.name.toLowerCase() === 'under' && o.point === line)?.price;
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
      compared++;
      if (clv > 0) beats++;

      const clvPct = (clv * 100).toFixed(2);
      const color = clv > 0 ? chalk.green : (clv < 0 ? chalk.red : chalk.gray);
      const symbol = clv > 0 ? '📈' : (clv < 0 ? '📉' : '➖');

      console.log(`${symbol} ${chalk.white(bet.selection)} (${bet.gameMatchup})`);
      console.log(`   Our Odds: ${chalk.cyan(bet.decimalOdds)} ➔ Current: ${chalk.cyan(currentOdds)} | CLV: ${color((clv > 0 ? '+' : '') + clvPct + '%')}`);
    }

    console.log(chalk.gray('────────────────────────────────────────────────────────────'));
    if (compared > 0) {
      const avgCLV = (totalCLV / compared) * 100;
      const summaryColor = avgCLV > 0 ? chalk.green.bold : chalk.red.bold;
      console.log(`Beating the current price on ${beats}/${compared} bets.`);
      console.log(`Average Portfolio CLV: ${summaryColor((avgCLV > 0 ? '+' : '') + avgCLV.toFixed(2) + '%')}\n`);
    }
  }
}
