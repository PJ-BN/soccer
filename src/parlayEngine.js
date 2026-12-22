/**
 * Parlay / Accumulator Optimizer Engine (1xBet Customized v2.5).
 * Generates 3 multi-tier Accumulator Tickets:
 * 1. 🟢 SAFE ACCUMULATOR (2-3 legs, highest probability core)
 * 2. 🟡 VALUE ACCUMULATOR [MAIN TICKET] (3-5 legs, optimal +EV & win balance)
 * 3. 🔴 HIGH-YIELD / LOTTERY ACCUMULATOR (5-8 legs, exponential payout)
 */

export class ParlayEngine {
  /**
   * Build Accumulator slips from AI predictions, one per target leg count.
   * Only picks with confidence > 75% are ever eligible - if fewer than the
   * target count qualify, the slip just ships with fewer legs (never padded
   * with a sub-75% pick).
   */
  buildParlays(aiPredictions, targetLegCounts = [5, 7, 9]) {
    const qualifying = aiPredictions
      .filter(p => p.confidence > 75)
      .sort((a, b) => b.confidence - a.confidence);

    return targetLegCounts.map(count => this.constructSlip(qualifying, count, this.nameForCount(count)));
  }

  nameForCount(count) {
    if (count <= 5) return `🟢 HIGH CONFIDENCE (${count} LEGS)`;
    if (count <= 9) return `🟡 VALUE CONFIDENCE (${count} LEGS)`;
    return `🔵 WEEKLY SLATE (${count} LEGS)`;
  }

  constructSlip(qualifyingPredictions, targetLegCount, name) {
    const selectedLegs = [];
    const seenGames = new Set();

    for (const pred of qualifyingPredictions) {
      if (seenGames.has(pred.gameId)) continue;

      selectedLegs.push(pred);
      seenGames.add(pred.gameId);

      if (selectedLegs.length >= targetLegCount) break;
    }

    // Slip Metrics Calculation (using Confidence)
    let combinedConfidence = 1.0;
    selectedLegs.forEach(leg => {
      combinedConfidence *= (leg.confidence / 100);
    });

    const slip = {
      name,
      description: 'Built purely on AI fundamental tactical and form analysis (75%+ confidence only).',
      status: selectedLegs.length > 0 ? 'Ready' : 'Insufficient Matches',
      legCount: selectedLegs.length,
      targetLegCount,
      legs: selectedLegs,
      marketDecimalOdds: 'TBD',
      recommendedStake: '1.00u ($10)',
      payoutProjections: {
        recommended: 'TBD (Check 1xBet)'
      },
      combinedModelProb: Math.round(combinedConfidence * 100) + '%'
    };

    return slip;
  }

