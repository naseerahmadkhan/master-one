// Difficulty and rating: the search budget (nodes) is the single source of truth.
import { LEVELS, RATING, ADAPT, DEFAULT_NODES } from '../config.js';

export const clampNodes = (n) => Math.max(ADAPT.min, Math.min(ADAPT.max, Math.round(n)));

export const ratingFromNodes = (nodes) =>
  Math.round(RATING.base + RATING.perDecade * Math.log10(Math.max(1, nodes)));

export const nodesForLevel = (index) => (LEVELS[index] || LEVELS[1]).nodes;

export const nearestLevelIndex = (nodes) => {
  const target = Math.log10(Math.max(1, nodes));
  let best = 0;
  let bestDiff = Infinity;
  LEVELS.forEach((lvl, i) => {
    const diff = Math.abs(Math.log10(Math.max(1, lvl.nodes)) - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
};

export const initialNodes = (saved) =>
  typeof saved === 'number' && saved > 0 ? clampNodes(saved) : DEFAULT_NODES;

// outcome: 'userWin' | 'engineWin' | 'draw' | 'abandoned'
export const nodesAfterGame = (nodes, outcome) => clampNodes(nodes * (ADAPT[outcome] || 1));
