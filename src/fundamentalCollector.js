import fs from 'fs';
import path from 'path';
import axios from 'axios';
import chalk from 'chalk';

export class FundamentalCollector {
  constructor() {
    this.apiKey = process.env.FOOTBALL_API_KEY;
    this.baseUrl = 'https://v3.football.api-sports.io';
    this.dataDir = path.join(process.cwd(), 'data');
    
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir);
    }

    // Top 5 European Leagues
    this.targetLeagues = {
      39: 'Premier League',
      140: 'La Liga',
      78: 'Bundesliga',
      135: 'Serie A',
      2: 'UEFA Champions League'
    };
    
    // Determine current season (Assuming 2026 for now, can be made dynamic)
    this.currentSeason = 2026;
  }

  getCacheFilename() {
    const today = new Date().toISOString().split('T')[0];
    return path.join(this.dataDir, `fundamental_data_${today}.json`);
  }

  async fetchWithRetry(endpoint, retries = 3) {
    try {
      const response = await axios.get(`${this.baseUrl}${endpoint}`, {
        headers: {
          'x-apisports-key': this.apiKey,
          'Accept': 'application/json'
        }
      });
      return response.data.response;
    } catch (error) {
      if (retries > 0) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        return this.fetchWithRetry(endpoint, retries - 1);
      }
      throw error;
    }
  }

  async getDailyData() {
    const cacheFile = this.getCacheFilename();

    if (fs.existsSync(cacheFile)) {
      console.log(chalk.blue(`[DataCollector] Loading highly-optimized fundamental data from local daily cache...`));
      const rawData = fs.readFileSync(cacheFile, 'utf8');
      return JSON.parse(rawData);
    }

    console.log(chalk.yellow(`[DataCollector] No daily cache found. Initiating optimized batch API calls to API-Sports...`));
    
    const aggregatedData = {
      timestamp: new Date().toISOString(),
      fixtures: [],
      standings: {},
      injuries: {}
    };

    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    const dateStrings = [
      today.toISOString().split('T')[0],
      tomorrow.toISOString().split('T')[0]
    ];

    // 1. Fetch Fixtures for Target Leagues (Extremely optimized: 2 calls for next 48 hours)
    for (const date of dateStrings) {
      console.log(chalk.gray(` -> Fetching fixtures for ${date}...`));
      const fixtures = await this.fetchWithRetry(`/fixtures?date=${date}`);
      const relevantFixtures = fixtures.filter(f => this.targetLeagues[f.league.id]);
      aggregatedData.fixtures.push(...relevantFixtures);
    }

    // 2. Fetch Standings/Form & Injuries per League (Batch calls: ~10 calls total)
    for (const [leagueId, leagueName] of Object.entries(this.targetLeagues)) {
      console.log(chalk.gray(` -> Fetching standings and injuries for ${leagueName}...`));
      
      // Standings (Contains Form: "WWLDW", Points, Goals For/Against)
      if (leagueId !== '2') { // Skip UCL standings for simple league form
        const standings = await this.fetchWithRetry(`/standings?league=${leagueId}&season=${this.currentSeason}`);
        aggregatedData.standings[leagueId] = standings[0]?.league?.standings[0] || [];
      }

      // Injuries
      const injuries = await this.fetchWithRetry(`/injuries?league=${leagueId}&season=${this.currentSeason}`);
      aggregatedData.injuries[leagueId] = injuries;
    }

    // Save to Cache
    fs.writeFileSync(cacheFile, JSON.stringify(aggregatedData, null, 2));
    console.log(chalk.green(`[DataCollector] Successfully cached all fundamental data. Total API requests heavily minimized!`));

    return aggregatedData;
  }
}
