/**
 * Negamax alpha-beta search (principal variation search) with iterative deepening,
 * 32-way symmetry-normalized transposition table with depth-preferred replacement,
 * cross-game experience/variation learning, killer/history & flying move ordering,
 * unconditional repetition detection, optional endgame tablebase hook (disabled by
 * default via config.TABLEBASE.enabled), and node + time budgets.
 */
import { legalMoves, applyMove, undoMove, cloneState, totalPieces, positionKey, canonicalPosition, sameMove } from './rules.js';
import { evaluate } from './evaluate.js';
import { MILLS_BY_POINT, SYMMETRIES, INV_SYMMETRIES, JUNCTIONS, other } from './board.js';
import { lookupTablebase } from './tablebase.js';
import { EVAL, SEARCH, RULES, TABLEBASE } from '../config.js';

const WIN = 30000;
const EXACT = 0;
const LOWER = 1;
const UPPER = 2;
const ABORT = { abort: true };

function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}

function mapMove(m, table) {
  if (!m) return null;
  return {
    from: m.from >= 0 ? table[m.from] : -1,
    to: table[m.to],
    remove: m.remove >= 0 ? table[m.remove] : -1,
  };
}

/**
 * Find the best move for `state.turn` using iterative-deepening PVS alpha-beta.
 * @param {object} state - Current game state (not mutated).
 * @param {object} [options={}] - Search budget, learning maps, and eval profile options.
 * @returns {object|null} Best move metadata, or null if no legal moves exist.
 */
