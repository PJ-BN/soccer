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

  // Reverse-engineers the bookmaker's sharp probabilities to find True xG
  solveImpliedXG(trueProbs) {
    let bestLambdaH = 1.2;
    let bestLambdaA = 1.0;
    let minError = Infinity;

    // Grid search for best lambdas
    for (let lh = 0.5; lh <= 3.5; lh += 0.05) {
      for (let la = 0.3; la <= 3.5; la += 0.05) {
        const matrix = this.buildProbabilityMatrix(lh, la);
        
        let err = 0;
        
        if (trueProbs.h2h) {
          const { home, draw, away } = this.calculate1X2(matrix);
          err += Math.pow(home - trueProbs.h2h.home, 2);
          err += Math.pow(draw - trueProbs.h2h.draw, 2);
          err += Math.pow(away - trueProbs.h2h.away, 2);
        }

        if (trueProbs.totals) {
          const { over, under } = this.calculateTotals(matrix, 2.5);
          err += Math.pow(over - trueProbs.totals.over, 2);
          err += Math.pow(under - trueProbs.totals.under, 2);
        }

        if (err < minError) {
          minError = err;
          bestLambdaH = lh;
          bestLambdaA = la;
        }
      }
    }

    return { lambdaH: bestLambdaH, lambdaA: bestLambdaA, mse: minError };
  }

  evaluateMatch(game) {
    if (!game.pinnacleTrueProbs) return null;

    // 1. Solve for Implied xG using Pinnacle's sharp lines
    const { lambdaH, lambdaA } = this.solveImpliedXG(game.pinnacleTrueProbs);

    // 2. Build the Bivariate Poisson matrix
    const matrix = this.buildProbabilityMatrix(lambdaH, lambdaA);

    // 3. Extract final probabilities
    const h2hProbs = this.calculate1X2(matrix);
    const totalProbs = this.calculateTotals(matrix, 2.5);
    
    let spreadProbs = null;
    if (game.targetOdds && game.targetOdds.spreads) {
      spreadProbs = this.calculateHandicap(matrix, game.targetOdds.spreads.point);
    }

    return {
      expectedGoals: { home: parseFloat(lambdaH.toFixed(2)), away: parseFloat(lambdaA.toFixed(2)) },
      probabilities: {
        h2h: h2hProbs,
        totals: totalProbs,
        spreads: spreadProbs
      },
      matrix
    };
  }

  buildProbabilityMatrix(lambdaH, lambdaA) {
    const maxGoals = 9;
    const scoreMatrix = Array(maxGoals + 1).fill(0).map(() => Array(maxGoals + 1).fill(0));
    const rho = -0.05; // Dixon-Coles
    
    for (let i = 0; i <= maxGoals; i++) {
      for (let j = 0; j <= maxGoals; j++) {
        let prob = this.poisson(i, lambdaH) * this.poisson(j, lambdaA);
        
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
    let over = 0, under = 0;
    for (let i = 0; i < matrix.length; i++) {
      for (let j = 0; j < matrix[i].length; j++) {
        if ((i + j) > line) over += matrix[i][j];
        else under += matrix[i][j];
      }
    }
    const total = over + under;
    return { over: over/total, under: under/total };
  }

  calculateHandicap(matrix, homePoint) {
    let home = 0, away = 0;
    for (let i = 0; i < matrix.length; i++) {
      for (let j = 0; j < matrix[i].length; j++) {
        // Apply the point spread to home goals
        const adjustedHome = i + homePoint;
        if (adjustedHome > j) home += matrix[i][j];
        else if (adjustedHome < j) away += matrix[i][j];
        // If adjustedHome === j, it is a push and excluded from Win/Loss ratio
      }
    }
    const total = home + away;
    if (total === 0) return { home: 0, away: 0 };
    return { home: home/total, away: away/total };
  }
}
