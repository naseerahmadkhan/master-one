// Cross-game position learning store (web equivalent of the APK's exp.wmd and var.wmd).
// - Experience (exp): stores deep search evaluations keyed by position.
// - Variations (var): stores outcome-adjusted biases for positions played in real games
//   so the engine avoids losing lines and favors winning lines in future matches.
import { BOOK, LEARNING, STORAGE_KEYS } from '../config.js';

function safeLoad(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Map();
    return new Map(parsed);
  } catch {
    return new Map();
  }
}

function safeSave(key, map) {
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(map.entries())));
  } catch {
    // Storage quota or privacy mode; learning degrades gracefully.
  }
}

function pruneMap(map, maxEntries, scoreFn) {
  if (map.size <= maxEntries) return;
  const sorted = Array.from(map.entries()).sort((a, b) => scoreFn(b[1]) - scoreFn(a[1]));
  map.clear();
  for (let i = 0; i < maxEntries; i++) {
    map.set(sorted[i][0], sorted[i][1]);
  }
}

// ---- Experience (exp.wmd equivalent) ---------------------------------------
export function loadExperience() {
  return safeLoad(STORAGE_KEYS.experience);
}

/** Persist learned scores; the oldest and shallowest entries are pruned first. */
export function saveExperience(expMap) {
  pruneMap(expMap, LEARNING.maxExperienceEntries, (v) => (v.depth || 0) * 1e6 + (v.ts || 0));
  safeSave(STORAGE_KEYS.experience, expMap);
}

/** Remember a searched score for a position. Returns true when the table changed. */
export function recordExperience(expMap, key, score, depth) {
  if (!key || depth < LEARNING.minExperienceDepth || !Number.isFinite(score)) return false;
  const prev = expMap.get(key);
  if (prev && prev.depth > depth) return false; // keep deeper search results
  expMap.set(key, { score: Math.round(score), depth, ts: Date.now() });
  return true;
}

// ---- Variations (var.wmd equivalent) ---------------------------------------
export function loadVariations() {
  return safeLoad(STORAGE_KEYS.variations);
}

/** Persist per-position biases and corrections; the largest |bias| are kept first. */
export function saveVariations(varMap) {
  pruneMap(varMap, LEARNING.maxVariationEntries, (v) => Math.abs(v.bias || 0) * 1e6 + (v.ts || 0));
  safeSave(STORAGE_KEYS.variations, varMap);
}

// ---- Opening-book line statistics ----------------------------------------------------------
/** Results of Ultra's own book lines: Map of canonical position key -> { w, l, d, ts }. */
export function loadBookStats() {
  return safeLoad(STORAGE_KEYS.book);
}

/** Persist the line statistics; the most recently played lines are kept first. */
export function saveBookStats(stats) {
  pruneMap(stats, BOOK.maxStatEntries, (v) => v.ts || 0);
  safeSave(STORAGE_KEYS.book, stats);
}

/**
 * Record how a game ended for the lines the engine played at the start of it.
 * @param {Map<string, object>} stats
 * @param {string[]} lineKeys  Canonical keys of the positions after the engine's first moves.
 * @param {'engineWin'|'userWin'|'draw'|'abandoned'} outcome
 * @returns {boolean} true when something changed (save it)
 */
export function recordBookResult(stats, lineKeys, outcome) {
  const field = outcome === 'engineWin' ? 'w' : outcome === 'userWin' ? 'l' : outcome === 'draw' ? 'd' : null;
  if (!field || !lineKeys || lineKeys.length === 0) return false;
  const now = Date.now();
  for (const key of lineKeys) {
    const prev = stats.get(key) || { w: 0, l: 0, d: 0 };
    stats.set(key, { ...prev, [field]: prev[field] + 1, ts: now });
  }
  return true;
}

// outcome: 'engineWin' | 'userWin' | 'draw' | 'abandoned'
// enginePositions: array of positionKeys reached right after each engine move in this game
export function applyVariationLearning(varMap, enginePositions, outcome) {
  if (!enginePositions || enginePositions.length === 0) return false;
  let delta = 0;
  if (outcome === 'engineWin') delta = LEARNING.winBonus;
  else if (outcome === 'userWin') delta = LEARNING.lossPenalty;
  else if (outcome === 'draw') delta = LEARNING.drawDelta;
  else return false;

  const now = Date.now();
  const total = enginePositions.length;
  enginePositions.forEach((key, idx) => {
    // Earlier/critical positions and positions closer to the outcome both learn,
    // weighting later game-deciding moves slightly higher (0.5 .. 1.0).
    const weight = 0.5 + 0.5 * ((idx + 1) / total);
    const prev = varMap.get(key) || { bias: 0, games: 0, ts: now };
    // A correction found by post-game analysis is authoritative: ordinary win/loss nudging
    // (capped at +/-maxVarBias) must not water it down.
    if (prev.correction) {
      varMap.set(key, { ...prev, games: (prev.games || 0) + 1 });
      return;
    }
    const nextBias = Math.max(
      -LEARNING.maxVarBias,
      Math.min(LEARNING.maxVarBias, Math.round(prev.bias + delta * weight)),
    );
    varMap.set(key, { bias: nextBias, games: (prev.games || 0) + 1, ts: now });
  });
  return true;
}

/**
 * Merge corrections from post-game analysis into the variation store.
 * An avoid-penalty is never overridden by a prefer-bonus for the same position, and a repeated
 * confirmation keeps the stronger of the two values.
 * @param {Map<string, object>} varMap
 * @param {{ key: string, bias: number }[]} corrections
 * @returns {boolean} true when the store changed (so the caller should save it)
 */
export function applyCorrections(varMap, corrections) {
  let changed = false;
  const now = Date.now();
  for (const c of corrections || []) {
    if (!c || !c.key || !Number.isFinite(c.bias)) continue;
    const prev = varMap.get(c.key);
    let bias = c.bias;
    if (prev && prev.correction) {
      if (prev.bias < 0 && bias > 0) continue; // avoid beats prefer
      if (Math.sign(prev.bias) === Math.sign(bias) && Math.abs(prev.bias) > Math.abs(bias)) bias = prev.bias;
    }
    varMap.set(c.key, { bias, games: ((prev && prev.games) || 0) + 1, ts: now, correction: true });
    changed = true;
  }
  return changed;
}

// Clears both learned position stores (useful if user wants a fresh slate).
export function clearLearning() {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.experience);
    window.localStorage.removeItem(STORAGE_KEYS.variations);
  } catch {
    // Ignore storage errors.
  }
}
