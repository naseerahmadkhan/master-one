/**
 * Negamax alpha-beta search (principal variation search) with iterative deepening,
 * O(1) incremental dual-32-bit Zobrist transposition table (persistent across turns
 * with depth-preferred replacement), capped capture-only quiescence search,
 * 32-way canonical symmetry cross-game experience/variation learning,
 * killer/history & flying move ordering, and unconditional repetition detection.
 */
import {
  legalMoves,
  captureMoves,
  applyMove,
  undoMove,
  cloneState,
  totalPieces,
  canonicalPosition,
  sameMove,
  syncMasks,
} from './rules.js';
import { packHash, computeZobrist } from './zobrist.js';
import { TranspositionTable, TT_EXACT, TT_LOWER, TT_UPPER, unpackMove, samePackedMove } from './tt.js';
import { evaluate } from './evaluate.js';
import { MILLS_BY_POINT, JUNCTIONS, other } from './board.js';
import { lookupTablebase } from './tablebase.js';
import { EVAL, SEARCH, RULES, TABLEBASE } from '../config.js';

const WIN = 30000;
const ABORT = { abort: true };
const JUNCTION_MASK = JUNCTIONS.reduce((acc, p) => acc | (1 << p), 0);

// Normalize mate scores to distance-from-node so cached forced wins/losses stay exact at any ply.
function toTTScore(score, ply) {
  if (score > WIN - 200) return score + ply;
  if (score < -WIN + 200) return score - ply;
  return score;
}
function fromTTScore(score, ply) {
  if (score > WIN - 200) return score - ply;
  if (score < -WIN + 200) return score + ply;
  return score;
}

function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}

/**
 * Find the best move for `state.turn` using iterative-deepening PVS alpha-beta.
 * @param {object} state - Current game state (not mutated).
 * @param {object} [options={}] - Search budget, persistent TT, learning maps, and eval profile options.
 * @returns {object|null} Best move metadata, or null if no legal moves exist.
 */
