import test from 'node:test';
import assert from 'node:assert/strict';
import { settle } from './src/clvTracker.js';
import { findSameMatch } from './src/teamMatch.js';
import { EdgeCalculator } from './src/edgeCalculator.js';
import { ParlayEngine } from './src/parlayEngine.js';
import { DataCollector } from './src/dataCollector.js';
import { SoccerModel } from './src/soccerModel.js';
import { clampAdj } from './src/predictiveAnalyst.js';

test('settles every market', () => {
  assert.equal(settle('Home Win (1)', 2, 1), 'WON'); // older ledger format
  assert.equal(settle('Draw', 1, 1), 'WON');
  assert.equal(settle('Under 2.5', 2, 1), 'LOST');
  assert.equal(settle('Over 3', 2, 1), 'VOID');
  assert.equal(settle('Over 3.5', 2, 2), 'WON');
  assert.equal(settle('Home 0', 1, 1), 'VOID');
  assert.equal(settle('Home -1.5', 2, 1), 'LOST');
  assert.equal(settle('Away +1', 2, 1), 'VOID');
  assert.equal(settle('Away +1.5', 2, 1), 'WON');
  assert.throws(() => settle('Corners', 1, 1));
});

test('value rules: needs an edge, rejects implausible ones, caps the stake', () => {
  const e = new EdgeCalculator();
  assert.equal(e.evaluateBet(1.9, 0.5), null);
  assert.equal(e.evaluateBet(3, 0.5), null);
  const bet = e.evaluateBet(2, 0.55);
  assert.ok(Math.abs(bet.ev - 0.1) < 1e-9);
  assert.equal(bet.stakePct, 2);
});

test('no bet when Pinnacle disagrees, or its goals line is missing', () => {
  const e = new EdgeCalculator();
  const over = (p) => ({ line: { over: p, under: 1 - p } });
  const game = { targetOdds: { totals: { point: 2.5, over: 2, under: 1.8 } }, pinnacleTrueProbs: { totals: {} } };
  assert.equal(e.findEdges(game, over(0.55), over(0.52)).length, 1);
  assert.equal(e.findEdges(game, over(0.55), over(0.51)).length, 0); // Claude alone cannot create a bet
  assert.equal(e.findEdges(game, over(0.5), over(0.52)).length, 0); // but it can rule one out
  assert.equal(e.findEdges({ ...game, pinnacleTrueProbs: {} }, over(0.55), over(0.52)).length, 0);
});

test('slips: one leg per match, merged when identical, no stake without an edge', () => {
  const leg = (gameId, prob, decimalOdds) => ({ gameId, prob, decimalOdds });
  const p = new ParlayEngine();
  const slips = p.buildParlays([leg(1, 0.6, 1.8), leg(1, 0.5, 2.2), leg(2, 0.5, 2.1)], [5, 7, 9]);
  assert.equal(slips.length, 1);
  assert.equal(slips[0].legs.length, 2);
  assert.equal(p.buildParlays([leg(1, 0.6, 1.8)]).length, 0);
  assert.match(p.constructSlip([leg(1, 0.5, 1.5), leg(2, 0.5, 1.5)]).recommendedStake, /^0\.00%/);
});

test('handicaps pair Home -1.5 with Away +1.5 and skip quarter lines', () => {
  const o = (name, point, price) => ({ name, point, price });
  const game = { home_team: 'A', away_team: 'B', bookmakers: [{ key: 'x', markets: [{ key: 'spreads', outcomes: [
    o('A', -1.5, 2), o('B', 1.5, 1.8), o('A', -1.25, 1.9), o('B', 1.25, 1.9)] }] }] };
  assert.deepEqual(new DataCollector().extractBookmakerOdds(game, 'x').spreads, { point: -1.5, home: 2, away: 1.8 });
});

test('model probabilities add up and prices round-trip', () => {
  const m = new SoccerModel();
  const p = m.evaluate({ home: 1.8, away: 0.9 }, { spreads: { point: -0.5 } });
  assert.ok(Math.abs(p.h2h.home + p.h2h.draw + p.h2h.away - 1) < 1e-9);
  assert.ok(Math.abs(p.spreads.home - p.h2h.home) < 1e-9); // -0.5 is the same bet as a home win
  // Every goals line, including quarter lines, must recover the same expected goals.
  const matrix = m.buildProbabilityMatrix(1.8, 0.9);
  for (const point of [2.25, 2.5, 2.75, 3]) {
    const x = m.solveImpliedXG({ h2h: p.h2h, totals: { point, ...m.calculateTotals(matrix, point) } });
    assert.ok(Math.abs(x.lambdaH - 1.8) < 0.02 && Math.abs(x.lambdaA - 0.9) < 0.02, `line ${point}`);
  }
  assert.ok(m.calculateTotals(matrix, 2.75).over < m.calculateTotals(matrix, 2.5).over);
});

test('clamps Claude and matches teams across providers', () => {
  assert.equal(clampAdj(50), 10);
  assert.equal(clampAdj('x'), 0);
  const kickoff = '2026-01-01T15:00:00Z';
  const c = [{ home: 'Bayern Munich', away: 'Mainz', kickoff }, { home: 'Inter Milan', away: 'AC Milan', kickoff }];
  assert.equal(findSameMatch({ home: 'FC Bayern München', away: '1. FSV Mainz 05', kickoff }, c), c[0]);
  assert.equal(findSameMatch({ home: 'FC Internazionale Milano', away: 'AC Milan', kickoff }, c), c[1]);
  assert.equal(findSameMatch({ home: 'Arsenal FC', away: 'Chelsea FC', kickoff }, c), null);
});
