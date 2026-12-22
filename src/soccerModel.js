export class SoccerModel {
  /**
   * Calculates the Poisson probability of a team scoring exactly 'k' goals given an expectation 'lambda'
   */
  poisson(k, lambda) {
    if (k < 0) return 0;
    
    // e^(-lambda) * (lambda^k / k!)
    let fact = 1;
    for (let i = 1; i <= k; i++) {
      fact *= i;
    }
    return (Math.pow(Math.E, -lambda) * Math.pow(lambda, k)) / fact;
  }

  /** Expected goals that best reproduce a bookmaker's margin-free prices. Coarse search, then fine. */
  solveImpliedXG(trueProbs) {
    const error = (lh, la) => {
      const matrix = this.buildProbabilityMatrix(lh, la);
      let err = 0;
      if (trueProbs.h2h) {
        const p = this.calculate1X2(matrix);
        err += (p.home - trueProbs.h2h.home) ** 2 + (p.draw - trueProbs.h2h.draw) ** 2 + (p.away - trueProbs.h2h.away) ** 2;
      }
      if (trueProbs.totals) {
        const p = this.calculateTotals(matrix, trueProbs.totals.point);
        err += 2 * (p.over - trueProbs.totals.over) ** 2;
      }
      return err;
    };
    let best = { h: 1.2, a: 1.0, err: Infinity };
    const search = (h0, h1, a0, a1, step) => {
      for (let h = h0; h <= h1 + 1e-9; h += step) {
        for (let a = a0; a <= a1 + 1e-9; a += step) {
          const err = error(h, a);
          if (err < best.err) best = { h, a, err };
        }
      }
    };
    search(0.2, 4.5, 0.2, 4.5, 0.1);
    const { h, a } = best;
    search(Math.max(0.1, h - 0.1), h + 0.1, Math.max(0.1, a - 0.1), a + 0.1, 0.01);
    return { lambdaH: best.h, lambdaA: best.a, mse: best.err };
  }

  /**
   * Expected goals for one match from earlier results in the same competition.
   * `results` are football-data.org matches; only finished ones before `kickoff` count.
   * Returns null when there is too little data to say anything.
   */
  lambdasFromResults(results, homeId, awayId, kickoff, minGames = 5) {
    const SHRINK = 6; // games of league-average form mixed in, so early-season extremes are damped
    const teams = {};
    const team = (id) => (teams[id] ??= { n: 0, scored: 0, conceded: 0 });
    let n = 0, homeGoals = 0, awayGoals = 0;
    for (const m of results) {
      const h = m.score?.fullTime?.home, a = m.score?.fullTime?.away;
      if (h == null || a == null || m.utcDate >= kickoff) continue;
      const H = team(m.homeTeam.id), A = team(m.awayTeam.id);
      H.n++; H.scored += h; H.conceded += a;
      A.n++; A.scored += a; A.conceded += h;
      n++; homeGoals += h; awayGoals += a;
    }
    const H = team(homeId), A = team(awayId);
    if (n < 40 || H.n < minGames || A.n < minGames) return null;

    const avg = (homeGoals + awayGoals) / n / 2;
    const strength = (goals, games) => (goals + SHRINK * avg) / (games + SHRINK) / avg;
    return {
      home: (homeGoals / n) * strength(H.scored, H.n) * strength(A.conceded, A.n),
      away: (awayGoals / n) * strength(A.scored, A.n) * strength(H.conceded, H.n)
    };
  }

  /** Probabilities for every market from expected goals. */
  evaluate(lambdas, targetOdds = null) {
    const matrix = this.buildProbabilityMatrix(lambdas.home, lambdas.away);
    let top = { p: -1 };
    matrix.forEach((row, i) => row.forEach((p, j) => { if (p > top.p) top = { p, score: `${i}-${j}` }; }));
    return {
      h2h: this.calculate1X2(matrix),
      totals: this.calculateTotals(matrix, 2.5),
      // the exact lines the bookmaker offers
      line: targetOdds?.totals ? this.calculateTotals(matrix, targetOdds.totals.point) : null,
      spreads: targetOdds?.spreads ? this.calculateHandicap(matrix, targetOdds.spreads.point) : null,
      scoreline: top.score
    };
  }

  buildProbabilityMatrix(lambdaH, lambdaA) {
    const maxGoals = 9;
    const scoreMatrix = Array(maxGoals + 1).fill(0).map(() => Array(maxGoals + 1).fill(0));
    const rho = -0.05; // Dixon-Coles
    const homeP = scoreMatrix.map((_, k) => this.poisson(k, lambdaH));
    const awayP = scoreMatrix.map((_, k) => this.poisson(k, lambdaA));
    
    for (let i = 0; i <= maxGoals; i++) {
      for (let j = 0; j <= maxGoals; j++) {
        let prob = homeP[i] * awayP[j];
        
        if (i === 0 && j === 0) prob *= (1 - (lambdaH * lambdaA * rho));
        else if (i === 0 && j === 1) prob *= (1 + (lambdaH * rho));
        else if (i === 1 && j === 0) prob *= (1 + (lambdaA * rho));
        else if (i === 1 && j === 1) prob *= (1 - rho);

        prob = Math.max(0, prob);
        scoreMatrix[i][j] = prob;
      }
    }
    
    return scoreMatrix;
  }

  calculate1X2(matrix) {
    let home = 0, draw = 0, away = 0;
    for (let i = 0; i < matrix.length; i++) {
      for (let j = 0; j < matrix[i].length; j++) {
        if (i > j) home += matrix[i][j];
        else if (i === j) draw += matrix[i][j];
        else away += matrix[i][j];
      }
    }
    const total = home + draw + away;
    return { home: home/total, draw: draw/total, away: away/total };
  }

  calculateTotals(matrix, line) {
    const over = this.lineProb(matrix, (h, a) => h + a, line);
    return { over, under: 1 - over };
  }

  calculateHandicap(matrix, homePoint) {
    const home = this.lineProb(matrix, (h, a) => h - a, -homePoint);
    return { home, away: 1 - home };
  }

  /**
   * Fair price (as a probability) that value(h, a) beats a line. Whole lines refund ties;
   * quarter lines such as 2.75 are half a bet on 2.5 and half on 3.
   */
  lineProb(matrix, value, line) {
    const parts = Number.isInteger(line * 2) ? [line] : [line - 0.25, line + 0.25];
    let win = 0, lose = 0;
    matrix.forEach((row, h) => row.forEach((p, a) => {
      for (const part of parts) {
        const v = value(h, a);
        if (v > part) win += p;
        else if (v < part) lose += p;
      }
    }));
    return win / (win + lose);
  }
}
