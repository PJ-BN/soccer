import { execFile } from 'child_process';
import { promisify } from 'util';
import chalk from 'chalk';

const execFileAsync = promisify(execFile);

export class PredictiveAnalyst {
  async analyzeMatch(fixture, allStandings, allInjuries) {
    const homeTeam = fixture.teams.home.name;
    const awayTeam = fixture.teams.away.name;
    const leagueId = fixture.league.id;
    const leagueName = fixture.league.name;

    const leagueStandings = allStandings[leagueId] || [];
    const leagueInjuries = allInjuries[leagueId] || [];

    // Extract relevant standings/form if available
    const homeStandings = leagueStandings.find(s => s.team.id === fixture.teams.home.id);
    const awayStandings = leagueStandings.find(s => s.team.id === fixture.teams.away.id);

    // Extract relevant injuries if available
    const homeInjuries = leagueInjuries.filter(i => i.team.id === fixture.teams.home.id).map(i => `${i.player.name} (${i.player.reason})`);
    const awayInjuries = leagueInjuries.filter(i => i.team.id === fixture.teams.away.id).map(i => `${i.player.name} (${i.player.reason})`);

    const prompt = `
      You are an elite, world-class European football analyst. Your job is to predict the outcome of an upcoming match based entirely on fundamental analysis, ignoring Vegas odds.
      
      Matchup: ${homeTeam} (Home) vs ${awayTeam} (Away)
      League: ${leagueName}
      Date: ${fixture.fixture.date}

      --- FUNDAMENTAL DATA ---
      [HOME TEAM: ${homeTeam}]
      Rank: ${homeStandings?.rank || 'N/A'}
      Points: ${homeStandings?.points || 'N/A'}
      Form (Last 5): ${homeStandings?.form || 'N/A'}
      Goals For: ${homeStandings?.all?.goals?.for || 'N/A'}
      Goals Against: ${homeStandings?.all?.goals?.against || 'N/A'}
      Injuries/Missing: ${homeInjuries.length > 0 ? homeInjuries.join(', ') : 'None reported'}

      [AWAY TEAM: ${awayTeam}]
      Rank: ${awayStandings?.rank || 'N/A'}
      Points: ${awayStandings?.points || 'N/A'}
      Form (Last 5): ${awayStandings?.form || 'N/A'}
      Goals For: ${awayStandings?.all?.goals?.for || 'N/A'}
      Goals Against: ${awayStandings?.all?.goals?.against || 'N/A'}
      Injuries/Missing: ${awayInjuries.length > 0 ? awayInjuries.join(', ') : 'None reported'}

      --- ANALYSIS TASK ---
      Analyze the teams' recent form, their attacking/defensive records, and specifically evaluate how the missing/injured players will impact the tactical setup.
      Identify the absolute best betting angle for this game. Valid selections are exactly one of: 
      "Home Win", "Away Win", "Draw", "Over 2.5", "Under 2.5", "Home 0", "Away 0".
      
      You must respond strictly in JSON format with no markdown blocks and no extra text, using exactly this structure:
      {
        "selection": "string (One of the exact valid selections above)",
        "confidence": 85,
        "scoreline": "2-1",
        "rationale": "A detailed 2-3 sentence explanation covering form, injuries, and tactical matchups justifying your selection. Be specific."
      }
    `;

    try {
      console.log(chalk.gray(` [Analyst] Prompting Local Antigravity CLI to evaluate ${homeTeam} vs ${awayTeam}...`));
      const { stdout } = await execFileAsync('agy', ['-p', prompt], { maxBuffer: 1024 * 1024 * 5 });
      
      // Attempt to clean markdown if the LLM adds it
      const match = stdout.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("LLM did not return valid JSON");
      
      const prediction = JSON.parse(match[0]);
      return prediction;
    } catch (error) {
      console.log(chalk.red(` [Analyst] Failed to generate prediction for ${homeTeam} vs ${awayTeam}: ${error.message}`));
      return null;
    }
  }
}
