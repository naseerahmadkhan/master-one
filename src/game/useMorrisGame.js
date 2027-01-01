/**
 * Game controller hook. It owns the game state and wires everything together:
 *   - player taps  -> pressPoint()
 *   - engine moves -> engineClient (worker with guaranteed fallbacks, see engineClient.js)
 *   - adaptive strength -> rating.js (Ultra never changes the saved adaptive rating)
 *   - learning -> per-game bias/experience, plus post-game mistake analysis in a second worker
 *   - Ultra personalities -> rotated every game
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createState, cloneState, legalMoves, applyMove, getResult, positionKey, canonicalPositionKey, totalPieces } from '../engine/rules.js';
import { findBestMove } from '../engine/search.js';
import { loadTablebase } from '../engine/tablebase.js';
import { createEngineClient } from './engineClient.js';
import { WHITE, BLACK, EMPTY, other } from '../engine/board.js';
import { initialNodes, nearestLevelIndex, nextStreak, nodesAfterGame, nodesForLevel, ratingFromNodes } from '../engine/rating.js';
import { loadNodes, saveNodes } from '../storage/storage.js';
import {
  loadExperience,
  saveExperience,
  recordExperience,
  loadVariations,
  saveVariations,
  applyVariationLearning,
  applyCorrections,
  loadBookStats,
  saveBookStats,
  recordBookResult,
} from '../storage/learning.js';
import { BOOK, CYBERDEMON, CYBERDEMON_THINK, CYBERDEMON_WEIGHTS, EVAL, LEARNING, RULES, SEARCH, TABLEBASE, ULTRA, ULTRA_PROFILES } from '../config.js';
import { thinkTime, slideTime } from './humanize.js';

const newGameId = () => String(Date.now()) + Math.random();

function pickNextProfileIndex(lastIndex) {
  if (ULTRA_PROFILES.length <= 1) return 0;
  let next = Math.floor(Math.random() * ULTRA_PROFILES.length);
  if (next === lastIndex) {
    next = (next + 1 + Math.floor(Math.random() * (ULTRA_PROFILES.length - 1))) % ULTRA_PROFILES.length;
  }
  return next;
}

function freshGame() {
  return {
    gameId: newGameId(),
    state: createState(),
    human: Math.random() < 0.5 ? WHITE : BLACK, // white always moves first
    selected: null,
    pending: null, // { from, to, options } while the player must pick a piece to remove
    lastMove: null,
    moveId: 0,
    moveCount: 0,
    thinking: false,
    result: null,
    humanCaptures: 0,
  };
}

/**
 * React hook returning { game, actions }: board state, thinking flag, rating and the
 * handlers for taps, New Game and level changes.
 */
