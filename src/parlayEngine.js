export const BANKROLL = Number(process.env.BANKROLL) || 1000;
const MAX_STAKE_PCT = 2;

export const stakeText = (pct) => `${pct.toFixed(2)}% ($${(pct / 100 * BANKROLL).toFixed(2)})`;

export class ParlayEngine {
  /**
   * One slip per target leg count, using only value bets and one bet per match.
   * Slips are never padded, and targets that would produce the same slip are merged.
   */
  buildParlays(valueBets, targetLegCounts = [5, 7, 9]) {
    const seen = new Set();
    const legs = [...valueBets].sort((a, b) => b.prob - a.prob)
      .filter(b => !seen.has(b.gameId) && seen.add(b.gameId));

    const counts = [...new Set(targetLegCounts.map(n => Math.min(n, legs.length)))];
    return counts.filter(n => n >= 2).map(n => this.constructSlip(legs.slice(0, n)));
  }

  constructSlip(legs) {
    const prob = legs.reduce((p, l) => p * l.prob, 1);
    const odds = legs.reduce((o, l) => o * l.decimalOdds, 1);
    // Tenth-Kelly: accumulators swing far more than single bets
    const kelly = (prob * odds - 1) / (odds - 1);
    const stakePct = Math.max(0, Math.min(MAX_STAKE_PCT, kelly * 0.10 * 100));

    return {
      name: `${legs.length}-LEG ACCUMULATOR`,
      description: `${(prob * 100).toFixed(1)}% chance to win. Value bets only.`,
      status: 'Ready',
      legs,
      prob,
      marketDecimalOdds: odds.toFixed(2),
      recommendedStake: stakeText(stakePct),
      payoutProjections: { recommended: `$${(stakePct / 100 * BANKROLL * odds).toFixed(2)}` }
    };
  }
}
