import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import chalk from 'chalk';

export class FBRefScraper {
  constructor() {
    this.cachePath = path.join(process.cwd(), 'data', 'fbref_cache.json');
    this.url = 'https://fbref.com/en/comps/Big5/Big-5-European-Leagues-Stats';
  }

  async getLatestStats() {
    // 1. Check Cache (Valid for 24 hours)
    const today = new Date().toISOString().split('T')[0];
    if (fs.existsSync(this.cachePath)) {
      const cache = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
      if (cache.date === today && cache.stats && Object.keys(cache.stats).length > 0) {
        console.log(chalk.gray(`[FBRefScraper] Loaded European team stats from local cache for ${today}`));
        return cache.stats;
      }
    }

    console.log(chalk.blue(`[FBRefScraper] Booting headless browser to scrape live xG data from FBRef...`));
    
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    });
    
    const page = await context.newPage();
    const statsDict = {};

    try {
      await page.goto(this.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      
      // FBRef tables take a moment to render sometimes
      await page.waitForSelector('#stats_squads_standard_for tbody tr', { timeout: 10000 });

      const rows = await page.$$('#stats_squads_standard_for tbody tr');
      
      for (const row of rows) {
        // Skip header/spacer rows (FBRef often has internal header rows with class 'thead')
        const isHeader = await row.evaluate(node => node.classList.contains('thead'));
        if (isHeader) continue;

        const squad = await row.$eval('td[data-stat="squad"]', el => el.textContent.trim()).catch(() => null);
        const matchesPlayed = await row.$eval('td[data-stat="games"]', el => parseFloat(el.textContent.trim())).catch(() => 0);
        const possession = await row.$eval('td[data-stat="possession"]', el => parseFloat(el.textContent.trim())).catch(() => 50);
        const xGTotal = await row.$eval('td[data-stat="xg"]', el => parseFloat(el.textContent.trim())).catch(() => 0);
        const xGATotal = await row.$eval('td[data-stat="xg_against"]', el => parseFloat(el.textContent.trim())).catch(() => 0);

        if (squad && matchesPlayed > 0) {
          statsDict[squad] = {
            squad,
            matchesPlayed,
            possession: possession / 100, // convert 55.4 to 0.554
            xGPerGame: xGTotal / matchesPlayed,
            xGAPerGame: xGATotal / matchesPlayed
          };
        }
      }

      console.log(chalk.green(`[FBRefScraper] Successfully scraped live stats for ${Object.keys(statsDict).length} European teams.`));
      
      // Save to cache
      fs.writeFileSync(this.cachePath, JSON.stringify({ date: today, stats: statsDict }, null, 2));

    } catch (error) {
      console.error(chalk.red(`[FBRefScraper] Error scraping FBRef: ${error.message}`));
      console.log(chalk.yellow(`[FBRefScraper] Falling back to baseline generic stats.`));
    } finally {
      await browser.close();
    }

    return statsDict;
  }
}
