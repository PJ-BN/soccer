import { execFile } from 'child_process';
import { promisify } from 'util';
import chalk from 'chalk';

const execFileAsync = promisify(execFile);

export class PredictiveAnalyst {
  async analyzeMatch(fixture, standingsByCompetition) {
    const homeTeam = fixture.homeTeam.name;
    const awayTeam = fixture.awayTeam.name;
    const competitionName = fixture.competitionName;

    const standings = standingsByCompetition[fixture.competitionCode] || {};
    const homeStats = standings[fixture.homeTeam.id];
    const awayStats = standings[fixture.awayTeam.id];

    const describe = (s) => s
      ? `Position: ${s.position} | Record: ${s.record} | Points: ${s.points} | Goals For/Game: ${s.goalsForAvg} | Goals Against/Game: ${s.goalsAgainstAvg} | Goal Diff: ${s.goalDifference}`
      : 'N/A - not enough season data yet';

    const prompt = `
      You are an elite, world-class European football analyst. Your job is to predict the outcome of an upcoming match based entirely on fundamental analysis, ignoring Vegas odds.

      Matchup: ${homeTeam} (Home) vs ${awayTeam} (Away)
      Competition: ${competitionName}
      Date: ${fixture.utcDate}

      --- CURRENT SEASON STANDINGS ---
      [HOME TEAM: ${homeTeam}]
      ${describe(homeStats)}

      [AWAY TEAM: ${awayTeam}]
      ${describe(awayStats)}

      --- ANALYSIS TASK ---
      Analyze league position, points, and attacking/defensive scoring rates to identify the SAFEST betting angle for this game - prioritize win probability over payout size.
      If standings data is N/A or based on very few games played, be conservative with confidence.
      Valid selections are exactly one of:
      "Home Win", "Away Win", "Draw", "Over 2.5", "Under 2.5", "BTTS Yes", "BTTS No".

      You must respond strictly in JSON format with no markdown blocks and no extra text, using exactly this structure:
      {
        "selection": "string (One of the exact valid selections above)",
        "confidence": 85,
        "scoreline": "2-1",
        "rationale": "A detailed 2-3 sentence explanation covering standings position, form, and attacking/defensive numbers justifying your selection. Reference the actual numbers above."
      }
    `;

    try {
      console.log(chalk.gray(` [Analyst] Prompting Local Antigravity CLI to evaluate ${homeTeam} vs ${awayTeam}...`));
      const { stdout } = await execFileAsync('agy', ['-p', prompt], { maxBuffer: 1024 * 1024 * 5 });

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
