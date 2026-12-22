import axios from 'axios';
import chalk from 'chalk';

export const COMPETITIONS = {
  PL: 'Premier League',
  PD: 'La Liga',
  BL1: 'Bundesliga',
  SA: 'Serie A',
  CL: 'UEFA Champions League'
};

export class FundamentalCollector {
  constructor() {
    this.apiKey = process.env.FOOTBALL_DATA_API_KEY;
    if (!this.apiKey) throw new Error('FOOTBALL_DATA_API_KEY is missing in .env file.');
  }

  /** Every match this season, per competition. 5 requests; the free tier allows 10 a minute. */
  async getSeason() {
    const season = {};
    await Promise.all(Object.entries(COMPETITIONS).map(async ([code, name]) => {
      try {
        const { data } = await axios.get(`https://api.football-data.org/v4/competitions/${code}/matches`, {
          headers: { 'X-Auth-Token': this.apiKey }, timeout: 30000
        });
        season[code] = data.matches || [];
      } catch (error) {
        console.log(chalk.yellow(`[DataCollector] Could not fetch ${name}: ${error.message}`));
      }
    }));
    if (Object.keys(season).length === 0) throw new Error('football-data.org returned nothing for any competition.');
    return season;
  }

  upcoming(season, hours) {
    const now = Date.now();
    return Object.entries(season).flatMap(([code, matches]) => matches
      .filter(m => ['SCHEDULED', 'TIMED'].includes(m.status))
      .filter(m => { const t = Date.parse(m.utcDate); return t > now && t <= now + hours * 3600 * 1000; })
      .map(m => ({ ...m, competitionCode: code, competitionName: COMPETITIONS[code] })));
  }

  /** e.g. "W 2-1, D 0-0", newest first. */
  recentForm(matches, teamId, count = 5) {
    return matches
      .filter(m => m.status === 'FINISHED' && (m.homeTeam.id === teamId || m.awayTeam.id === teamId))
      .sort((a, b) => b.utcDate.localeCompare(a.utcDate))
      .slice(0, count)
      .map(m => {
        const { home, away } = m.score.fullTime;
        const [us, them] = m.homeTeam.id === teamId ? [home, away] : [away, home];
        return `${us > them ? 'W' : us < them ? 'L' : 'D'} ${us}-${them}`;
      }).join(', ') || 'none';
  }
}
