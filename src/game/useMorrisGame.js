/**
 * Game controller hook: handles user taps, runs AI searches in a persistent
 * Web Worker, tracks adaptive ratings (capped at Master unless Ultra is selected
 * explicitly), manages cross-game exp/var learning, and rotates Ultra profiles.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createState, cloneState, legalMoves, applyMove, getResult, positionKey, canonicalPositionKey, totalPieces } from '../engine/rules.js';
import { findBestMove } from '../engine/search.js';
import { loadTablebase } from '../engine/tablebase.js';
import { WHITE, BLACK, EMPTY, other } from '../engine/board.js';
import { initialNodes, nearestLevelIndex, nodesAfterGame, nodesForLevel, ratingFromNodes } from '../engine/rating.js';
import { loadNodes, saveNodes } from '../storage/storage.js';
import {
  loadExperience,
  saveExperience,
  recordExperience,
  loadVariations,
  saveVariations,
  applyVariationLearning,
} from '../storage/learning.js';
import { EVAL, RULES, SEARCH, TABLEBASE, ULTRA, ULTRA_PROFILES } from '../config.js';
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
  const timers = useRef([]);
  const workerRef = useRef(null);
  const workerReqRef = useRef(0);
  const workerHandlersRef = useRef(new Map());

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

  const terminateWorker = () => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    workerHandlersRef.current.clear();
  };

  const ensureWorker = () => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL('../engine/engine.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { reqId, id, found } = e.data || {};
      const request = workerHandlersRef.current.get(reqId);
      workerHandlersRef.current.delete(reqId);
      if (request && id === ref.current.gameId) request.finishWith(found);
    };
    worker.onerror = () => {
      // Preserve pending requests before terminating; otherwise the UI can remain
      // stuck in its thinking state forever after an asynchronous worker failure.
      const pending = Array.from(workerHandlersRef.current.values());
      terminateWorker();
      for (const request of pending) {
        if (!request || ref.current.gameId !== request.gameId) continue;
        later(() => {
          runFallback(request.gameId, request.options, request.finishWith).catch(() => {
            if (ref.current.gameId === request.gameId) commit({ thinking: false });
          });
        }, 0);
      }
    };
    workerRef.current = worker;
    return worker;
  };

  const buildSearchOptions = (cur) => {
    const isUltra = cur.levelIndex === ULTRA.levelIndex;
    if (!isUltra) {
      return {
        maxNodes: cur.nodes,
        maxMs: SEARCH.maxMs,
        ultra: false,
        evalWeights: EVAL,
        variety: true,
        varietyMargin: SEARCH.varietyMargin,
        escalated: false,
      };
    }

    const engineColor = other(cur.human);
    const humanTotal = totalPieces(cur.state, cur.human);
    const engineTotal = totalPieces(cur.state, engineColor);
    const totalPiecesOnBoard = humanTotal + engineTotal;
    const escalated = humanTotal > engineTotal || totalPiecesOnBoard <= 6 || cur.ultraEscalated;

    const profile = ULTRA_PROFILES[ultraProfileIdxRef.current] || ULTRA_PROFILES[0];
    return {
      maxNodes: escalated ? ULTRA.escalatedNodes : ULTRA.baseNodes,
      maxMs: escalated ? ULTRA.escalatedMs : ULTRA.baseMs,
      ultra: true,
      evalWeights: escalated ? EVAL : profile.weights,
      variety: !escalated,
      varietyMargin: escalated ? 0 : ULTRA.baseVarietyMargin,
      escalated,
    };
  };

  const runFallback = async (gameId, opts, finishWith) => {
    if (TABLEBASE.enabled && !tablebaseRef.current) {
      tablebaseRef.current = await loadTablebase(TABLEBASE.url);
    }
    if (ref.current.gameId !== gameId) return;
    const found = findBestMove(ref.current.state, {
      ...opts,
      history: repetitions.current,
      experience: experienceRef.current,
      variations: variationsRef.current,
      tablebase: TABLEBASE.enabled ? tablebaseRef.current : null,
    });
    finishWith(found);
  };

  const startEngine = useCallback(() => {
    const cur = ref.current;
    const gameId = cur.gameId;
    const opts = buildSearchOptions(cur);
    commit({ thinking: true, ultraEscalated: opts.escalated });
    const startedAt = Date.now();

    const finishWith = (found) => {
      if (ref.current.gameId !== gameId) return;
      if (found && found.rootKey && !found.forced) {
        if (recordExperience(experienceRef.current, found.rootKey, found.score, found.depth)) {
          saveExperience(experienceRef.current);
        }
      }
      const wait = Math.max(0, thinkTime(found) - (Date.now() - startedAt));
      later(() => {
        if (ref.current.gameId !== gameId || !found) return;
        playMove(found.move, true);
      }, wait);
    };

    try {
      const worker = ensureWorker();
      const reqId = ++workerReqRef.current;
      workerHandlersRef.current.clear();
      workerHandlersRef.current.set(reqId, { gameId, options: opts, finishWith });
      worker.postMessage({
        reqId,
        id: gameId,
        state: cur.state,
        maxNodes: opts.maxNodes,
        maxMs: opts.maxMs,
        ultra: opts.ultra,
        evalWeights: opts.evalWeights,
        variety: opts.variety,
        varietyMargin: opts.varietyMargin,
        historyEntries: Array.from(repetitions.current.entries()),
        expEntries: Array.from(experienceRef.current.entries()),
        varEntries: Array.from(variationsRef.current.entries()),
      });
    } catch {
      later(() => runFallback(gameId, opts, finishWith), 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  const endGame = (result) => {
    const cur = ref.current;
    const outcome = result.winner === 0 ? 'draw' : result.winner === cur.human ? 'userWin' : 'engineWin';
    const isUltra = cur.levelIndex === ULTRA.levelIndex;

    // Adaptive play only updates non-Ultra tiers; Ultra stays at its configured floor.
    const nodes = isUltra ? Math.max(ULTRA.baseNodes, cur.nodes) : nodesAfterGame(cur.nodes, outcome);
    commit({ nodes, levelIndex: isUltra ? ULTRA.levelIndex : nearestLevelIndex(nodes) });
    saveNodes(nodes);

    if (applyVariationLearning(variationsRef.current, enginePositionsRef.current, outcome)) {
      saveVariations(variationsRef.current);
    }
    saveExperience(experienceRef.current);

    notify('GAME OVER!  RATING: ' + ratingFromNodes(nodes) + ' ELO');
  };

  const playMove = (move, byEngine) => {
    const cur = ref.current;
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

    if (result.over) endGame(result);
    else if (s.turn !== ref.current.human) startEngine();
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
    const isUltra = cur.levelIndex === ULTRA.levelIndex;
    let nodes = cur.nodes;
    if (!isUltra && !cur.result && cur.moveCount > 0) {
      nodes = nodesAfterGame(nodes, 'abandoned');
      saveNodes(nodes);
    }
    workerHandlersRef.current.clear();
    clearTimers();
    repetitions.current = new Map();
    enginePositionsRef.current = [];
    ultraProfileIdxRef.current = pickNextProfileIndex(ultraProfileIdxRef.current);
    const fresh = freshGame();
    commit({
      ...fresh,
      nodes,
      levelIndex: isUltra ? ULTRA.levelIndex : nearestLevelIndex(nodes),
      ultraEscalated: false,
    });
    if (isUltra) {
      const profile = ULTRA_PROFILES[ultraProfileIdxRef.current];
      notify('ULTRA: ' + profile.label.toUpperCase());
    } else {
      notify('NEW GAME!');
    }
    if (fresh.human !== WHITE) startEngine();
  };

  const setLevel = (index) => {
    const nodes = nodesForLevel(index);
    const isUltra = index === ULTRA.levelIndex;
    if (isUltra) {
      ultraProfileIdxRef.current = pickNextProfileIndex(ultraProfileIdxRef.current);
    }
    commit({ levelIndex: index, nodes, ultraEscalated: false });
    saveNodes(nodes);
    if (isUltra) {
      const profile = ULTRA_PROFILES[ultraProfileIdxRef.current];
      notify('ULTRA (' + ratingFromNodes(nodes) + ' ELO) · ' + profile.label);
    } else {
      notify('RATING: ' + ratingFromNodes(nodes) + ' ELO');
    }
  };

  useEffect(() => {
    let alive = true;
    experienceRef.current = loadExperience();
    variationsRef.current = loadVariations();
    loadNodes().then((saved) => {
      if (!alive) return;
      const nodes = saved ? initialNodes(saved) : ref.current.nodes;
      commit({ nodes, levelIndex: nearestLevelIndex(nodes) });
      notify('RATING: ' + ratingFromNodes(nodes) + ' ELO');
    });
    if (ref.current.human !== WHITE) startEngine();
    return () => {
      alive = false;
      terminateWorker();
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
