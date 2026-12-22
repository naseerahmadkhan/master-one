/**
 * Exact "forced mill" analysis of the PLACING phase (brute force, with every defence considered).
 *
 * Question answered: can the side to move force a mill using at most `n` of its own placements,
 * no matter how the opponent replies? A defender who completes a mill first counts as a successful
 * defence, so the answer is conservative: "yes" means a stone is really won before the defender
 * gets any mill of its own.
 *
 * It is a proof, not an estimate, but it only looks at the FIRST mill and only `n` stones ahead.
 * It does not judge the position that follows. Positions where either side has run out of stones
 * to place are not analysed (the answer is false).
 *
 * Used offline by the opening-book generator, and by tests.
 */
import { applyMove, canonicalPositionKey, cloneState, legalMoves } from './rules.js';

const memo = new Map();
const MAX_MEMO = 3_000_000; // entries; cleared when exceeded so a long build cannot exhaust memory

let nodeBudget = Infinity; // positions the current limited query may still visit
const OVER_BUDGET = Symbol('forced-mill budget exceeded');

/** Forget all cached results (used by tests and when the memory cap is reached). */
export function clearForcedMillCache() {
  memo.clear();
}

/** Placement points that would complete a mill for the side to move. */
function millPoints(s) {
  const points = new Set();
  for (const m of legalMoves(s)) if (m.remove >= 0) points.add(m.to);
  return points;
}

/** One placement move per target point, excluding mill-forming ones (they carry capture variants). */
function quietPlacements(s) {
  const byPoint = new Map();
  for (const m of legalMoves(s)) if (m.remove < 0 && !byPoint.has(m.to)) byPoint.set(m.to, m);
  return [...byPoint.values()];
}

/**
 * Can the side to move force a mill with at most `n` placements?
 * @param {object} s  Position with the attacker to move (not modified).
 * @param {number} n  Placements the attacker may use, counting the move to be made now.
 */
export function canForceMill(s, n) {
  if (--nodeBudget < 0) throw OVER_BUDGET;
  if (s.hand[s.turn] <= 0) return false;
  if (millPoints(s).size > 0) return true;
  if (n <= 1) return false;

  const key = canonicalPositionKey(s) + '|' + n;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  if (memo.size > MAX_MEMO) memo.clear();

  let result = false;
  for (const move of quietPlacements(s)) {
    const afterAttack = cloneState(s);
    applyMove(afterAttack, move);
    const defender = afterAttack.turn;
    if (afterAttack.hand[defender] <= 0) continue; // cannot reason about it: not counted as forced
    if (millPoints(afterAttack).size > 0) continue; // the defender mills first: this attack fails

    // Try replies that block the attacker's next mill first: they refute a failing attack fastest.
    const threats = new Set();
    const flipped = cloneState(afterAttack);
    flipped.turn = 3 - flipped.turn;
    for (const t of millPoints(flipped)) threats.add(t);
    const replies = quietPlacements(afterAttack).sort((a, b) => (threats.has(b.to) ? 1 : 0) - (threats.has(a.to) ? 1 : 0));

    let everyReplyLoses = true;
    for (const reply of replies) {
      const next = cloneState(afterAttack);
      applyMove(next, reply);
      if (!canForceMill(next, n - 1)) {
        everyReplyLoses = false;
        break;
      }
    }
    if (everyReplyLoses) {
      result = true;
      break;
    }
  }
  memo.set(key, result);
  return result;
}

/**
 * Exact trap and safety data for a move that has just been played.
 * @param {object} afterMove  Position after our move (the opponent is to move).
 * @param {number} trapStones   Stones we may use to punish a reply (K).
 * @param {number} safetyStones Stones the opponent may use to attack us.
 * @returns {{ replies: number, losing: number, unsafe: boolean }}
 *   replies - distinct (by symmetry) non-mill replies the opponent has
 *   losing  - how many of them let us force a mill within `trapStones` (the opponent's mistakes)
 *   unsafe  - the opponent can force a mill against us within `safetyStones` (our move was bad)
 */
export function trapProfile(afterMove, trapStones, safetyStones = trapStones) {
  const unsafe = canForceMill(afterMove, safetyStones);
  const distinct = new Map();
  for (const reply of quietPlacements(afterMove)) {
    const next = cloneState(afterMove);
    applyMove(next, reply);
    const key = canonicalPositionKey(next);
    if (!distinct.has(key)) distinct.set(key, next);
  }
  let losing = 0;
  for (const next of distinct.values()) if (canForceMill(next, trapStones)) losing++;
  return { replies: distinct.size, losing, unsafe };
}

/**
 * Like canForceMill, but gives up after visiting `maxNodes` positions.
 * @returns {boolean|null} true / false, or null when the limit was reached (answer unknown).
 */
export function canForceMillLimited(s, n, maxNodes = 3_000_000) {
  nodeBudget = maxNodes;
  try {
    return canForceMill(s, n);
  } catch (e) {
    if (e === OVER_BUDGET) return null;
    throw e;
  } finally {
    nodeBudget = Infinity;
  }
}

/**
 * Every move of the side to move that keeps a forced mill within `n` stones: a move that completes a
 * mill right now, or a quiet placement after which every reply still loses a stone.
 * One representative move per target point. Empty when no forced mill exists.
 * @returns {{ move: object, immediate: boolean }[]}
 */
export function forcedMillMoves(s, n) {
  const winning = [];
  if (s.hand[s.turn] <= 0) return winning;
  const mills = legalMoves(s).filter((m) => m.remove >= 0);
  if (mills.length > 0) {
    const seen = new Set();
    for (const m of mills) if (!seen.has(m.to)) { seen.add(m.to); winning.push({ move: m, immediate: true }); }
    return winning;
  }
  if (n <= 1) return winning;
  for (const move of quietPlacements(s)) {
    const afterAttack = cloneState(s);
    applyMove(afterAttack, move);
    if (afterAttack.hand[afterAttack.turn] <= 0 || millPoints(afterAttack).size > 0) continue;
    const everyReplyLoses = quietPlacements(afterAttack).every((reply) => {
      const next = cloneState(afterAttack);
      applyMove(next, reply);
      return canForceMill(next, n - 1);
    });
    if (everyReplyLoses) winning.push({ move, immediate: false });
  }
  return winning;
}

/**
 * Does playing `move` keep a forced mill within `n` stones (counting this move)?
 * True when the move completes a mill, or when it is a quiet placement after which the opponent has no
 * mill of its own and every reply still lets us force one. Unlike forcedMillMoves this also accepts a
 * quiet move when a mill was available: it may simply be a stronger way to win material.
 */
export function keepsForcedMill(s, move, n) {
  if (move.remove >= 0) return true;
  if (n <= 1) return false;
  const afterMove = cloneState(s);
  applyMove(afterMove, move);
  if (afterMove.hand[afterMove.turn] <= 0 || millPoints(afterMove).size > 0) return false;
  return quietPlacements(afterMove).every((reply) => {
    const next = cloneState(afterMove);
    applyMove(next, reply);
    return canForceMill(next, n - 1);
  });
}
