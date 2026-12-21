/**
 * Post-game mistake analysis: "learn from a loss".
 *
 * After a game the engine lost, every one of its recent moves is re-examined with a much larger
 * search than it had at the time. A move counts as a MISTAKE only when
 *   1. a clearly better alternative exists (it scores `threshold` points higher), and
 *   2. that verdict survives a second, even larger search (so search noise is not "learned"), and
 *   3. the position was not already hopeless (nothing to correct when every move loses).
 *
 * Each confirmed mistake becomes two small records the search reads at the root next game:
 *   - AVOID  the position that the mistaken move led to  (strong penalty)
 *   - PREFER the position that the better move led to     (small bonus)
 * Positions are stored by their symmetry-canonical key, so mirrored or rotated copies of the
 * same position - and the same position reached by a different move order - are all covered.
 *
 * This module is pure (no React, no storage), so it runs in a Web Worker or in Node tests.
 */
import { findBestMove } from './search.js';
import { TranspositionTable } from './tt.js';
import { applyMove, canonicalPositionKey, cloneState, getResult, sameMove } from './rules.js';
import { LEARNING } from '../config.js';

/** |score| above this means the search found a forced win or loss (search uses +/-30000). */
const MATE_THRESHOLD = 29000;
/** A drop can never be reported larger than this (a lost game is a "10 piece" swing at most). */
const MAX_DROP = 1000;

/** @returns {object} The position after `move` (the input state is not modified). */
function positionAfter(state, move) {
  const next = cloneState(state);
  applyMove(next, move);
  return next;
}

/**
 * Score a position from the point of view of the side to move, using a fixed search budget.
 * Game-over positions are scored directly instead of searched.
 */
function scoreFor(mover, position, search) {
  const result = getResult(position);
  if (result.over) {
    if (result.winner === 0) return 0;
    return result.winner === mover ? MATE_THRESHOLD + 1000 : -(MATE_THRESHOLD + 1000);
  }
  // The opponent is to move in `position`, so negate their score to get ours.
  return -findBestMove(position, search).score;
}

/**
 * Compare the move that was played with the best move at one position.
 * @returns {{ bestMove: object, bestScore: number, playedScore: number, drop: number, same: boolean }}
 */
export function judgeMove(preState, playedMove, { nodes, maxMs, tablebase }) {
  const search = { maxNodes: nodes, maxMs, variety: false, tablebase, tt: new TranspositionTable(18) };
  const best = findBestMove(preState, search);
  const mover = preState.turn;
  const bestChild = positionAfter(preState, best.move);
  const playedChild = positionAfter(preState, playedMove);
  const same = sameMove(best.move, playedMove) || canonicalPositionKey(bestChild) === canonicalPositionKey(playedChild);
  if (same || best.forced) {
    return { bestMove: best.move, bestScore: best.score, playedScore: best.score, drop: 0, same: true };
  }
  const playedScore = scoreFor(mover, playedChild, search);
  const drop = Math.min(MAX_DROP, Math.max(0, best.score - playedScore));
  return { bestMove: best.move, bestScore: best.score, playedScore, drop, same: false };
}

/**
 * Study the engine's moves from a lost game and return corrections to remember.
 * @param {{ state: object, move: object }[]} plies  The engine's moves in game order; `state` is
 *        the position BEFORE the move.
 * @param {object} [options]  Defaults come from LEARNING in config.js.
 * @returns {{ corrections: {key: string, bias: number, kind: 'avoid'|'prefer', drop: number, ply: number}[],
 *             mistakes: object[], studied: number }}
 */
export function analyzeEngineMoves(plies, options = {}) {
  const {
    nodes = LEARNING.analysisNodes,
    confirmNodes = LEARNING.analysisConfirmNodes,
    maxMs = LEARNING.analysisMaxMs,
    window = LEARNING.analysisWindow,
    threshold = LEARNING.analysisDropThreshold,
    maxCorrections = LEARNING.maxCorrectionsPerGame,
    avoidMin = LEARNING.correctionAvoidMin,
    avoidMax = LEARNING.correctionAvoidMax,
    preferBonus = LEARNING.correctionPreferBonus,
    tablebase = null,
    shouldStop = null,
    onProgress = null,
  } = options;

  const first = Math.max(0, plies.length - window);
  const mistakes = [];
  let studied = 0;

  for (let i = first; i < plies.length && mistakes.length < maxCorrections; i++) {
    if (shouldStop && shouldStop()) break;
    if (onProgress) onProgress(i - first, plies.length - first);
    const { state, move } = plies[i];
    studied++;

    // Quick look first; only suspicious moves earn the expensive confirmation search.
    const quick = judgeMove(state, move, { nodes, maxMs, tablebase });
    if (quick.same || quick.drop < threshold || quick.bestScore <= -MATE_THRESHOLD) continue;

    const sure = judgeMove(state, move, { nodes: confirmNodes, maxMs, tablebase });
    if (sure.same || sure.drop < threshold * 0.75 || sure.bestScore <= -MATE_THRESHOLD) continue;

    mistakes.push({ ply: i, played: move, better: sure.bestMove, drop: sure.drop, bestScore: sure.bestScore, playedScore: sure.playedScore, state });
  }

  const corrections = [];
  for (const m of mistakes) {
    const avoidKey = canonicalPositionKey(positionAfter(m.state, m.played));
    const preferKey = canonicalPositionKey(positionAfter(m.state, m.better));
    const penalty = Math.max(avoidMin, Math.min(avoidMax, Math.round(m.drop)));
    corrections.push({ key: avoidKey, bias: -penalty, kind: 'avoid', drop: m.drop, ply: m.ply });
    if (preferKey !== avoidKey) {
      corrections.push({ key: preferKey, bias: preferBonus, kind: 'prefer', drop: m.drop, ply: m.ply });
    }
  }

  // Plain data only (the caller may be a Worker); the full states are not needed any more.
  return {
    corrections,
    studied,
    mistakes: mistakes.map(({ state, ...rest }) => rest),
  };
}
