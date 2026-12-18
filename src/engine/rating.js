/**
 * Difficulty tiers and heuristic rating derived from the search node budget.
 * Adaptive play clamps to non-Ultra tiers so winning on Master never silently
 * traps the player inside Ultra (which disables post-game weakening).
 */
import { LEVELS, RATING, ADAPT, DEFAULT_NODES } from '../config.js';

/** Clamp an adaptive node budget to the non-Ultra range. */
export const clampNodes = (n) => Math.max(ADAPT.min, Math.min(ADAPT.max, Math.round(n)));

/** Convert a node budget into the displayed heuristic Elo estimate. */
export const ratingFromNodes = (nodes) =>
  Math.round(RATING.base + RATING.perDecade * Math.log10(Math.max(1, nodes)));

/** Return the fixed node budget configured for a difficulty tier index. */
export const nodesForLevel = (index) => (LEVELS[index] || LEVELS[1]).nodes;

/**
 * Return the nearest adaptive (non-Ultra) level index for a given node budget.
 * Ultra is intentionally excluded so it is only ever entered by explicit selection.
 */
export const nearestLevelIndex = (nodes) => {
  const target = Math.log10(Math.max(1, nodes));
  let best = 0;
  let bestDiff = Infinity;
  LEVELS.forEach((lvl, i) => {
    if (lvl.ultra) return;
    const diff = Math.abs(Math.log10(Math.max(1, lvl.nodes)) - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
};

/** Resolve initial adaptive node budget from saved storage value. */
export const initialNodes = (saved) =>
  typeof saved === 'number' && saved > 0 ? clampNodes(saved) : DEFAULT_NODES;

/**
 * Adjust the adaptive node budget after a completed or abandoned game.
 * @param {number} nodes - Current budget.
 * @param {'userWin'|'engineWin'|'draw'|'abandoned'} outcome - Match outcome.
 * @returns {number} Clamped next budget.
 */
export const nodesAfterGame = (nodes, outcome) => clampNodes(nodes * (ADAPT[outcome] || 1));
