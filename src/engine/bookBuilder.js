/**
 * Pure helpers that turn one opening position into book entries. Used by the command-line
 * generator (tools/build-opening-book.mjs) and by the tests, so the logic lives in one place.
 */
import { findBestMove } from './search.js';
import { TranspositionTable } from './tt.js';
import { applyMove, canonicalPositionKey, cloneState, getResult, legalMoves } from './rules.js';
import { evaluate } from './evaluate.js';
import { EVAL } from '../config.js';

/** Attacking pressure a move leaves behind (evaluation with material removed; opponent to move, so negated). */
export function pressureAfter(state, move, weights = EVAL) {
  const c = cloneState(state);
  applyMove(c, move);
  return Math.round(-evaluate(c, { ...weights, material: 0 }));
}

/** Distinct (by symmetry) positions reached by every legal move of the side to move. */
export function distinctReplies(state) {
  const seen = new Map();
  for (const move of legalMoves(state)) {
    const next = cloneState(state);
    applyMove(next, move);
    const key = canonicalPositionKey(next);
    if (!seen.has(key)) seen.set(key, { key, state: next, move });
  }
  return [...seen.values()];
}

/**
 * Trap potential of a position where the OPPONENT is to move: the share of their replies that are
 * mistakes (they leave us at least `gap` points better than their best reply). 0..1.
 */
export function trapShare(state, { nodes = 1500, gap = 80 } = {}) {
  const replies = distinctReplies(state).filter((r) => !getResult(r.state).over);
  if (replies.length < 2) return 0;
  const scores = replies.map((r) =>
    findBestMove(r.state, { maxNodes: nodes, maxMs: 2000, variety: false, tt: new TranspositionTable(15) }).score);
  const worstForUs = Math.min(...scores); // their best reply
  const mistakes = scores.filter((v) => v - worstForUs >= gap).length;
  return Math.round((mistakes / scores.length) * 100) / 100;
}

/**
 * Build the book entry for one position where the engine is to move.
 * @returns {{ key: string, entry: {s: number, c: [string, number, number][]}, replies: {key: string, state: object}[] }}
 *          `replies` are the distinct positions after the human answers each book move (engine to move again).
 */
export function expandPosition(state, { nodes = 300000, margin = 12, trapNodes = 1500, evalWeights = EVAL, tt = null } = {}) {
  const found = findBestMove(state, {
    maxNodes: nodes, maxMs: 120000, variety: true, varietyMargin: margin, ultra: true, evalWeights,
    tt: tt || new TranspositionTable(20),
  });
  const children = [];
  const replies = new Map();
  const seenChildren = new Set();
  for (const move of found.alternatives) {
    const child = cloneState(state);
    applyMove(child, move);
    const childKey = canonicalPositionKey(child);
    if (seenChildren.has(childKey)) continue;
    seenChildren.add(childKey);
    children.push([childKey, pressureAfter(state, move, evalWeights), trapShare(child, { nodes: trapNodes })]);
    for (const r of distinctReplies(child)) {
      if (!getResult(r.state).over && !replies.has(r.key)) replies.set(r.key, { key: r.key, state: r.state });
    }
  }
  return { key: canonicalPositionKey(state), entry: { s: Math.round(found.score), c: children }, replies: [...replies.values()] };
}
