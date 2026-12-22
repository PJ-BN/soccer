import fs from 'fs';
import path from 'path';
import axios from 'axios';
import chalk from 'chalk';

export class FundamentalCollector {
  constructor() {
    this.apiKey = process.env.FOOTBALL_DATA_API_KEY;
    this.baseUrl = 'https://api.football-data.org/v4';
    this.dataDir = path.join(process.cwd(), 'data');

    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir);
    }

    // football-data.org competition codes for the top 5 European competitions.
    this.competitions = {
      PL: 'Premier League',
      PD: 'La Liga',
      BL1: 'Bundesliga',
      SA: 'Serie A',
      CL: 'UEFA Champions League'
    };
  }

  async apiGet(endpoint) {
    const response = await axios.get(`${this.baseUrl}${endpoint}`, {
      headers: { 'X-Auth-Token': this.apiKey }
    });

    // Free tier: 10 requests/minute. Proactively pause when we're about to run out,
    // per football-data.org's own guidance, instead of hitting a 429.
    const remaining = parseInt(response.headers['x-requests-available-minute'], 10);
    if (!Number.isNaN(remaining) && remaining <= 1) {
      const resetSeconds = parseInt(response.headers['x-requestcounter-reset'], 10) || 60;
      console.log(chalk.gray(` -> Approaching football-data.org rate limit, pausing ${resetSeconds}s...`));
      await new Promise(r => setTimeout(r, (resetSeconds + 1) * 1000));
    }

    return response.data;
  }

  async getStandings(code) {
    try {
      const data = await this.apiGet(`/competitions/${code}/standings`);
      const table = data.standings?.find(s => s.type === 'TOTAL')?.table || [];
      const byTeam = {};
      table.forEach(row => {
        byTeam[row.team.id] = {
          position: row.position,
          played: row.playedGames,
          record: `${row.won}W-${row.draw}D-${row.lost}L`,
          points: row.points,
          goalsForAvg: row.playedGames ? parseFloat((row.goalsFor / row.playedGames).toFixed(2)) : null,
          goalsAgainstAvg: row.playedGames ? parseFloat((row.goalsAgainst / row.playedGames).toFixed(2)) : null,
          goalDifference: row.goalDifference
        };
      });
      return byTeam;
    } catch (error) {
      console.log(chalk.yellow(`[DataCollector] Could not fetch standings for ${code}: ${error.message}`));
      return {};
    }
  }

  async getMatches(code, dateFrom, dateTo) {
    try {
      const data = await this.apiGet(`/competitions/${code}/matches?dateFrom=${dateFrom}&dateTo=${dateTo}&status=SCHEDULED,TIMED`);
      return data.matches || [];
    } catch (error) {
      console.log(chalk.yellow(`[DataCollector] Could not fetch matches for ${code}: ${error.message}`));
      return [];
    }
  }

  async getDailyData(hours) {
    const now = new Date();
    const end = new Date(now.getTime() + hours * 60 * 60 * 1000);
    const dateFrom = now.toISOString().split('T')[0];
    const dateTo = end.toISOString().split('T')[0];

    console.log(chalk.yellow(`[DataCollector] Pulling fixtures & standings for ${dateFrom} to ${dateTo}...`));

    const allFixtures = [];
    const standingsByCompetition = {};

    for (const [code, name] of Object.entries(this.competitions)) {
      console.log(chalk.gray(` -> Fetching ${name} matches + standings...`));
      const matches = await this.getMatches(code, dateFrom, dateTo);
      standingsByCompetition[code] = await this.getStandings(code);

      matches.forEach(m => {
        const kickoff = new Date(m.utcDate);
        if (kickoff >= now && kickoff <= end) {
          allFixtures.push({ ...m, competitionCode: code, competitionName: name });
        }
      });
    }

    console.log(chalk.green(`[DataCollector] Found ${allFixtures.length} matches across target competitions.`));

    return { fixtures: allFixtures, standingsByCompetition };
  }
}
