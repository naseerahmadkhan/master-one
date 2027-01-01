/**
 * Persistent Web Worker that runs AI searches off the main UI thread.
 * Maintains a persistent Zobrist transposition table across turns within the
 * same game and eval profile, resetting cleanly on New Game or profile change.
 * Supports background pondering during the human's turn to pre-warm the TT.
 */
import { findBestMove } from './search.js';
import { TranspositionTable } from './tt.js';
import { loadTablebase } from './tablebase.js';
import { loadBook } from './openingBook.js';
import { BOOK, CYBERDEMON, TABLEBASE } from '../config.js';

let cachedTablebasePromise = null;
let cachedTTBits = 20;
let cachedTT = new TranspositionTable(cachedTTBits);
let cachedGameId = null;
let cachedWeightsSig = '';

let cachedBookPromise = null;
let cachedCyberBookPromise = null;

function ensureBook(useCyberBook = false) {
  if (!BOOK.enabled) return Promise.resolve(null);
  if (useCyberBook) {
    if (!cachedCyberBookPromise) {
      cachedCyberBookPromise = loadBook(CYBERDEMON.book.url).then((b) =>
        (b && b.size > 0 ? b : ensureBook(false)));
    }
    return cachedCyberBookPromise;
  }
  if (!cachedBookPromise) cachedBookPromise = loadBook(BOOK.url);
  return cachedBookPromise;
}

function ensureTablebase() {
  if (!TABLEBASE.enabled) return Promise.resolve(null);
  if (!cachedTablebasePromise) {
    cachedTablebasePromise = loadTablebase(TABLEBASE.url);
  }
  return cachedTablebasePromise;
}

self.onmessage = async (event) => {
  const { reqId, id, ponder } = event.data;
  try {
    await handleSearch(event.data);
  } catch (error) {
    if (ponder) {
      self.postMessage({ reqId, id, ponder: true, found: null });
      return;
    }
    // Always answer, so the controller can fall back instead of waiting forever.
    self.postMessage({ reqId, id, error: String((error && error.message) || error) });
  }
};

async function handleSearch(data) {
  const {
    reqId,
    id,
    state,
    maxNodes,
    maxMs,
    ultra,
    cliffTieBreak,
    sharpestBook,
    useNullMove,
    ttBits,
    verifyFactor,
    verifyMs,
    ttAging,
    ponder,
    evalWeights,
    variety,
    varietyMargin,
    attackBias,
    contempt,
    useBook,
    bookEntries,
    historyEntries,
    expEntries,
    varEntries,
  } = data;

  const desiredBits = ttBits || 20;
  if (desiredBits !== cachedTTBits) {
    cachedTTBits = desiredBits;
    cachedTT = new TranspositionTable(cachedTTBits);
    cachedGameId = null;
  }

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
  const book = useBook && !ponder ? await ensureBook(Boolean(sharpestBook)) : null;
  const bookStats = new Map(bookEntries || []);

  const found = findBestMove(state, {
    maxNodes,
    maxMs,
    ultra,
    cliffTieBreak: ponder ? false : cliffTieBreak,
    sharpestBook,
    useNullMove,
    verifyFactor,
    verifyMs,
    ttAging,
    evalWeights,
    variety: ponder ? false : variety,
    varietyMargin: ponder ? 0 : varietyMargin,
    attackBias: ponder ? 0 : attackBias,
    contempt,
    book,
    bookStats,
    history,
    experience,
    variations,
    tablebase,
    tt: cachedTT,
  });

  if (ponder) {
    self.postMessage({ reqId, id, ponder: true, found: null });
    return;
  }
  self.postMessage({ reqId, id, found });
}
