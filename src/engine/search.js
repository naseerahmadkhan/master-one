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
  getResult,
} from './rules.js';
import { packHash, computeZobrist, Z_TURN_HI, Z_TURN_LO } from './zobrist.js';
import { TranspositionTable, TT_EXACT, TT_LOWER, TT_UPPER, unpackMove, samePackedMove } from './tt.js';
import { evaluate } from './evaluate.js';
import { bookLookup } from './openingBook.js';
import { MILLS_BY_POINT, JUNCTIONS, other } from './board.js';
import { lookupTablebase } from './tablebase.js';
import { CYBERDEMON, EVAL, SEARCH, RULES, TABLEBASE } from '../config.js';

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
 * Convert an exact tablebase distance-to-mate into a search score.
 * The table does not know about the 50-ply no-capture draw rule, so a result that would take
 * longer than the plies still available is really a draw and is scored 0.
 * @param {number} dtm   Plies to mate from the side to move (+ win, - loss, 0 draw).
 * @param {number} ply   Distance from the search root, so shorter wins score higher.
 * @param {number} quiet Plies played since the last capture or placement.
 */
function tablebaseScore(dtm, ply, quiet) {
  if (dtm === 0 || quiet + Math.abs(dtm) > RULES.quietPliesForDraw) return 0;
  return dtm > 0 ? WIN - ply - dtm : -WIN + ply - dtm;
}

/**
 * Turn the game's repetition counts into packed Zobrist keys, once per search.
 * Only positions already seen twice matter: reaching them again is the third time, i.e. a draw.
 * @param {Map<string|number, number>} gameHistory position key -> times seen
 * @returns {Set<number>}
 */
function repeatedPositionKeys(gameHistory) {
  const keys = new Set();
  for (const [k, count] of gameHistory.entries()) {
    if (count < 2) continue;
    if (typeof k === 'number') {
      keys.add(k);
    } else if (typeof k === 'string' && k.length >= 27) {
      // positionKey() layout: 24 board digits, side to move, white hand, black hand.
      const board = new Array(24);
      for (let i = 0; i < 24; i++) board[i] = k.charCodeAt(i) - 48;
      const turn = k.charCodeAt(24) - 48;
      const hand = [0, k.charCodeAt(25) - 48, k.charCodeAt(26) - 48];
      const [hi, lo] = computeZobrist({ board, turn, hand });
      keys.add(packHash(hi, lo));
    }
  }
  return keys;
}

/**
 * Group root placement moves that lead to symmetric copies of the same position.
 * Only one representative per group is searched; the others are kept so the final choice can
 * still be spread randomly across the symmetric twins.
 * @returns {{ unique: object[], twins: Map<object, object[]> }}
 */
function groupSymmetricRootMoves(s, rootMoves) {
  const groups = new Map();
  const unique = [];
  for (const m of rootMoves) {
    const undo = applyMove(s, m);
    const key = canonicalPosition(s).key;
    undoMove(s, undo);
    const group = groups.get(key);
    if (group) {
      group.push(m);
    } else {
      groups.set(key, [m]);
      unique.push(m);
    }
  }
  const twins = new Map();
  for (const group of groups.values()) twins.set(group[0], group);
  return { unique, twins };
}

/**
 * Pick a move in an exactly solved 3-vs-3 endgame: capture if possible, otherwise the move
 * with the fastest forced win, else a draw, else the longest resistance.
 * Ties are broken randomly so the endgame does not look scripted.
 */
