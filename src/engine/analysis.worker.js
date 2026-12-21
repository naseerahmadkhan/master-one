/**
 * Background worker for post-game mistake analysis. It is separate from the playing worker so a
 * long analysis never delays the engine's next move. Replies are plain data:
 *   { id, progress: {done, total} }   while working
 *   { id, result }                    when finished
 *   { id, error }                     if anything went wrong (the game never depends on it)
 */
import { analyzeEngineMoves } from './analysis.js';
import { loadTablebase } from './tablebase.js';
import { TABLEBASE } from '../config.js';

self.onmessage = async (event) => {
  const { id, plies, options } = event.data;
  try {
    const tablebase = TABLEBASE.enabled ? await loadTablebase(TABLEBASE.url) : null;
    const result = analyzeEngineMoves(plies, {
      ...options,
      tablebase,
      onProgress: (done, total) => self.postMessage({ id, progress: { done, total } }),
    });
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: String((error && error.message) || error) });
  }
};