export function findBestMove(state, options = {}) {
  const maxNodes = options.maxNodes || 100;
  const maxDepth = options.maxDepth || SEARCH.maxDepth;
  const defaultMinDepth = maxNodes <= 100 ? 1 : maxNodes <= 4000 ? 2 : SEARCH.minDepth;
  const minDepth = options.minDepth === undefined ? defaultMinDepth : options.minDepth;
  const maxMs = options.maxMs || SEARCH.maxMs;
  const random = options.random || Math.random;
  const gameHistory = options.history || new Map();
  const experience = options.experience || null;
  const variations = options.variations || null;
  const tablebase = TABLEBASE.enabled ? options.tablebase || null : null;
  const ultra = Boolean(options.ultra);
  const evalWeights = options.evalWeights || EVAL;
  const isDefaultWeights = Object.keys(EVAL).every((k) => evalWeights[k] === EVAL[k]);
  const variety = options.variety !== false;
  const repetition = options.repetition !== false;
  const margin = options.varietyMargin === undefined ? SEARCH.varietyMargin : options.varietyMargin;
  const maxQuiesce = options.maxQuiescePlies === undefined ? SEARCH.maxQuiescePlies : options.maxQuiescePlies;

  let s = cloneState(state);
  syncMasks(s);
  [s.zHi, s.zLo] = computeZobrist(s);
  // Reuse caller-supplied flat typed-array TT across turns; otherwise allocate a local TT.
  const table = options.tt instanceof TranspositionTable
    ? options.tt
    : new TranspositionTable(maxNodes >= 200000 ? 19 : 17);
  const path = new Set();
  const killers = [];
  const history = new Array(25 * 24).fill(0);
  const startTime = Date.now();
  let nodes = 0;
  let limit = maxNodes;
  let canAbort = false;

  // Pre-convert incoming game history string keys to O(1) packed Zobrist integer keys ONCE.
  const historyZKeys = new Set();
  if (repetition && gameHistory.size > 0) {
    for (const [k, count] of gameHistory.entries()) {
      if (count >= 2 && typeof k === 'string' && k.length >= 27) {
        const b = new Array(24);
        for (let i = 0; i < 24; i++) b[i] = k.charCodeAt(i) - 48;
        const turn = k.charCodeAt(24) - 48;
        const h1 = k.charCodeAt(25) - 48;
        const h2 = k.charCodeAt(26) - 48;
        const [hi, lo] = computeZobrist({ board: b, turn, hand: [0, h1, h2] });
        historyZKeys.add(packHash(hi, lo));
      } else if (count >= 2 && typeof k === 'number') {
        historyZKeys.add(k);
      }
    }
  }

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
        if ((JUNCTION_MASK & (1 << m.remove)) !== 0) score += 600;
      } else if (blocksOpponent(m.to, opp)) {
        score += 2500;
      } else if (isFlyingNow) {
        if (createsTwoInRow(m.to, me, m.from)) score += 1100;
        if ((JUNCTION_MASK & (1 << m.to)) !== 0) score += 400;
      }
      if (sameMove(m, k[0])) score += 900;
      else if (sameMove(m, k[1])) score += 800;
      if (samePackedMove(m, ttMove)) score += 100000;
      m.order = score;
    }
    moves.sort((a, b) => b.order - a.order);
  }

  function scoreCaptures(caps) {
    const opp = other(s.turn);
    for (const m of caps) {
      let sc = 0;
      for (const line of MILLS_BY_POINT[m.remove]) {
        let oppCount = 0;
        for (const p of line) if (s.board[p] === opp) oppCount++;
        if (oppCount === 2) {
          sc += 1500;
          break;
        }
      }
      if ((JUNCTION_MASK & (1 << m.remove)) !== 0) sc += 600;
      m.order = sc;
    }
    caps.sort((a, b) => b.order - a.order);
  }

  // Strictly capped capture-only quiescence search to prevent 1-2 ply horizon blunders.
  function quiesce(alpha, beta, ply, qDepth) {
    nodes++;
    if (canAbort && nodes > limit) throw ABORT;
    if (canAbort && (nodes & SEARCH.timeCheckMask) === 0 && Date.now() - startTime > maxMs) throw ABORT;

    if (totalPieces(s, s.turn) < 3) return -WIN + ply;
    const standPat = evaluate(s, evalWeights);
    if (qDepth <= 0) return standPat;
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;

    const caps = captureMoves(s);
    if (caps.length === 0) return standPat;
    if (caps.length > 1) scoreCaptures(caps);

    for (const m of caps) {
      const undo = applyMove(s, m);
      let score;
      try {
        score = -quiesce(-beta, -alpha, ply + 1, qDepth - 1);
      } finally {
        undoMove(s, undo);
      }
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(depth, alpha, beta, ply) {
    if (repetition) {
      const zKey = packHash(s.zHi, s.zLo);
      if (path.has(zKey)) {
        nodes++;
        return 0;
      }
      if (historyZKeys.size > 0 && historyZKeys.has(zKey)) {
        nodes++;
        return 0;
      }
      path.add(zKey);
      try {
        return search(depth, alpha, beta, ply);
      } finally {
        path.delete(zKey);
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
      if (tb) {
        if (tb.dtm === 0 || s.quiet + Math.abs(tb.dtm) > RULES.quietPliesForDraw) return 0;
        return tb.dtm > 0 ? WIN - ply - tb.dtm : -WIN + ply - tb.dtm;
      }
    }

    if (depth <= 0) {
      return maxQuiesce > 0 && maxNodes >= 3000
        ? quiesce(alpha, beta, ply, maxQuiesce)
        : evaluate(s, evalWeights);
    }

    // Check cross-game 32-way symmetry experience store only near root/shallow layers
    // where canonical hashing cost is negligible relative to subtree size.
    const useExp = experience && experience.size > 0 && (!ultra || isDefaultWeights) && depth >= 3;
    if (useExp) {
      const exp = experience.get(canonicalPosition(s).key);
      if (exp && exp.depth >= depth && Math.abs(exp.score) < WIN - 100) {
        return exp.score;
      }
    }

    const startAlpha = alpha;
    const zKey = packHash(s.zHi, s.zLo);
    let ttMove = -1;
    // Same board can have a different value near the quiet-ply draw limit.
    const ttIdx = table.probe(zKey, s.quiet);
    if (ttIdx >= 0) {
      ttMove = table.moves[ttIdx];
      if (table.depths[ttIdx] >= depth) {
        const ttScore = fromTTScore(table.scores[ttIdx], ply);
        const ttFlag = table.flags[ttIdx];
        if (ttFlag === TT_EXACT) return ttScore;
        if (ttFlag === TT_LOWER && ttScore > alpha) alpha = ttScore;
        else if (ttFlag === TT_UPPER && ttScore < beta) beta = ttScore;
        if (alpha >= beta) return ttScore;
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
      try {
        if (first) {
          score = -negamax(depth - 1, -beta, -alpha, ply + 1);
        } else {
          score = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
          if (score > alpha && score < beta) {
            score = -negamax(depth - 1, -beta, -alpha, ply + 1);
          }
        }
      } finally {
        undoMove(s, undo);
      }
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

    const flag = best <= startAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
    table.store(zKey, depth, toTTScore(best, ply), flag, bestMove, s.quiet);
    return best;
  }

  const rootKey = canonicalPosition(state).key;
  let rootMoves = legalMoves(s);
  if (rootMoves.length === 0) return null;
  if (rootMoves.length === 1) {
    return { move: rootMoves[0], score: 0, depth: 0, nodes: 0, moveCount: 1, forced: true, candidates: 1, rootKey };
  }

  shuffle(rootMoves, random);

  // Deduplicate symmetrically identical placement moves at the root so Ultra never
  // wastes search budget re-evaluating rotated/flipped copies, while keeping every
  // symmetric twin so the chosen move can still be picked randomly at the end.
  const symTwins = new Map();
  if (s.hand[s.turn] > 0 && rootMoves.length > 1) {
    const groups = new Map();
    const uniqueMoves = [];
    for (const m of rootMoves) {
      const undo = applyMove(s, m);
      const ck = canonicalPosition(s).key;
      undoMove(s, undo);
      const g = groups.get(ck);
      if (!g) {
        groups.set(ck, [m]);
        uniqueMoves.push(m);
      } else {
        g.push(m);
      }
    }
    for (const g of groups.values()) symTwins.set(g[0], g);
    rootMoves = uniqueMoves;
  }

  // If already in a 3v3 flying endgame and the verified retrograde TB is loaded,
  // pick the mathematically exact fastest win / draw / longest resistance immediately.
  if (tablebase && tablebase.count > 0 && lookupTablebase(tablebase, s) !== null) {
    const winCaps = rootMoves.filter((m) => m.remove >= 0);
    if (winCaps.length > 0) {
      const pick = winCaps[Math.floor(random() * winCaps.length)];
      return { move: pick, score: WIN - 1, depth: 1, nodes: rootMoves.length, moveCount: rootMoves.length, forced: false, candidates: winCaps.length, rootKey };
    }
    let exactBestPool = [];
    let exactScore = -Infinity;
    for (const m of rootMoves) {
      const undo = applyMove(s, m);
      const child = lookupTablebase(tablebase, s);
      undoMove(s, undo);
      const dtm = child ? child.dtm : 0;
      // Guard against the 50-ply quiet draw rule (1 quiet ply just played + |dtm| remaining).
      const quietDraw = dtm !== 0 && s.quiet + Math.abs(dtm) > RULES.quietPliesForDraw;
      // Score from our perspective (child.dtm is from opponent's perspective).
      const sc = quietDraw || dtm === 0 ? 0 : dtm < 0 ? WIN - 1 + dtm : -WIN + 1 + dtm;
      if (sc > exactScore) {
        exactScore = sc;
        exactBestPool = [m];
      } else if (sc === exactScore) {
        exactBestPool.push(m);
      }
    }
    const pick = exactBestPool[Math.floor(random() * exactBestPool.length)];
    return { move: pick, score: exactScore, depth: 26, nodes: rootMoves.length, moveCount: rootMoves.length, forced: false, candidates: exactBestPool.length, rootKey };
  }

  let best = { move: rootMoves[0], score: 0, depth: 0 };
  let order = rootMoves.slice();

  for (let depth = 1; depth <= maxDepth; depth++) {
    canAbort = depth > minDepth;
    let aspDelta = depth >= 4 && Math.abs(best.score) < WIN - 200 ? 40 : WIN + 2;
    let aspAlpha = aspDelta > WIN ? -WIN - 1 : Math.max(-WIN - 1, best.score - aspDelta);
    let aspBeta = aspDelta > WIN ? WIN + 1 : Math.min(WIN + 1, best.score + aspDelta);
    let iterBest = null;
    let iterScore = -Infinity;

    try {
      while (true) {
        iterBest = null;
        iterScore = -Infinity;
        let alpha = aspAlpha;
        for (const m of order) {
          const undo = applyMove(s, m);
          let score;
          try {
            const rawScore = -negamax(depth - 1, -aspBeta, -alpha, 1);
            const bias = Math.abs(rawScore) < WIN - 100 ? variationBiasForCurrent() : 0;
            score = rawScore + bias;
          } finally {
            undoMove(s, undo);
          }
          if (score > iterScore) {
            iterScore = score;
            iterBest = m;
          }
          if (score > alpha) alpha = score;
          if (alpha >= aspBeta) break;
        }
        // Re-search with widened window; on a sharp swing beyond ±160 jump straight to full bound.
        if (aspDelta <= WIN && iterScore <= aspAlpha) {
          aspDelta = aspDelta < 160 ? 160 : WIN + 2;
          aspAlpha = aspDelta > WIN ? -WIN - 1 : Math.max(-WIN - 1, best.score - aspDelta);
        } else if (aspDelta <= WIN && iterScore >= aspBeta) {
          aspDelta = aspDelta < 160 ? 160 : WIN + 2;
          aspBeta = aspDelta > WIN ? WIN + 1 : Math.min(WIN + 1, best.score + aspDelta);
        } else {
          break;
        }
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
  if (variety && margin > 0 && best.depth >= 2 && Math.abs(best.score) < WIN - 100) {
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
        let score;
        try {
          const bias = variationBiasForCurrent();
          const effFloor = floor - bias;
          score = -negamax(best.depth - 1, -effFloor, -effFloor + 1, 1) + bias;
        } finally {
          undoMove(s, undo);
        }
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
  const twins = symTwins.get(chosen);
  if (twins && twins.length > 1) {
    chosen = twins[Math.floor(random() * twins.length)];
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
