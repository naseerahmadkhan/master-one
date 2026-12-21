// Tests for Ultra's attacking style: pressure tie-break, draw contempt option and the personalities.
import assert from 'node:assert/strict';
import { findBestMove } from '../src/engine/search.js';
import { evaluate } from '../src/engine/evaluate.js';
import { applyMove, cloneState, createState, getResult, legalMoves } from '../src/engine/rules.js';
import { EVAL, ULTRA, ULTRA_PROFILES } from '../src/config.js';

const rngFrom = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const pressureAfter = (state, move, weights) => {
  const c = cloneState(state);
  applyMove(c, move);
  return -evaluate(c, { ...weights, material: 0 }); // the opponent is to move after `move`
};

// ---- 1. configuration sanity ------------------------------------------------------------------
assert.ok(ULTRA_PROFILES.length >= 5 && ULTRA_PROFILES.some((p) => p.key === 'assassin'), 'assassin personality present');
assert.equal(new Set(ULTRA_PROFILES.map((p) => p.key)).size, ULTRA_PROFILES.length, 'profile keys are unique');
assert.ok(ULTRA.baseVarietyMargin <= 12, 'a margin above 12 measured as clearly weaker (25 lost 9-26)');
assert.equal(ULTRA.contempt, 0, 'contempt measured as no help (25) or harmful (70); keep it off');

// ---- 2. the tie-break prefers moves that leave more pressure ------------------------------------
{
  // find a position where several moves are within a wide window, so there is a real choice
  const rand = rngFrom(5);
  let found = null;
  for (let g = 0; g < 60 && !found; g++) {
    const s = createState();
    for (let i = 0; i < 4 + (g % 8) && !getResult(s).over; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(rand() * mv.length)]); }
    if (getResult(s).over) continue;
    const probe = findBestMove(s, { maxNodes: 4000, ultra: true, variety: true, varietyMargin: 60, random: rngFrom(g) });
    if (probe.candidates >= 3) found = s;
  }
  assert.ok(found, 'need a position with at least 3 near-equal moves');
  const meanPressure = (attackBias) => {
    let total = 0;
    const runs = 80;
    for (let seed = 1; seed <= runs; seed++) {
      const f = findBestMove(found, { maxNodes: 4000, ultra: true, variety: true, varietyMargin: 60, attackBias, evalWeights: EVAL, random: rngFrom(seed) });
      total += pressureAfter(found, f.move, EVAL);
    }
    return total / runs;
  };
  const random = meanPressure(0);
  const biased = meanPressure(15);
  assert.ok(biased > random, `pressure tie-break should raise average pressure (${biased.toFixed(1)} vs ${random.toFixed(1)})`);
}

// ---- 3. with the options off, play is exactly what it was before ---------------------------------
{
  const rand = rngFrom(9);
  const s = createState();
  for (let i = 0; i < 10; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(rand() * mv.length)]); }
  for (let seed = 1; seed <= 4; seed++) {
    const plain = findBestMove(s, { maxNodes: 3000, random: rngFrom(seed) });
    const off = findBestMove(s, { maxNodes: 3000, attackBias: 0, contempt: 0, random: rngFrom(seed) });
    assert.deepEqual(plain.move, off.move, 'attackBias 0 / contempt 0 must not change the chosen move');
  }
}

// ---- 4. mate scores are never touched by contempt -------------------------------------------------
{
  // White to move with a mill available: contempt must not hide a winning capture.
  const s = createState();
  s.hand = [0, 0, 0]; s.onBoard = [0, 3, 3]; s.turn = 1;
  [0, 1, 4].forEach((p) => (s.board[p] = 1));
  [10, 12, 20].forEach((p) => (s.board[p] = 2));
  const a = findBestMove(s, { maxNodes: 2000, contempt: 60, variety: false });
  assert.ok(a.move.remove >= 0, 'contempt must not stop the engine taking a winning mill');
}

console.log('ATTACK TESTS PASSED (5 personalities, margin guard, pressure tie-break, options-off identical, contempt-safe)');