function pickTablebaseMove(s, rootMoves, tablebase, random, rootKey) {
  const captures = rootMoves.filter((m) => m.remove >= 0); // a capture leaves the opponent with 2 stones
  if (captures.length > 0) {
    const pick = captures[Math.floor(random() * captures.length)];
    return { move: pick, score: WIN - 1, depth: 1, nodes: rootMoves.length, moveCount: rootMoves.length, forced: false, candidates: captures.length, rootKey };
  }
  let pool = [];
  let bestScore = -Infinity;
  for (const m of rootMoves) {
    const undo = applyMove(s, m);
    const child = lookupTablebase(tablebase, s);
    undoMove(s, undo);
    // child.dtm is from the opponent's point of view; flip it and add our own ply.
    const childDtm = child ? child.dtm : 0;
    const dtmForUs = childDtm < 0 ? -childDtm + 1 : childDtm > 0 ? -(childDtm + 1) : 0;
    const score = tablebaseScore(dtmForUs, 0, s.quiet);
    if (score > bestScore) {
      bestScore = score;
      pool = [m];
    } else if (score === bestScore) {
      pool.push(m);
    }
  }
  const pick = pool[Math.floor(random() * pool.length)];
  return { move: pick, score: bestScore, depth: 26, nodes: rootMoves.length, moveCount: rootMoves.length, forced: false, candidates: pool.length, rootKey };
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
  const defaultMinDepth = maxNodes <= 100 ? 1 : maxNodes <= 1000 ? 2 : SEARCH.minDepth;
  const minDepth = options.minDepth === undefined ? defaultMinDepth : options.minDepth;
  const maxMs = options.maxMs || SEARCH.maxMs;
  const random = options.random || Math.random;
  const gameHistory = options.history || new Map();
  const experience = options.experience || null;
  const variations = options.variations || null;
  const tablebase = TABLEBASE.enabled ? options.tablebase || null : null;
  const ultra = Boolean(options.ultra);
  const cliffTieBreak = Boolean(options.cliffTieBreak);
  const sharpestBook = Boolean(options.sharpestBook);
  const useNullMove = Boolean(options.useNullMove);
  const evalWeights = options.evalWeights || EVAL;
  const variety = options.variety !== false;
  // Contempt: how many points a DRAW is worth less than an equal position to the engine. A small
  // value (about 0.2 of a piece) makes it decline safe repetitions and keep attacking when it is not
  // worse; 0 means draws are scored as exactly 0 (the old behaviour).
  const contempt = options.contempt || 0;
  // Pressure tie-break temperature: among moves the search rates as equal, prefer the ones that
  // leave the best attacking structure (threats, two-in-a-row, mills). 0 = pick at random.
  const attackBias = options.attackBias || 0;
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
  if (options.ttAging) table.newSearch();
  const path = new Set();
  const killers = [];
  const history = new Array(25 * 24).fill(0);
  const startTime = Date.now();
  let deadline = startTime + maxMs;
  // Extra budget for the equal-move check, as a share of maxNodes and in milliseconds.
  const verifyFactor = options.verifyFactor === undefined ? 0.4 : options.verifyFactor;
  const verifyMs = options.verifyMs || 0;
  let nodes = 0;
  let limit = maxNodes;
  let canAbort = false;

  // Positions already seen twice in the real game count as draws if the search reaches them.
  const historyZKeys = repetition ? repeatedPositionKeys(gameHistory) : new Set();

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
    if (canAbort && (nodes & SEARCH.timeCheckMask) === 0 && Date.now() > deadline) throw ABORT;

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
      const score = -quiesce(-beta, -alpha, ply + 1, qDepth - 1);
      undoMove(s, undo);
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  /** Value of a draw for the side to move at `ply` (the root side is on the move at even plies). */
  function drawScore(ply) {
    if (contempt === 0) return 0;
    return ply & 1 ? contempt : -contempt;
  }

  function negamax(depth, alpha, beta, ply) {
    if (repetition) {
      const zKey = packHash(s.zHi, s.zLo);
      if (path.has(zKey)) {
        nodes++;
        return drawScore(ply);
      }
      if (historyZKeys.size > 0 && historyZKeys.has(zKey)) {
        nodes++;
        return drawScore(ply);
      }
      path.add(zKey);
      try {
        return search(depth, alpha, beta, ply, false);
      } finally {
        path.delete(zKey);
      }
    }
    return search(depth, alpha, beta, ply, false);
  }

  function search(depth, alpha, beta, ply, isNull = false) {
    nodes++;
    if (canAbort && nodes > limit) throw ABORT;
    if (canAbort && (nodes & SEARCH.timeCheckMask) === 0 && Date.now() > deadline) throw ABORT;

    if (totalPieces(s, s.turn) < 3) return -WIN + ply;
    if (s.quiet >= RULES.quietPliesForDraw) return drawScore(ply);

    if (tablebase) {
      const tb = lookupTablebase(tablebase, s);
      if (tb) {
        const exact = tablebaseScore(tb.dtm, ply, s.quiet);
        return exact === 0 ? drawScore(ply) : exact;
      }
    }

    if (depth <= 0) {
      return maxQuiesce > 0 && maxNodes >= 3000
        ? quiesce(alpha, beta, ply, maxQuiesce)
        : evaluate(s, evalWeights);
    }

    // Check cross-game 32-way symmetry experience store only near root/shallow layers
    // where canonical hashing cost is negligible relative to subtree size.
    // Learned scores are only trusted for the normal levels. (The old `evalWeights === EVAL`
    // identity check could never be true inside the worker, where options are structured-cloned.)
    const useExp = experience && experience.size > 0 && !ultra && depth >= 3;
    if (useExp) {
      const exp = experience.get(canonicalPosition(s).key);
      if (exp && exp.depth >= depth && Math.abs(exp.score) < WIN - 100) {
        return exp.score;
      }
    }

    const startAlpha = alpha;
    const zKey = packHash(s.zHi, s.zLo);
    let ttMove = -1;
    const ttIdx = table.probe(zKey);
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

    // Gated Null Move Pruning: only in non-flying sliding midgame where both sides
    // have >4 / >3 stones (avoids Zugzwang blunders and placement tempo distortion).
    if (
      useNullMove
      && !isNull
      && depth >= 3
      && Math.abs(beta) < WIN - 200
      && s.hand[s.turn] === 0
      && s.hand[other(s.turn)] === 0
      && s.onBoard[s.turn] > 4
      && s.onBoard[other(s.turn)] > 3
    ) {
      const prevTurn = s.turn;
      const prevZHi = s.zHi;
      const prevZLo = s.zLo;
      s.turn = other(prevTurn);
      s.zHi = (s.zHi ^ Z_TURN_HI) >>> 0;
      s.zLo = (s.zLo ^ Z_TURN_LO) >>> 0;
      const R = depth >= 6 ? 3 : 2;
      let nullScore;
      try {
        nullScore = -search(depth - 1 - R, -beta, -beta + 1, ply + 1, true);
      } finally {
        s.turn = prevTurn;
        s.zHi = prevZHi;
        s.zLo = prevZLo;
      }
      if (nullScore >= beta) return beta;
    }

    const moves = legalMoves(s);
    if (moves.length === 0) return -WIN + ply;
    orderMoves(moves, ttMove, ply);

    const inSlidingMidgame = s.hand[s.turn] === 0 && s.onBoard[s.turn] > 3;
    let best = -Infinity;
    let bestMove = null;
    let moveIdx = 0;
    for (const m of moves) {
      const undo = applyMove(s, m);
      let score;
      if (moveIdx === 0) {
        score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      } else {
        // Conservative LMR: only reduce late quiet sliding moves in non-flying midgame.
        const useLmr = SEARCH.lateMoveReductions && depth >= 3 && moveIdx >= 4 && inSlidingMidgame && m.remove < 0;
        const scoutDepth = useLmr ? depth - 2 : depth - 1;
        score = -negamax(scoutDepth, -alpha - 1, -alpha, ply + 1);
        if (useLmr && score > alpha) {
          score = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
        }
        if (score > alpha && score < beta) {
          score = -negamax(depth - 1, -beta, -alpha, ply + 1);
        }
      }
      undoMove(s, undo);
      moveIdx++;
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
    table.store(zKey, depth, toTTScore(best, ply), flag, bestMove);
    return best;
  }

  const rootKey = canonicalPosition(state).key;
  let rootMoves = legalMoves(s);
  if (rootMoves.length === 0) return null;
  if (rootMoves.length === 1) {
    return { move: rootMoves[0], score: 0, depth: 0, nodes: 0, moveCount: 1, forced: true, candidates: 1, rootKey };
  }

  // Opening book: while stones are still being placed, a known position is answered instantly.
  if (options.book && s.hand[s.turn] > 0) {
    const hit = bookLookup(options.book, s, rootMoves, rootKey, { stats: options.bookStats, variations, random, sharpest: sharpestBook });
    if (hit) return hit;
  }

  shuffle(rootMoves, random);

  // Placement moves that only differ by a board symmetry are searched once; the twins are kept
  // so the final pick can still land on any of them.
  let symTwins = new Map();
  if (s.hand[s.turn] > 0) {
    const grouped = groupSymmetricRootMoves(s, rootMoves);
    rootMoves = grouped.unique;
    symTwins = grouped.twins;
  }

  // In a solved 3-vs-3 endgame the tablebase is exact, so no search is needed.
  if (tablebase && tablebase.count > 0 && lookupTablebase(tablebase, s) !== null) {
    return pickTablebaseMove(s, rootMoves, tablebase, random, rootKey);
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
          const rawScore = -negamax(depth - 1, -aspBeta, -alpha, 1);
          const bias = Math.abs(rawScore) < WIN - 100 ? variationBiasForCurrent() : 0;
          const score = rawScore + bias;
          undoMove(s, undo);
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

  // Pressure of a move = how threatening the position it leaves is, measured with the evaluation's
  // attacking terms only (material is zeroed: the search already judged the candidates equal).
  const pressureWeights = { ...evalWeights, material: 0 };
  function pickByPressure(pool, order, bestMove) {
    const unique = [...new Set(pool)];
    if (unique.length === 1) return unique[0];
    const scored = unique.map((m) => {
      const undo = applyMove(s, m);
      const pressure = -evaluate(s, pressureWeights); // opponent is to move after m, so negate
      undoMove(s, undo);
      return { m, pressure };
    });
    const top = Math.max(...scored.map((x) => x.pressure));
    // softmax over pressure; the search's own best move keeps a small extra weight
    const weights = scored.map((x) => Math.exp((x.pressure - top) / attackBias) * (x.m === bestMove ? 1.5 : 1));
    let roll = random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < scored.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return scored[i].m;
    }
    return scored[scored.length - 1].m;
  }

// Practical difficulty tie-break (Cyberdemon): among equally strong moves, pick the one
  // where the largest share of legal human replies drop by >= cliffDropThreshold points.
  function pickByCliff(pool, bestMove) {
    const unique = [...new Set(pool)];
    if (unique.length === 1) return unique[0];

    // Cliff analysis is secondary move selection, never an unbounded second search.
    // Allow the normal abort checks to run and grant it only a small, explicit node
    // allowance beyond the main search / equal-move verification.
    const prevCanAbort = canAbort;
    const prevLimit = limit;
    const cliffExtraNodes = Math.min(20000, Math.max(1000, Math.floor(maxNodes * 0.005)));
    canAbort = true;
    limit = Math.max(limit, nodes) + cliffExtraNodes;

    const rootSide = s.turn;
    const opponentSide = other(rootSide);

    let bestPick = bestMove;
    let bestTerminalRank = -Infinity;
    let bestBlunderRate = -Infinity;
    let bestPressure = -Infinity;

    try {
      for (const move of unique) {
        const undo = applyMove(s, move);

        let terminalRank = 1;
        let blunderRate = 0;
        let pressure = 0;

        try {
          const candidateResult = getResult(s);

          // Rank terminal positions using the actual game rules.
          if (candidateResult.over) {
            if (candidateResult.winner === rootSide) {
              terminalRank = 2; // Immediate win
              pressure = WIN;
            } else if (candidateResult.winner === 0) {
              terminalRank = 0; // Draw
              pressure = 0;
            } else {
              terminalRank = -1; // Immediate loss
              pressure = -WIN;
            }
          } else {
            // Evaluate pressure from Cyberdemon's perspective.
            pressure = -evaluate(s, pressureWeights);

            const replies = legalMoves(s);
            const minimumReplies = Math.max(
              1,
              CYBERDEMON.cliffMinBestReplies || 1
            );

            if (replies.length >= minimumReplies) {
              const replyScores = [];

              for (const reply of replies) {
                const replyUndo = applyMove(s, reply);

                try {
                  const replyResult = getResult(s);
                  let opponentScore;

                  if (replyResult.over) {
                    if (replyResult.winner === opponentSide) {
                      opponentScore = WIN - 1;
                    } else if (replyResult.winner === rootSide) {
                      opponentScore = -WIN + 1;
                    } else {
                      opponentScore = 0;
                    }
                  } else {
                    // After the opponent's move, evaluate from the opponent's perspective.
                    opponentScore = maxQuiesce > 0
                      ? -quiesce(-WIN, WIN, 1, 1)
                      : -evaluate(s, evalWeights);
                  }

                  replyScores.push(opponentScore);
                } finally {
                  undoMove(s, replyUndo);
                }
              }

              if (replyScores.length > 0) {
                const bestReply = Math.max(...replyScores);
                let blunders = 0;
                for (const score of replyScores) {
                  if (bestReply - score >= CYBERDEMON.cliffDropThreshold) {
                    blunders++;
                  }
                }
                blunderRate = blunders / replyScores.length;
              }
            }
          }
        } finally {
          // Always restore the original position.
          undoMove(s, undo);
        }

        const isBetter =
          terminalRank > bestTerminalRank ||
          (
            terminalRank === bestTerminalRank &&
            blunderRate > bestBlunderRate + 1e-6
          ) ||
          (
            terminalRank === bestTerminalRank &&
            Math.abs(blunderRate - bestBlunderRate) <= 1e-6 &&
            pressure > bestPressure + 1e-6
          ) ||
          (
            terminalRank === bestTerminalRank &&
            Math.abs(blunderRate - bestBlunderRate) <= 1e-6 &&
            Math.abs(pressure - bestPressure) <= 1e-6 &&
            move === bestMove
          );

        if (isBetter) {
          bestPick = move;
          bestTerminalRank = terminalRank;
          bestBlunderRate = blunderRate;
          bestPressure = pressure;
        }
      }

      return bestPick;
    } catch (error) {
      // A budget/time abort during the optional tie-break must never discard the
      // fully searched principal move.
      if (error !== ABORT) throw error;
      return bestPick;
    } finally {
      canAbort = prevCanAbort;
      limit = prevLimit;
    }
  }

  let chosen = best.move;
  let candidates = 1;
  let alternatives = [best.move]; // moves the search verified as equal to the best (within `margin`)
  if (variety && margin > 0 && best.depth >= 2 && Math.abs(best.score) < WIN - 100) {
    s = cloneState(state);
    path.clear();
    canAbort = true;
    limit = Math.max(maxNodes, nodes) + Math.ceil(maxNodes * verifyFactor) + 300;
    if (verifyMs) deadline = Math.max(deadline, Date.now() + verifyMs);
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
    alternatives = [...new Set(pool)];
    chosen = cliffTieBreak ? pickByCliff(pool, best.move) : (attackBias > 0 ? pickByPressure(pool, order, best.move) : pool[Math.floor(random() * pool.length)]);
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
    alternatives,
    rootKey,
  };
}
