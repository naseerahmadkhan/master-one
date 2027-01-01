/**
 * Pure helpers that turn one opening position into book entries. Used by the command-line
 * generator (tools/build-opening-book.mjs) and by the tests, so the logic lives in one place.
 */
import { findBestMove } from './search.js';
import { TranspositionTable } from './tt.js';
import { applyMove, canonicalPositionKey, cloneState, getResult, legalMoves } from './rules.js';
import { evaluate } from './evaluate.js';
import { trapProfile } from './forcedMill.js';
import { BOOK, EVAL } from '../config.js';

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
 * Build the book entry for one position where the engine is to move.
 * @returns {{ key: string, entry: {s: number, c: [string, number, number, number, number][]}, replies: {key: string, state: object}[] }}
 *          Each child is [childKey, pressure, losingReplies, totalReplies, unsafe(0|1)].
 *          `replies` are the distinct positions after the human answers each book move (engine to move again).
 */
export function expandPosition(state, { nodes = 300000, margin = 12, trapStones = BOOK.trapStones, safetyStones = BOOK.safetyStones, evalWeights = EVAL, tt = null, topK = 0, verifyFactor = 0.4 } = {}) {
  const found = findBestMove(state, {
    maxNodes: nodes, maxMs: 120000, variety: true, varietyMargin: margin, verifyFactor, ultra: true, evalWeights,
    tt: tt || new TranspositionTable(20),
  });
  let children = [];
  const childMeta = [];
  const seenChildren = new Set();
  for (const move of found.alternatives) {
    const child = cloneState(state);
    applyMove(child, move);
    const childKey = canonicalPositionKey(child);
    if (seenChildren.has(childKey)) continue;
    seenChildren.add(childKey);
    const profile = trapProfile(child, trapStones, safetyStones);
    const pressure = pressureAfter(state, move, evalWeights);
    const unsafe = profile.unsafe ? 1 : 0;
    const trapRate = profile.replies > 0 ? profile.losing / profile.replies : 0;
    const entry = [childKey, pressure, profile.losing, profile.replies, unsafe];
    children.push(entry);
    childMeta.push({ child, childKey, pressure, unsafe, trapRate, entry });
  }
  let expandList = childMeta;
  if (topK > 0 && childMeta.length > topK) {
    const ranked = [...childMeta].sort((a, b) =>
      (a.unsafe - b.unsafe) || (b.trapRate - a.trapRate) || (b.pressure - a.pressure));
    expandList = ranked.slice(0, topK);
    children = expandList.map((x) => x.entry);
  }
  const replies = new Map();
  for (const item of expandList) {
    for (const r of distinctReplies(item.child)) {
      if (!getResult(r.state).over && !replies.has(r.key)) replies.set(r.key, { key: r.key, state: r.state });
    }
  }
  return { key: canonicalPositionKey(state), entry: { s: Math.round(found.score), c: children }, replies: [...replies.values()] };
}