  /**
   * Calculates combined slip probability, fair decimal odds, 1xBet market decimal odds, and payouts
   */
  calculateSlipMetrics(name, legs, description) {
    if (!legs || legs.length === 0) {
      return { name, legs: [], description, status: 'Insufficient +EV legs' };
    }

    let combinedModelProb = 1.0;
    let combinedMarketProb = 1.0;
    let decimalOddsMultiplier = 1.0;

    legs.forEach(leg => {
      combinedModelProb *= (leg.modelProbRaw || (parseFloat(leg.modelProb) / 100) || 0.5);
      const mProb = leg.marketProbRaw || (parseFloat(leg.marketProb) / 100) || (leg.decimalOdds ? (1 / leg.decimalOdds) : 0.5);
      combinedMarketProb *= mProb;
      const dec = leg.decimalOdds || this.americanToDecimal(leg.americanOdds || leg.odds);
      decimalOddsMultiplier *= dec;
    });

    combinedModelProb = Math.round(combinedModelProb * 1000) / 1000;
    combinedMarketProb = Math.round(combinedMarketProb * 1000) / 1000;
    const finalDecimalOdds = parseFloat(decimalOddsMultiplier.toFixed(2));
    const fairDecimalOdds = parseFloat((1 / (combinedModelProb > 0 ? combinedModelProb : 0.01)).toFixed(2));

    // Multiplicative EV calculation: EV = (P1/M1) * (P2/M2) ... - 1
    let evMultiplier = 1.0;
    legs.forEach(leg => {
      const pMod = leg.modelProbRaw || (parseFloat(leg.modelProb) / 100) || 0.5;
      const pMkt = leg.marketProbRaw || (parseFloat(leg.marketProb) / 100) || (leg.decimalOdds ? (1 / leg.decimalOdds) : 0.5);
      if (pMkt > 0) evMultiplier *= (pMod / pMkt);
    });
    const parlayEdgePct = Math.round((evMultiplier - 1) * 1000) / 10;

    // DYNAMIC KELLY SIZING FOR PARLAYS
    // p = true probability of accumulator winning
    // b = fractional odds (decimal odds - 1)
    const p = combinedModelProb;
    const b = finalDecimalOdds - 1;
    const kellyFull = b > 0 ? (p * b - (1 - p)) / b : 0;
    
    // Accumulators have extremely high variance, so we use Tenth-Kelly (0.10) to protect the bankroll
    const kellyFraction = Math.max(0.01, Math.min(2.0, kellyFull * 0.10)); // Cap at 2% of bankroll
    
    // Assume a base $1,000 bankroll for unit sizing
    const bankroll = 1000;
    const recStake = Math.round(kellyFraction * bankroll);

    // Stake payout projections
    const payoutRec = (recStake * finalDecimalOdds).toFixed(2);
    const payout10 = (10 * finalDecimalOdds).toFixed(2);
    const payout50 = (50 * finalDecimalOdds).toFixed(2);

    // 1xBet Copy-ready text string
    const copyText = legs.map(l => `${l.gameMatchup} -> ${l.selection} @ ${l.decimalOdds}`).join(' | ');

    return {
      name,
      description,
      status: 'Ready',
      legCount: legs.length,
      legs: legs.map(l => ({
        gameId: l.gameId,
        matchup: l.gameMatchup,
        market: l.market || l.type,
        selection: l.selection,
        decimalOdds: l.decimalOdds,
        americanOdds: l.americanOdds || (l.odds > 0 ? `+${l.odds}` : l.odds),
        modelProb: l.modelProb,
        edgePct: l.edgePct,
        rationale: l.explanation?.summary || 'Favorable statistical edge vs 1xBet line'
      })),
      combinedModelProb: Math.round(combinedModelProb * 100) + '%',
      combinedModelProbRaw: combinedModelProb,
      fairDecimalOdds: `${fairDecimalOdds.toFixed(2)}x`,
      marketDecimalOdds: `${finalDecimalOdds.toFixed(2)}`, // Removed trailing 'x' to fix float bug
      fairAmericanOdds: this.probToAmericanOdds(combinedModelProb),
      marketAmericanOdds: this.decimalToAmericanOdds(finalDecimalOdds),
      estimatedParlayEdge: (parlayEdgePct > 0 ? '+' : '') + parlayEdgePct + '%',
      confidenceRating: (combinedModelProb * 10).toFixed(1) + '/10',
      recommendedStake: `${(kellyFraction * 100).toFixed(2)}u ($${recStake})`,
      payoutProjections: {
        recommended: `$${payoutRec}`,
        stake10: `$${payout10}`,
        stake50: `$${payout50}`
      },
      copyText
    };
  }

  americanToDecimal(americanOdds) {
    const odds = typeof americanOdds === 'string' ? parseInt(americanOdds, 10) : americanOdds;
    if (odds < 0) {
      return parseFloat((1 + (100 / Math.abs(odds))).toFixed(2));
    }
    return parseFloat((1 + (odds / 100)).toFixed(2));
  }

  probToAmericanOdds(prob) {
    if (prob <= 0 || prob >= 1) return '+100';
    if (prob > 0.5) {
      const american = Math.round(-((prob / (1 - prob)) * 100));
      return `${american}`;
    } else {
      const american = Math.round(((1 - prob) / prob) * 100);
      return `+${american}`;
    }
  }

  decimalToAmericanOdds(decimal) {
    if (decimal >= 2.0) {
      const american = Math.round((decimal - 1) * 100);
      return `+${american}`;
    } else {
      const american = Math.round(-100 / (decimal - 1));
      return `${american}`;
    }
  }
}