export function findBestMove(state, options = {}) {
  const maxNodes = options.maxNodes || 100;
  const maxDepth = options.maxDepth || SEARCH.maxDepth;
  const defaultMinDepth = maxNodes <= 100 ? 1 : maxNodes <= 1000 ? 2 : SEARCH.minDepth;
  const minDepth = options.minDepth === undefined ? defaultMinDepth : options.minDepth;
  const maxMs = options.maxMs || SEARCH.maxMs;
  const random = options.random || Math.random;
  const gameHistory = options.history || new Map();
  const experience = options.experience || null;
  const variations = options.variations || null;
  const tablebase = TABLEBASE.enabled ? options.tablebase || null : null;
  const ultra = Boolean(options.ultra);
  const evalWeights = options.evalWeights || EVAL;
  const variety = options.variety !== false;
  const repetition = options.repetition !== false;
  const margin = options.varietyMargin === undefined ? SEARCH.varietyMargin : options.varietyMargin;

  let s = cloneState(state);
  const table = new Map();
  const path = new Set();
  const killers = [];
  const history = new Array(25 * 24).fill(0);
  const startTime = Date.now();
  let nodes = 0;
  let limit = maxNodes;
  let canAbort = false;

  function variationBiasForCurrent() {
    if (!variations || variations.size === 0) return 0;
    const entry = variations.get(canonicalPosition(s).key);
    return entry && Number.isFinite(entry.bias) ? entry.bias : 0;
  }

  function blocksOpponent(to, opp) {
    for (const line of MILLS_BY_POINT[to]) {
      let theirs = 0;
      for (const p of line) if (s.board[p] === opp) theirs++;
      if (theirs === 2) return true;
    }
    return false;
  }

  function createsTwoInRow(to, me, from) {
    for (const line of MILLS_BY_POINT[to]) {
      let mine = 0;
      let empty = 0;
      for (const pt of line) {
        if (pt === to) continue;
        if (pt === from) empty++;
        else if (s.board[pt] === me) mine++;
        else if (s.board[pt] === 0) empty++;
      }
      if (mine === 1 && empty === 1) return true;
    }
    return false;
  }

  function orderMoves(moves, ttMove, ply) {
    const k = killers[ply] || [];
    const me = s.turn;
    const opp = other(me);
    const isFlyingNow = s.hand[me] === 0 && s.onBoard[me] === 3;
    for (const m of moves) {
      let score = history[(m.from + 1) * 24 + m.to];
      if (m.remove >= 0) {
        score += 5000;
        let breaksThreat = false;
        for (const line of MILLS_BY_POINT[m.remove]) {
          let oppCount = 0;
          for (const p of line) if (s.board[p] === opp) oppCount++;
          if (oppCount === 2) {
            breaksThreat = true;
            break;
          }
        }
        if (breaksThreat) score += 1500;
        if (JUNCTIONS.includes(m.remove)) score += 600;
      } else if (blocksOpponent(m.to, opp)) {
        score += 2500;
      } else if (isFlyingNow) {
        if (createsTwoInRow(m.to, me, m.from)) score += 1100;
        if (JUNCTIONS.includes(m.to)) score += 400;
      }
      if (sameMove(m, k[0])) score += 900;
      else if (sameMove(m, k[1])) score += 800;
      if (sameMove(m, ttMove)) score += 100000;
      m.order = score;
    }
    moves.sort((a, b) => b.order - a.order);
  }

  function storeTransposition(key, depth, score, flag, bestMove, sym) {
    const existing = table.get(key);
    // Depth-preferred replacement: always overwrite shallower entries even at capacity.
    if (existing) {
      if (depth < existing.depth) return;
    } else if (table.size >= SEARCH.maxTtSize) {
      return;
    }
    const canonMove = bestMove ? mapMove(bestMove, INV_SYMMETRIES[sym]) : null;
    table.set(key, { depth, score, flag, move: canonMove });
  }

  function negamax(depth, alpha, beta, ply) {
    if (repetition) {
      const key = positionKey(s);
      if (path.has(key) || (gameHistory.get(key) || 0) >= 2) {
        nodes++;
        return 0;
      }
      path.add(key);
      try {
        return search(depth, alpha, beta, ply);
      } finally {
        path.delete(key);
      }
    }
    return search(depth, alpha, beta, ply);
  }

  function search(depth, alpha, beta, ply) {
    nodes++;
    if (canAbort && nodes > limit) throw ABORT;
    if (canAbort && (nodes & SEARCH.timeCheckMask) === 0 && Date.now() - startTime > maxMs) throw ABORT;

    if (totalPieces(s, s.turn) < 3) return -WIN + ply;
    if (s.quiet >= RULES.quietPliesForDraw) return 0;

    if (tablebase) {
      const tb = lookupTablebase(tablebase, s);
      if (tb) return tb.score;
    }

    const useExp = experience && experience.size > 0 && (!ultra || evalWeights === EVAL);
    const canon = depth >= 2 || (useExp && depth <= 0) ? canonicalPosition(s) : null;
    if (useExp && canon !== null) {
      const exp = experience.get(canon.key);
      if (exp && exp.depth >= depth && Math.abs(exp.score) < WIN - 100) {
        return exp.score;
      }
    }

    if (depth <= 0) return evaluate(s, evalWeights);

    const startAlpha = alpha;
    let ttMove = null;
    if (canon !== null) {
      const hit = table.get(canon.key);
      if (hit) {
        ttMove = hit.move ? mapMove(hit.move, SYMMETRIES[canon.sym]) : null;
        if (hit.depth >= depth) {
          if (hit.flag === EXACT) return hit.score;
          if (hit.flag === LOWER && hit.score > alpha) alpha = hit.score;
          else if (hit.flag === UPPER && hit.score < beta) beta = hit.score;
          if (alpha >= beta) return hit.score;
        }
      }
    }

    const moves = legalMoves(s);
    if (moves.length === 0) return -WIN + ply;
    orderMoves(moves, ttMove, ply);

    let best = -Infinity;
    let bestMove = null;
    let first = true;
    for (const m of moves) {
      const undo = applyMove(s, m);
      let score;
      if (first) {
        score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      } else {
        score = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (score > alpha && score < beta) score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      }
      undoMove(s, undo);
      first = false;
      if (score > best) {
        best = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (m.remove < 0) {
          history[(m.from + 1) * 24 + m.to] += depth * depth;
          const k = killers[ply] || (killers[ply] = []);
          if (!sameMove(k[0], m)) {
            k[1] = k[0];
            k[0] = m;
          }
        }
        break;
      }
    }

    if (canon !== null && Math.abs(best) < WIN - 100) {
      const flag = best <= startAlpha ? UPPER : best >= beta ? LOWER : EXACT;
      storeTransposition(canon.key, depth, best, flag, bestMove, canon.sym);
    }
    return best;
  }

  const rootKey = canonicalPosition(state).key;
  const rootMoves = legalMoves(s);
  if (rootMoves.length === 0) return null;
  if (rootMoves.length === 1) {
    return { move: rootMoves[0], score: 0, depth: 0, nodes: 0, moveCount: 1, forced: true, candidates: 1, rootKey };
  }
  shuffle(rootMoves, random);

  let best = { move: rootMoves[0], score: 0, depth: 0 };
  let order = rootMoves.slice();

  for (let depth = 1; depth <= maxDepth; depth++) {
    canAbort = depth > minDepth;
    let iterBest = null;
    let iterScore = -Infinity;
    let alpha = -WIN - 1;
    try {
      for (const m of order) {
        const undo = applyMove(s, m);
        const rawScore = -negamax(depth - 1, -WIN - 1, -alpha, 1);
        const bias = Math.abs(rawScore) < WIN - 100 ? variationBiasForCurrent() : 0;
        const score = rawScore + bias;
        undoMove(s, undo);
        if (score > iterScore) {
          iterScore = score;
          iterBest = m;
        }
        if (score > alpha) alpha = score;
      }
    } catch (e) {
      if (e !== ABORT) throw e;
      break;
    }
    best = { move: iterBest, score: iterScore, depth };
    order = [iterBest, ...order.filter((m) => m !== iterBest)];
    if (Math.abs(iterScore) > WIN - 100) break;
    if (depth >= minDepth && nodes >= maxNodes) break;
  }

  let chosen = best.move;
  let candidates = 1;
  if (variety && best.depth >= 2 && Math.abs(best.score) < WIN - 100) {
    s = cloneState(state);
    path.clear();
    canAbort = true;
    limit = Math.max(maxNodes, nodes) + Math.ceil(maxNodes * 0.4) + 300;
    const floor = best.score - margin;
    const pool = [best.move, best.move];
    try {
      for (const m of order) {
        if (m === best.move) continue;
        const undo = applyMove(s, m);
        const bias = variationBiasForCurrent();
        const effFloor = floor - bias;
        const score = -negamax(best.depth - 1, -effFloor, -effFloor + 1, 1) + bias;
        undoMove(s, undo);
        if (score >= floor) {
          pool.push(m);
          candidates++;
        }
      }
    } catch (e) {
      if (e !== ABORT) throw e;
    }
    chosen = pool[Math.floor(random() * pool.length)];
  }

  return {
    move: chosen,
    score: best.score,
    depth: best.depth,
    nodes,
    moveCount: rootMoves.length,
    forced: false,
    candidates,
    rootKey,
  };
}
