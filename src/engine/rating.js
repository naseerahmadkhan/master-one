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
 * Track consecutive decisive results: positive = player wins in a row, negative = engine wins
 * in a row. A draw or an abandoned game resets the streak.
 * @param {number} streak - Previous streak.
 * @param {'userWin'|'engineWin'|'draw'|'abandoned'} outcome - Match outcome.
 * @returns {number} Updated streak.
 */
export const nextStreak = (streak, outcome) => {
  if (outcome === 'userWin') return streak > 0 ? streak + 1 : 1;
  if (outcome === 'engineWin') return streak < 0 ? streak - 1 : -1;
  return 0;
};

/**
 * Adjust the adaptive node budget after a game. A single result moves the budget by a fixed
 * factor; a run of the same result accelerates it, so a player who keeps winning (or losing)
 * reaches a fitting level in a few games instead of dozens.
 * @param {number} nodes - Current budget.
 * @param {'userWin'|'engineWin'|'draw'|'abandoned'} outcome - Match outcome.
 * @param {number} [streak=0] - Streak INCLUDING this game (see nextStreak).
 * @returns {number} Clamped next budget.
 */
export const nodesAfterGame = (nodes, outcome, streak = 0) => {
  const factor = ADAPT[outcome] || 1;
  const decisive = outcome === 'userWin' || outcome === 'engineWin';
  const extraGames = Math.min(Math.max(Math.abs(streak) - 1, 0), ADAPT.maxStreakBoosts);
  const exponent = decisive ? 1 + extraGames * ADAPT.streakBoost : 1;
  return clampNodes(nodes * factor ** exponent);
};
