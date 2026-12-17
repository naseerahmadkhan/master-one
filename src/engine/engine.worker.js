// Runs the AI search off the main UI thread so the thinking gear animates smoothly.
import { findBestMove } from './search.js';
import { loadTablebase } from './tablebase.js';

let cachedTablebasePromise = null;

function ensureTablebase() {
  if (!cachedTablebasePromise) {
    cachedTablebasePromise = loadTablebase('/f3v3.64b');
  }
  return cachedTablebasePromise;
}

self.onmessage = async (event) => {
  const {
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
  self.postMessage({ id, found });
};
