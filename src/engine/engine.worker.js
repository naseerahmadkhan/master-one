/**
 * Persistent Web Worker that runs AI searches off the main UI thread.
 * Maintains a persistent Zobrist transposition table across turns within the
 * same game and eval profile, resetting cleanly on New Game or profile change.
 */
import { findBestMove } from './search.js';
import { TranspositionTable } from './tt.js';
import { loadTablebase } from './tablebase.js';
import { TABLEBASE } from '../config.js';

let cachedTablebasePromise = null;
let cachedTT = new TranspositionTable(20); // 1,048,576 flat zero-GC slots
let cachedGameId = null;
let cachedWeightsSig = '';

function ensureTablebase() {
  if (!TABLEBASE.enabled) return Promise.resolve(null);
  if (!cachedTablebasePromise) {
    cachedTablebasePromise = loadTablebase(TABLEBASE.url);
  }
  return cachedTablebasePromise;
}

self.onmessage = async (event) => {
  const {
    reqId,
    id,
    state,
    maxNodes,
    maxMs,
    ultra,
    evalWeights,
    variety,
    varietyMargin,
    historyEntries,
    expEntries,
    varEntries,
  } = event.data;

  // Reset persistent TT only when a new game starts or evaluation weights change.
  const weightsSig = JSON.stringify(evalWeights || null);
  if (id !== cachedGameId || weightsSig !== cachedWeightsSig) {
    cachedTT.clear();
    cachedGameId = id;
    cachedWeightsSig = weightsSig;
  }

  const history = new Map(historyEntries || []);
  const experience = new Map(expEntries || []);
  const variations = new Map(varEntries || []);
  const tablebase = await ensureTablebase();

  const found = findBestMove(state, {
    maxNodes,
    maxMs,
    ultra,
    evalWeights,
    variety,
    varietyMargin,
    history,
    experience,
    variations,
    tablebase,
    tt: cachedTT,
  });

  self.postMessage({ reqId, id, found });
};
