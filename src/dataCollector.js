import axios from 'axios';
import fs from 'fs';
import path from 'path';
import chalk from 'chalk';

export const ODDS_LEAGUES = {
  PL: 'soccer_epl',
  PD: 'soccer_spain_la_liga',
  BL1: 'soccer_germany_bundesliga',
  SA: 'soccer_italy_serie_a',
  CL: 'soccer_uefa_champs_league'
};

export class DataCollector {
  constructor() {
    this.apiKey = process.env.ODDS_API_KEY;
    this.baseUrl = 'https://api.the-odds-api.com/v4/sports';
    
    // football-data.org competition code -> The Odds API key
    this.leagues = ODDS_LEAGUES;
  }

  /** Prices for the given competitions. Costs 3 of the 500 free monthly credits per league, so cached for 3 hours. */
  async fetchUpcomingMatches(windowHours, codes) {
    if (!this.apiKey) throw new Error('ODDS_API_KEY is missing in .env file.');
    console.log(chalk.blue(`[Odds] Getting Pinnacle and 1xBet prices...`));

    const cachePath = path.join(process.cwd(), 'data', 'soccer_odds_cache.json');
    let cache = {};
    try { cache = JSON.parse(fs.readFileSync(cachePath, 'utf8')); } catch { /* no cache yet */ }

    const allMatches = [];
    for (const code of codes) {
      const league = this.leagues[code];
      let entry = cache[league];
      if (!entry || Date.now() - entry.fetchedAt > 3 * 3600 * 1000) {
        try {
          const res = await axios.get(`${this.baseUrl}/${league}/odds`, {
            timeout: 30000,
            params: {
              apiKey: this.apiKey,
              bookmakers: 'pinnacle,onexbet',
              markets: 'h2h,totals,spreads',
              oddsFormat: 'decimal'
            }
          });
          entry = cache[league] = { fetchedAt: Date.now(), matches: res.data || [] };
          console.log(chalk.gray(` -> ${league}: ${entry.matches.length} matches (${res.headers['x-requests-remaining']} monthly credits left)`));
        } catch (error) {
          console.warn(chalk.yellow(`[Odds] No prices for ${league}: ${error.message}`));
          continue; // never fall back to stale prices
        }
      }
      allMatches.push(...entry.matches.map(g => ({ ...g, sport_key: league, code })));
    }
    fs.writeFileSync(cachePath, JSON.stringify(Object.fromEntries(Object.entries(cache).filter(([k]) => k.startsWith('soccer_')))));

    const now = new Date();
    // Start filtering from +1 hour to avoid matches currently in-play
    const minTime = new Date(now.getTime() + (1 * 60 * 60 * 1000));
    const maxTime = new Date(now.getTime() + (windowHours * 60 * 60 * 1000));

    const targetMatches = allMatches.filter(game => {
      const kickoff = new Date(game.commence_time);
      return kickoff >= minTime && kickoff <= maxTime;
    });

    return targetMatches.map(game => {
      const pinnacle = this.extractBookmakerOdds(game, 'pinnacle');
      return {
        oddsId: game.id,
        code: game.code,
        home: game.home_team,
        away: game.away_team,
        kickoff: game.commence_time,
        targetOdds: this.extractBookmakerOdds(game, 'onexbet'),
        pinnacleTrueProbs: pinnacle ? this.removeVig(pinnacle) : null
      };
    });
  }

  extractBookmakerOdds(game, bookieKey) {
    const bookmaker = game.bookmakers?.find(b => b.key === bookieKey);
    if (!bookmaker) return null;

    const odds = {};

    const h2h = bookmaker.markets.find(m => m.key === 'h2h');
    if (h2h) {
      const homeOutcome = h2h.outcomes.find(o => o.name === game.home_team);
      const awayOutcome = h2h.outcomes.find(o => o.name === game.away_team);
      const drawOutcome = h2h.outcomes.find(o => o.name.toLowerCase() === 'draw');
      
      if (homeOutcome && awayOutcome && drawOutcome) {
        odds.h2h = {
          home: homeOutcome.price,
          draw: drawOutcome.price,
          away: awayOutcome.price
        };
      }
    }

    const totals = bookmaker.markets.find(m => m.key === 'totals');
    if (totals) {
      // Pinnacle often posts 2.75 or 3 rather than 2.5, so keep whichever line it gives, nearest to even money.
      const lines = {};
      totals.outcomes.forEach(o => { (lines[o.point] ??= { point: o.point })[o.name.toLowerCase()] = o.price; });
      const [main] = Object.values(lines).filter(l => l.over && l.under)
        .sort((a, b) => Math.abs(a.over - a.under) - Math.abs(b.over - b.under));
      if (main) odds.totals = main;
    }

    const spreads = bookmaker.markets.find(m => m.key === 'spreads');
    if (spreads) {
      let bestSpread = null;
      let minDiff = Infinity;
      const pointGroups = {};
      
      // Key both sides by the home team's handicap: Home -1 is the other side of Away +1.
      spreads.outcomes.forEach(o => {
        const isHome = o.name === game.home_team;
        const homePoint = isHome ? o.point : -o.point;
        if (!Number.isInteger(homePoint * 2)) return; // quarter lines settle in halves, which we don't model
        const group = (pointGroups[homePoint + 0] ??= { home: null, away: null });
        group[isHome ? 'home' : 'away'] = o.price;
      });
      
      // Find the main line (closest to 0.0 or with the tightest odds difference)
      for (const [pt, prices] of Object.entries(pointGroups)) {
        if (prices.home && prices.away) {
          const diff = Math.abs(prices.home - prices.away);
          if (diff < minDiff) {
            minDiff = diff;
            bestSpread = { point: parseFloat(pt), home: prices.home, away: prices.away };
          }
        }
      }
      
      if (bestSpread) odds.spreads = bestSpread;
    }

    return Object.keys(odds).length > 0 ? odds : null;
  }

  // Proportional Normalization to remove sportsbook juice (vig)
  removeVig(oddsObj) {
    const trueProbs = {};

    if (oddsObj.h2h) {
      const pHome = 1 / oddsObj.h2h.home;
      const pDraw = 1 / oddsObj.h2h.draw;
      const pAway = 1 / oddsObj.h2h.away;
      const margin = pHome + pDraw + pAway;

      trueProbs.h2h = {
        home: pHome / margin,
        draw: pDraw / margin,
        away: pAway / margin
      };
    }

    if (oddsObj.totals) {
      const pOver = 1 / oddsObj.totals.over;
      const pUnder = 1 / oddsObj.totals.under;
      const margin = pOver + pUnder;

      trueProbs.totals = {
        point: oddsObj.totals.point,
        over: pOver / margin,
        under: pUnder / margin
      };
    }
    
    if (oddsObj.spreads) {
      const pHome = 1 / oddsObj.spreads.home;
      const pAway = 1 / oddsObj.spreads.away;
      const margin = pHome + pAway;
      
      trueProbs.spreads = {
        point: oddsObj.spreads.point,
        home: pHome / margin,
        away: pAway / margin
      };
    }

    return trueProbs;
  }
}
