import axios from 'axios';
import fs from 'fs';
import path from 'path';
import chalk from 'chalk';

export class DataCollector {
  constructor() {
    this.apiKey = process.env.ODDS_API_KEY;
    this.baseUrl = 'https://api.the-odds-api.com/v4/sports';
    
    // Major European Leagues
    this.leagues = [
      'soccer_epl',
      'soccer_spain_la_liga',
      'soccer_germany_bundesliga',
      'soccer_uefa_champs_league'
    ];
  }

  async fetchUpcomingMatches(windowHours = 48) {
    console.log(chalk.blue(`[DataCollector] Fetching live odds from Pinnacle (Sharp) and 1xBet (Soft)...`));
    
    let allMatches = [];
    const cachePath = path.join(process.cwd(), 'data', 'soccer_odds_cache.json');
    const today = new Date().toISOString().split('T')[0];

    // Check Cache
    if (fs.existsSync(cachePath)) {
      const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (cache.date === today && cache.matches.length > 0) {
        console.log(chalk.gray(`[DataCollector] Loaded live soccer odds from local cache for ${today}`));
        allMatches = cache.matches;
      }
    }

    if (allMatches.length === 0) {
      if (!this.apiKey) {
        throw new Error('ODDS_API_KEY is missing in .env file.');
      }

      for (const league of this.leagues) {
        try {
          const res = await axios.get(`${this.baseUrl}/${league}/odds`, {
            params: {
              apiKey: this.apiKey,
              regions: 'eu,uk',
              bookmakers: 'pinnacle,onexbet',
              markets: 'h2h,totals,spreads',
              oddsFormat: 'decimal'
            }
          });
          
          if (res.data && res.data.length > 0) {
            const gamesWithLeague = res.data.map(g => ({ ...g, sport_key: league }));
            allMatches.push(...gamesWithLeague);
          }
        } catch (error) {
          console.warn(chalk.yellow(`[DataCollector] Failed to fetch odds for ${league}: ${error.message}`));
        }
      }

      fs.writeFileSync(cachePath, JSON.stringify({ date: today, matches: allMatches }, null, 2));
    }

    const now = new Date();
    // Start filtering from +1 hour to avoid matches currently in-play
    const minTime = new Date(now.getTime() + (1 * 60 * 60 * 1000));
    const maxTime = new Date(now.getTime() + (windowHours * 60 * 60 * 1000));

    const targetMatches = allMatches.filter(game => {
      const kickoff = new Date(game.commence_time);
      return kickoff >= minTime && kickoff <= maxTime;
    });

    console.log(chalk.cyan(`[DataCollector] Found ${targetMatches.length} matches kicking off in the next ${windowHours} hours.`));

    // Enrich with implied true probabilities
    const enrichedMatches = targetMatches.map(game => {
      const homeTeam = game.home_team;
      const awayTeam = game.away_team;
      
      const pinnyOdds = this.extractBookmakerOdds(game, 'pinnacle');
      const onexbetOdds = this.extractBookmakerOdds(game, 'onexbet');
      
      // If pinnacle isn't available for a match, we can't reliably do top-down implied xG.
      // We will fallback to 1xbet odds to self-calibrate if absolutely necessary, but pinnacle is vastly preferred.
      const baseOdds = pinnyOdds || onexbetOdds;

      return {
        gameId: game.id,
        league: game.sport_key,
        kickoff: game.commence_time,
        homeTeam: { name: homeTeam },
        awayTeam: { name: awayTeam },
        targetOdds: onexbetOdds,
        pinnacleTrueProbs: baseOdds ? this.removeVig(baseOdds) : null
      };
    }).filter(g => g.targetOdds && g.pinnacleTrueProbs);

    return enrichedMatches;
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
      const over25 = totals.outcomes.find(o => o.name.toLowerCase() === 'over' && o.point === 2.5);
      const under25 = totals.outcomes.find(o => o.name.toLowerCase() === 'under' && o.point === 2.5);
      
      if (over25 && under25) {
        odds.totals = {
          over: over25.price,
          under: under25.price
        };
      }
    }

    const spreads = bookmaker.markets.find(m => m.key === 'spreads');
    if (spreads) {
      let bestSpread = null;
      let minDiff = Infinity;
      const pointGroups = {};
      
      spreads.outcomes.forEach(o => {
        if (!pointGroups[o.point]) pointGroups[o.point] = { home: null, away: null };
        if (o.name === game.home_team) pointGroups[o.point].home = o.price;
        if (o.name === game.away_team) pointGroups[o.point].away = o.price;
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
