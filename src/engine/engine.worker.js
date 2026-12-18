/**
 * Persistent Web Worker that runs AI searches off the main UI thread.
 * Reused across turns to avoid worker startup and tablebase re-parsing overhead.
 */
import { findBestMove } from './search.js';
import { loadTablebase } from './tablebase.js';
import { TABLEBASE } from '../config.js';

let cachedTablebasePromise = null;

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
  });

  self.postMessage({ reqId, id, found });
};
