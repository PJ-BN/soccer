import axios from 'axios';
import fs from 'fs';
import path from 'path';
import chalk from 'chalk';

export class UnderstatScraper {
  constructor() {
    this.cachePath = path.join(process.cwd(), 'data', 'understat_cache.json');
    this.leagues = ['EPL', 'La_liga', 'Bundesliga', 'Serie_A', 'Ligue_1'];
  }

  async getLatestStats() {
    const today = new Date().toISOString().split('T')[0];
    if (fs.existsSync(this.cachePath)) {
      const cache = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
      if (cache.date === today && cache.stats && Object.keys(cache.stats).length > 0) {
        console.log(chalk.gray(`[UnderstatScraper] Loaded European team stats from local cache for ${today}`));
        return cache.stats;
      }
    }

    console.log(chalk.blue(`[UnderstatScraper] Fetching live xG data from Understat...`));
    const statsDict = {};

    for (const league of this.leagues) {
      try {
        const url = `https://understat.com/league/${league}`;
        const res = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        
        // Understat stores data in a script tag: var teamsData = JSON.parse('...');
        const match = res.data.match(/var teamsData\s*=\s*JSON\.parse\('([^']+)'\)/);
        if (match && match[1]) {
          // Decode hex escapes \x22 -> "
          const hexDecoded = match[1].replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
          const parsedData = JSON.parse(hexDecoded);

          for (const teamId of Object.keys(parsedData)) {
            const team = parsedData[teamId];
            const squad = team.title;
            const history = team.history || [];
            const matchesPlayed = history.length;

            if (matchesPlayed > 0) {
              let totalXG = 0;
              let totalXGA = 0;

              history.forEach(match => {
                totalXG += parseFloat(match.xG);
                totalXGA += parseFloat(match.xGA);
              });

              statsDict[squad] = {
                squad,
                matchesPlayed,
                xGPerGame: totalXG / matchesPlayed,
                xGAPerGame: totalXGA / matchesPlayed
              };
            }
          }
        }
      } catch (error) {
        console.warn(chalk.yellow(`[UnderstatScraper] Failed to fetch ${league}: ${error.message}`));
      }
    }

    console.log(chalk.green(`[UnderstatScraper] Successfully scraped live stats for ${Object.keys(statsDict).length} European teams.`));
    
    // Save to cache
    fs.writeFileSync(this.cachePath, JSON.stringify({ date: today, stats: statsDict }, null, 2));

    return statsDict;
  }
}
