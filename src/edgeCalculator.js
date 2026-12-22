const MIN_EV = 0.03;         // expected profit per unit staked
const MAX_EV = 0.15;         // anything bigger is almost always a stale price or wrong match, not value
const PROB_FLOOR = 0.45;
const KELLY_FRACTION = 0.25;
const MAX_STAKE_PCT = 2;     // of bankroll

export class EdgeCalculator {
  /**
   * Bets whose 1xBet price beats our probability, best first. `marketProbs` comes from Pinnacle alone:
   * the full edge must exist there too, so Claude's news review can rule a bet out but never create one.
   */
  findEdges(game, probs, marketProbs) {
    const odds = game.targetOdds;
    if (!odds) return [];
    const bets = [];
    const add = (type, selection, price, prob, marketProb) => {
      if (!(marketProb * price - 1 >= MIN_EV)) return;
      const bet = this.evaluateBet(price, prob);
      if (bet) bets.push({ type, selection, ...bet });
    };

    if (odds.h2h) {
      add('1X2', 'Home Win', odds.h2h.home, probs.h2h.home, marketProbs.h2h.home);
      add('1X2', 'Draw', odds.h2h.draw, probs.h2h.draw, marketProbs.h2h.draw);
      add('1X2', 'Away Win', odds.h2h.away, probs.h2h.away, marketProbs.h2h.away);
    }
    // Goals and handicap bets depend on total goals, so they need Pinnacle's goals line.
    if (!game.pinnacleTrueProbs?.totals) return bets.sort((a, b) => b.ev - a.ev);
    if (odds.totals && Number.isInteger(odds.totals.point * 2)) {
      add('Total Goals', `Over ${odds.totals.point}`, odds.totals.over, probs.line.over, marketProbs.line.over);
      add('Total Goals', `Under ${odds.totals.point}`, odds.totals.under, probs.line.under, marketProbs.line.under);
    }
    if (odds.spreads && probs.spreads) {
      const signed = (n) => `${n > 0 ? '+' : ''}${n === 0 ? 0 : n}`;
      const pt = odds.spreads.point;
      // ponytail: whole-goal lines ignore the refund chance, which slightly overstates EV size but never its sign
      add('Asian Handicap', `Home ${signed(pt)}`, odds.spreads.home, probs.spreads.home, marketProbs.spreads.home);
      add('Asian Handicap', `Away ${signed(-pt)}`, odds.spreads.away, probs.spreads.away, marketProbs.spreads.away);
    }
    return bets.sort((a, b) => b.ev - a.ev);
  }

  evaluateBet(price, prob) {
    if (!price || price <= 1 || !prob || prob < PROB_FLOOR) return null;
    const ev = prob * price - 1;
    if (ev < MIN_EV || ev > MAX_EV) return null;
    const stakePct = Math.min(MAX_STAKE_PCT, (ev / (price - 1)) * KELLY_FRACTION * 100);
    return { decimalOdds: price, prob, ev, stakePct: Math.round(stakePct * 100) / 100 };
  }
}