export default function useMorrisGame() {
  const [game, setGame] = useState(() => ({
    ...freshGame(),
    nodes: initialNodes(null),
    levelIndex: 1,
    ultraEscalated: false,
    notice: null,
  }));
  const ref = useRef(game);
  const repetitions = useRef(new Map());
  const experienceRef = useRef(new Map());
  const variationsRef = useRef(new Map());
  const tablebaseRef = useRef(null); // lazy fallback only if TABLEBASE.enabled and Worker fails
  const enginePositionsRef = useRef([]);
  const ultraProfileIdxRef = useRef(pickNextProfileIndex(-1));
  const prevEngineScoreRef = useRef(null);
  const timers = useRef([]);
  const streakRef = useRef(0); // consecutive player wins (+) or engine wins (-) for adaptive play
  const bookStatsRef = useRef(new Map()); // how Ultra's own opening lines have fared (localStorage)
  const clientRef = useRef(null); // engine client (worker + fallbacks), created on first use
  const enginePliesRef = useRef([]); // { state (before the move), move } for each engine move this game
  const analysisWorkerRef = useRef(null); // background mistake analysis of a lost game
  const analysisJobRef = useRef(0);

  const commit = useCallback((patch) => {
    ref.current = { ...ref.current, ...patch };
    setGame(ref.current);
  }, []);

  const notify = useCallback((text) => commit({ notice: { text, id: Date.now() + Math.random() } }), [commit]);

  const later = (fn, ms) => {
    timers.current.push(setTimeout(fn, ms));
  };

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  /** Main-thread search used only when the worker fails (smaller budget so the UI stays usable). */
  const runInlineSearch = async (request) => {
    if (TABLEBASE.enabled && !tablebaseRef.current) {
      tablebaseRef.current = await loadTablebase(TABLEBASE.url);
    }
    return findBestMove(request.state, {
      maxNodes: Math.min(request.maxNodes, 200000),
      maxMs: Math.min(request.maxMs, 3000),
      ultra: request.ultra,
      cliffTieBreak: Boolean(request.cliffTieBreak),
      sharpestBook: Boolean(request.sharpestBook),
      useNullMove: Boolean(request.useNullMove),
      evalWeights: request.evalWeights,
      variety: request.variety,
      varietyMargin: request.varietyMargin,
      attackBias: request.attackBias,
      contempt: request.contempt,
      history: new Map(request.historyEntries),
      experience: new Map(request.expEntries),
      variations: new Map(request.varEntries),
      tablebase: TABLEBASE.enabled ? tablebaseRef.current : null,
    });
  };

  /** Absolute last resort: any legal move, so the game can never stay stuck on "thinking". */
  const pickAnyLegalMove = (request) => {
    const moves = legalMoves(request.state);
    const move = moves[Math.floor(Math.random() * moves.length)];
    return { move, score: 0, depth: 0, nodes: 0, moveCount: moves.length, forced: true, candidates: 1, rootKey: null };
  };

  const getClient = () => {
    if (!clientRef.current) {
      clientRef.current = createEngineClient({
        createWorker: () => new Worker(new URL('../engine/engine.worker.js', import.meta.url), { type: 'module' }),
        runInline: runInlineSearch,
        lastResort: pickAnyLegalMove,
      });
    }
    return clientRef.current;
  };

  const stopAnalysis = () => {
    if (analysisWorkerRef.current) {
      analysisWorkerRef.current.terminate();
      analysisWorkerRef.current = null;
    }
  };

  /**
   * Study the engine's moves from a game it lost and remember the real mistakes.
   * Runs in its own worker, so the next game's engine moves are never delayed by it.
   */
  const startAnalysis = (plies) => {
    if (!LEARNING.analysisEnabled || plies.length === 0) return;
    stopAnalysis(); // one analysis at a time; the newest game wins
    let worker;
    try {
      worker = new Worker(new URL('../engine/analysis.worker.js', import.meta.url), { type: 'module' });
    } catch {
      return; // learning is a bonus; the game works without it
    }
    const jobId = ++analysisJobRef.current;
    analysisWorkerRef.current = worker;
    const finish = () => {
      worker.terminate();
      if (analysisWorkerRef.current === worker) analysisWorkerRef.current = null;
    };
    worker.onmessage = (e) => {
      const { id, result, error } = e.data || {};
      if (id !== jobId || (!result && !error)) return;
      finish();
      if (result && applyCorrections(variationsRef.current, result.corrections)) {
        saveVariations(variationsRef.current);
        const n = result.mistakes.length;
        if (n > 0) notify('LEARNED FROM ' + n + (n === 1 ? ' MISTAKE' : ' MISTAKES'));
      }
    };
    worker.onerror = finish;
    worker.postMessage({ id: jobId, plies, options: {} });
  };

  // Post-game corrections are judged by a much smaller search with basic weights, so Cyberdemon does not
  // obey them. It still uses the ordinary win/loss nudges, which stop it repeating a losing line.
  const variationEntries = (levelIndex) => {
    const all = Array.from(variationsRef.current.entries());
    return levelIndex === CYBERDEMON.levelIndex ? all.filter(([, v]) => !v.correction) : all;
  };

  const buildSearchOptions = (cur) => {
    const isCyberdemon = cur.levelIndex === CYBERDEMON.levelIndex;
    const isUltra = cur.levelIndex === ULTRA.levelIndex;
    if (!isUltra && !isCyberdemon) {
      return {
        maxNodes: cur.nodes,
        maxMs: SEARCH.maxMs,
        ultra: false,
        cyberdemon: false,
        cliffTieBreak: false,
        sharpestBook: false,
        evalWeights: EVAL,
        variety: true,
        varietyMargin: SEARCH.varietyMargin,
        attackBias: 0,
        contempt: 0,
        useBook: false,
        escalated: false,
      };
    }

    const engineColor = other(cur.human);
    const humanTotal = totalPieces(cur.state, cur.human);
    const engineTotal = totalPieces(cur.state, engineColor);
    const totalPiecesOnBoard = humanTotal + engineTotal;
    const escalated = humanTotal > engineTotal || totalPiecesOnBoard <= 6 || cur.ultraEscalated;

    if (isCyberdemon) {
      return {
        maxNodes: escalated ? CYBERDEMON.escalatedNodes : CYBERDEMON.baseNodes,
        maxMs: escalated ? CYBERDEMON.escalatedMs : CYBERDEMON.baseMs,
        ultra: true,
        cyberdemon: true,
        cliffTieBreak: true,
        sharpestBook: true,
        useNullMove: CYBERDEMON.useNullMove,
        ttBits: CYBERDEMON.ttBits,
        verifyFactor: CYBERDEMON.verifyFactor,
        verifyMs: CYBERDEMON.verifyMs,
        ttAging: CYBERDEMON.ttAging,
        // Escalation increases calculation only. Keep Cyberdemon's specialist
        // evaluation profile at every budget so a harder position never weakens it.
        evalWeights: CYBERDEMON_WEIGHTS,
        // The small candidate pool is used by the deterministic cliff tie-break,
        // not to randomly weaken the engine.
        variety: true,
        varietyMargin: CYBERDEMON.baseVarietyMargin,
        attackBias: 0,
        contempt: 0,
        useBook: !escalated && BOOK.enabled,
        escalated,
      };
    }

    const profile = ULTRA_PROFILES[ultraProfileIdxRef.current] || ULTRA_PROFILES[0];
    return {
      maxNodes: escalated ? ULTRA.escalatedNodes : ULTRA.baseNodes,
      maxMs: escalated ? ULTRA.escalatedMs : ULTRA.baseMs,
      ultra: true,
      cyberdemon: false,
      cliffTieBreak: false,
      sharpestBook: false,
      evalWeights: escalated ? EVAL : profile.weights,
      variety: !escalated,
      varietyMargin: escalated ? 0 : ULTRA.baseVarietyMargin,
      // Attacking tie-break and draw contempt only while the engine is not behind.
      attackBias: escalated ? 0 : ULTRA.attackBias,
      contempt: escalated ? 0 : ULTRA.contempt,
      // The opening book is for an even game; once Ultra is behind it searches instead.
      useBook: !escalated && BOOK.enabled,
      escalated,
    };
  };

  const startEngine = useCallback(() => {
    const cur = ref.current;
    const gameId = cur.gameId;
    const opts = buildSearchOptions(cur);
    commit({ thinking: true, ultraEscalated: opts.escalated });
    const startedAt = Date.now();

    const finishWith = (found) => {
      if (ref.current.gameId !== gameId) return;
      // Only the normal levels feed the shared experience table. Ultra scores come from other
      // evaluation weights and would make the lower levels play above their budget.
      if (!opts.ultra && found && found.rootKey && !found.forced) {
        if (recordExperience(experienceRef.current, found.rootKey, found.score, found.depth)) {
          saveExperience(experienceRef.current);
        }
      }
      const prevScore = prevEngineScoreRef.current;
      // A forced move is not searched (its score is a placeholder 0), so it must not reset the comparison.
      if (found && !found.forced && typeof found.score === 'number') prevEngineScoreRef.current = found.score;
      const pace = thinkTime(found, Math.random, { cyberdemon: opts.cyberdemon, prevScore });
      // Cyberdemon's long pause when it is winning is meant to be seen, so it follows the search.
      const dread = opts.cyberdemon && found && found.score > CYBERDEMON_THINK.coldThreshold && pace >= CYBERDEMON_THINK.dreadMin;
      const wait = dread ? pace : Math.max(0, pace - (Date.now() - startedAt));
      later(() => {
        if (ref.current.gameId !== gameId || !found) return;
        if (opts.cyberdemon) {
          if (typeof found.score === 'number' && found.score > 29000) {
            const plies = Math.max(1, 30000 - found.score); // both players' moves
            notify('FORCED WIN IN ' + Math.ceil(plies / 2));
          } else if (!found.forced && typeof prevScore === 'number' && typeof found.score === 'number' && (found.score - prevScore) >= 90) {
            notify('BLUNDER DETECTED');
          } else if (typeof found.score === 'number' && found.score > 150 && (typeof prevScore !== 'number' || prevScore <= 150)) {
            notify('COLD LOCK');
          }
        }
        playMove(found.move, true);
      }, wait);
    };

    getClient().request(
      {
        id: gameId,
        state: cur.state,
        maxNodes: opts.maxNodes,
        maxMs: opts.maxMs,
        ultra: opts.ultra,
        cliffTieBreak: opts.cliffTieBreak,
        sharpestBook: opts.sharpestBook,
        useNullMove: Boolean(opts.useNullMove),
        ttBits: opts.ttBits || 20,
        verifyFactor: opts.verifyFactor,
        verifyMs: opts.verifyMs,
        ttAging: opts.ttAging,
        evalWeights: opts.evalWeights,
        variety: opts.variety,
        varietyMargin: opts.varietyMargin,
        attackBias: opts.attackBias,
        contempt: opts.contempt,
        useBook: opts.useBook,
        bookEntries: opts.useBook ? Array.from(bookStatsRef.current.entries()) : [],
        historyEntries: Array.from(repetitions.current.entries()),
        expEntries: Array.from(experienceRef.current.entries()),
        varEntries: variationEntries(cur.levelIndex),
      },
      finishWith,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  const endGame = (result) => {
    const cur = ref.current;
    const outcome = result.winner === 0 ? 'draw' : result.winner === cur.human ? 'userWin' : 'engineWin';
    const isCyberdemon = cur.levelIndex === CYBERDEMON.levelIndex;
    const isSpecial = cur.levelIndex === ULTRA.levelIndex || isCyberdemon;

    // Adaptive play only moves the budget of the normal levels. Ultra/Cyberdemon games neither change it nor
    // count toward the win/loss streak, and the saved adaptive rating is left alone.
    let nodes = cur.nodes;
    if (!isSpecial) {
      streakRef.current = nextStreak(streakRef.current, outcome);
      nodes = nodesAfterGame(cur.nodes, outcome, streakRef.current);
      saveNodes(nodes);
    }
    commit({ nodes, levelIndex: isSpecial ? cur.levelIndex : nearestLevelIndex(nodes) });

    if (applyVariationLearning(variationsRef.current, enginePositionsRef.current, outcome)) {
      saveVariations(variationsRef.current);
    }
    saveExperience(experienceRef.current);

    // Ultra's opening lines: remember how this game went for the first stones it placed, so lines
    // that lost become rarer and lines that won become more common.
    if (isSpecial && recordBookResult(bookStatsRef.current, enginePositionsRef.current.slice(0, BOOK.recordPlies), outcome)) {
      saveBookStats(bookStatsRef.current);
    }

    // Learn from the loss: find the engine's real mistakes and remember them (Beginner games are
    // skipped - almost every move there is a mistake and the analysis would only burn battery).
    if (!isCyberdemon && LEARNING.analyzeOutcomes.includes(outcome) && cur.levelIndex >= LEARNING.analysisMinLevel) {
      startAnalysis(enginePliesRef.current.slice());
    }

    notify('GAME OVER!  RATING: ' + ratingFromNodes(nodes) + ' ELO');
  };

  const playMove = (move, byEngine) => {
    const cur = ref.current;
    if (byEngine) enginePliesRef.current.push({ state: cur.state, move }); // position BEFORE the move
    const s = cloneState(cur.state);
    applyMove(s, move);

    const key = positionKey(s);
    const seen = (repetitions.current.get(key) || 0) + 1;
    repetitions.current.set(key, seen);
    if (byEngine) {
      enginePositionsRef.current.push(canonicalPositionKey(s));
    }

    let result = getResult(s);
    if (!result.over && seen >= RULES.repetitionsForDraw) {
      result = { over: true, winner: 0, reason: 'repetition' };
    }

    commit({
      state: s,
      lastMove: { ...move, animate: move.from >= 0, ms: move.from >= 0 ? (byEngine ? slideTime() : 320) : 0 },
      moveId: cur.moveId + 1,
      moveCount: cur.moveCount + 1,
      humanCaptures: !byEngine && move.remove >= 0 ? cur.humanCaptures + 1 : cur.humanCaptures,
      selected: null,
      pending: null,
      thinking: false,
      result: result.over ? result : null,
    });

    if (result.over) {
      endGame(result);
    } else if (s.turn !== ref.current.human) {
      startEngine();
    } else if (CYBERDEMON.ponder.enabled && ref.current.levelIndex === CYBERDEMON.levelIndex && byEngine) {
      // Pre-warm Cyberdemon's 2M-slot Zobrist TT while the human thinks.
      const pOpts = buildSearchOptions(ref.current);
      getClient().ponder({
        id: cur.gameId,
        state: s,
        maxNodes: CYBERDEMON.ponder.maxNodes,
        maxMs: CYBERDEMON.ponder.maxMs,
        ultra: true,
        cliffTieBreak: false,
        sharpestBook: true,
        useNullMove: Boolean(pOpts.useNullMove),
        ttBits: pOpts.ttBits || 20,
        evalWeights: pOpts.evalWeights,
        variety: false,
        varietyMargin: 0,
        attackBias: 0,
        contempt: 0,
        useBook: false,
        bookEntries: [],
        historyEntries: Array.from(repetitions.current.entries()),
        expEntries: [],
        varEntries: variationEntries(ref.current.levelIndex),
        ttAging: pOpts.ttAging,
      });
    }
  };

  const pressPoint = (i) => {
    const cur = ref.current;
    if (cur.result) {
      notify('GAME OVER!');
      return;
    }
    if (cur.thinking || cur.state.turn !== cur.human) return;

    if (cur.pending) {
      if (cur.pending.options.includes(i)) {
        playMove({ from: cur.pending.from, to: cur.pending.to, remove: i }, false);
      }
      return;
    }

    const s = cur.state;
    const me = cur.human;
    const moves = legalMoves(s);
    let candidates;
    if (s.hand[me] > 0) {
      candidates = moves.filter((m) => m.to === i);
    } else {
      if (s.board[i] === me) {
        commit({ selected: i });
        return;
      }
      if (cur.selected == null) return;
      candidates = moves.filter((m) => m.from === cur.selected && m.to === i);
    }
    if (candidates.length === 0) return;
    if (candidates.length === 1 && candidates[0].remove === -1) {
      playMove(candidates[0], false);
      return;
    }
    commit({
      pending: { from: candidates[0].from, to: candidates[0].to, options: candidates.map((m) => m.remove) },
    });
  };

  const newGame = () => {
    const cur = ref.current;
    const isCyberdemon = cur.levelIndex === CYBERDEMON.levelIndex;
    const isUltra = cur.levelIndex === ULTRA.levelIndex;
    const isSpecial = isUltra || isCyberdemon;
    let nodes = cur.nodes;
    if (!isSpecial && !cur.result && cur.moveCount > 0) {
      streakRef.current = nextStreak(streakRef.current, 'abandoned');
      nodes = nodesAfterGame(nodes, 'abandoned');
      saveNodes(nodes);
    }
    // Abandon a search that is still running instead of queueing the next game behind it.
    if (cur.thinking) getClient().cancel();
    clearTimers();
    repetitions.current = new Map();
    enginePositionsRef.current = [];
    enginePliesRef.current = [];
    prevEngineScoreRef.current = null;
    ultraProfileIdxRef.current = pickNextProfileIndex(ultraProfileIdxRef.current);
    const fresh = freshGame();
    commit({
      ...fresh,
      nodes,
      levelIndex: isSpecial ? cur.levelIndex : nearestLevelIndex(nodes),
      ultraEscalated: false,
    });
    if (isCyberdemon) {
      notify('CYBERDEMON: ONLINE');
    } else if (isUltra) {
      const profile = ULTRA_PROFILES[ultraProfileIdxRef.current];
      notify('ULTRA: ' + profile.label.toUpperCase());
    } else {
      notify('NEW GAME!');
    }
    if (fresh.human !== WHITE) startEngine();
  };

  const setLevel = (index) => {
    const nodes = nodesForLevel(index);
    const isCyberdemon = index === CYBERDEMON.levelIndex;
    const isUltra = index === ULTRA.levelIndex;
    const isSpecial = isUltra || isCyberdemon;
    if (isUltra) {
      ultraProfileIdxRef.current = pickNextProfileIndex(ultraProfileIdxRef.current);
    }
    // A search already running belongs to the old level: drop it and search again at the new one.
    const restart = ref.current.thinking && index !== ref.current.levelIndex;
    if (restart) {
      getClient().cancel();
      clearTimers();
    }
    prevEngineScoreRef.current = null;
    commit({ levelIndex: index, nodes, ultraEscalated: false });
    // Ultra/Cyberdemon are modes, not ratings: picking them must not overwrite the player's saved adaptive level.
    if (!isSpecial) saveNodes(nodes);
    if (isCyberdemon) {
      notify('CYBERDEMON (' + ratingFromNodes(nodes) + ' ELO)');
    } else if (isUltra) {
      const profile = ULTRA_PROFILES[ultraProfileIdxRef.current];
      notify('ULTRA (' + ratingFromNodes(nodes) + ' ELO) · ' + profile.label);
    } else {
      notify('RATING: ' + ratingFromNodes(nodes) + ' ELO');
    }
    if (restart) startEngine();
  };

  useEffect(() => {
    let alive = true;
    experienceRef.current = loadExperience();
    variationsRef.current = loadVariations();
    bookStatsRef.current = loadBookStats();
    loadNodes().then((saved) => {
      if (!alive) return;
      const nodes = saved ? initialNodes(saved) : ref.current.nodes;
      commit({ nodes, levelIndex: nearestLevelIndex(nodes) });
      notify('RATING: ' + ratingFromNodes(nodes) + ' ELO');
      // Start the engine only now, so its first move (player is Black) uses the saved rating.
      if (ref.current.human !== WHITE) startEngine();
    });
    return () => {
      alive = false;
      if (clientRef.current) clientRef.current.dispose();
      stopAnalysis();
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { state, pending, selected, human } = game;
  let board = state.board;
  if (pending) {
    board = board.slice();
    if (pending.from >= 0) board[pending.from] = EMPTY;
    board[pending.to] = human;
  }

  let targets = [];
  if (!game.result && !game.thinking && state.turn === human && !pending) {
    const moves = legalMoves(state);
    if (state.hand[human] > 0) targets = moves.map((m) => m.to);
    else if (selected != null) targets = moves.filter((m) => m.from === selected).map((m) => m.to);
  }

  return {
    game,
    board,
    targets,
    removable: pending ? pending.options : [],
    rating: ratingFromNodes(game.nodes),
    actions: { pressPoint, newGame, setLevel },
  };
}
