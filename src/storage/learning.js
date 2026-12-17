// Cross-game position learning store (web equivalent of the APK's exp.wmd and var.wmd).
// - Experience (exp): stores deep search evaluations keyed by position.
// - Variations (var): stores outcome-adjusted biases for positions played in real games
//   so the engine avoids losing lines and favors winning lines in future matches.
import { LEARNING, STORAGE_KEYS } from '../config.js';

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

export function saveExperience(expMap) {
  pruneMap(expMap, LEARNING.maxExperienceEntries, (v) => (v.depth || 0) * 1e6 + (v.ts || 0));
  safeSave(STORAGE_KEYS.experience, expMap);
}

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

export function saveVariations(varMap) {
  pruneMap(varMap, LEARNING.maxVariationEntries, (v) => Math.abs(v.bias || 0) * 1e6 + (v.ts || 0));
  safeSave(STORAGE_KEYS.variations, varMap);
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
    const nextBias = Math.max(
      -LEARNING.maxVarBias,
      Math.min(LEARNING.maxVarBias, Math.round(prev.bias + delta * weight)),
    );
    varMap.set(key, { bias: nextBias, games: (prev.games || 0) + 1, ts: now });
  });
  return true;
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
