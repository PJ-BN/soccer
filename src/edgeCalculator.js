export class EdgeCalculator {
  constructor(options = {}) {
    this.minEdgeThreshold = options.minEdgeThreshold ?? 0.010; // +1.0% EV edge required
    this.kellyFraction = options.kellyFraction ?? 0.25; // Quarter-Kelly
    this.probFloor = 0.45; // Minimum 45% probability required for any leg
  }

  findEdges(game, modelResult) {
    if (!game.targetOdds || !modelResult || !modelResult.probabilities) return { validEdges: [] };

    const odds = game.targetOdds;
    const probs = modelResult.probabilities;
    
    const candidateBets = [];

    // 1X2 Match Winner
    if (odds.h2h && probs.h2h) {
      candidateBets.push(
        this.evaluateBet(game, '1X2', 'Home Win (1)', odds.h2h.home, probs.h2h.home),
        this.evaluateBet(game, '1X2', 'Draw (X)', odds.h2h.draw, probs.h2h.draw),
        this.evaluateBet(game, '1X2', 'Away Win (2)', odds.h2h.away, probs.h2h.away)
      );
    }

    // Over/Under 2.5
    if (odds.totals && probs.totals) {
      candidateBets.push(
        this.evaluateBet(game, 'Total Goals', 'Over 2.5', odds.totals.over, probs.totals.over),
        this.evaluateBet(game, 'Total Goals', 'Under 2.5', odds.totals.under, probs.totals.under)
      );
    }

    // Asian Handicaps (Spreads)
    if (odds.spreads && probs.spreads) {
      const pt = odds.spreads.point;
      const homeStr = `Home ${pt > 0 ? '+' : ''}${pt}`;
      const awayStr = `Away ${-pt > 0 ? '+' : ''}${-pt}`;
      
      candidateBets.push(
        this.evaluateBet(game, 'Asian Handicap', homeStr, odds.spreads.home, probs.spreads.home),
        this.evaluateBet(game, 'Asian Handicap', awayStr, odds.spreads.away, probs.spreads.away)
      );
    }

    const validEdges = candidateBets.filter(bet => bet && bet.isEdge);
    validEdges.sort((a, b) => b.edgeRaw - a.edgeRaw);
    
    return { validEdges };
  }

  evaluateBet(game, market, selection, bookOddsDecimal, modelProb) {
    if (!bookOddsDecimal || bookOddsDecimal <= 1.0 || !modelProb) return null;

    const impliedProb = 1 / bookOddsDecimal;
    if (modelProb < this.probFloor) return null;

    // We are already using Pinnacle Implied Top-Down modeling!
    // So the model probability is EXTREMELY sharp. We don't need heavy shrinkage against 1xBet.
    const shrinkageWeight = 0.90; // Trust the Pinnacle-derived model 90%
    const calibratedProb = (shrinkageWeight * modelProb) + ((1 - shrinkageWeight) * impliedProb);

    let rawEdge = calibratedProb - impliedProb;

    if (rawEdge > 0.085) {
      rawEdge = 0.085 + (rawEdge - 0.085) * 0.20;
    }

    if (rawEdge >= this.minEdgeThreshold) {
      const b = bookOddsDecimal - 1;
      const kellyRaw = ((calibratedProb * bookOddsDecimal) - 1) / b;
      const kellyFractional = Math.max(0.1, Math.min(2.0, kellyRaw * this.kellyFraction));

      return {
        gameId: game.gameId,
        gameMatchup: `${game.homeTeam.name} vs ${game.awayTeam.name}`,
        league: game.league,
        kickoff: game.kickoff,
        type: market,
        selection: selection,
        decimalOdds: bookOddsDecimal,
        modelProbRaw: calibratedProb,
        modelProb: `${Math.round(calibratedProb * 100)}%`,
        edgeRaw: rawEdge,
        edgePct: `+${(rawEdge * 100).toFixed(1)}%`,
        kellyRaw: parseFloat(kellyFractional.toFixed(2)),
        isEdge: true
      };
    }

    return null;
  }
}
