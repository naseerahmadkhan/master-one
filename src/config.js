/**
 * Centralized tunable configuration for Master One:
 * difficulty budgets, rating curve, adaptive bounds, evaluation weights,
 * positional tuning constants, tablebase toggle, storage keys, and pacing.
 */

export const APP_NAME = 'Master One';

/** Difficulty tiers: search budget (nodes per move) is the single source of truth. */
export const LEVELS = [
  { key: 'beginner', label: 'Beginner', nodes: 10 },
  { key: 'intermediate', label: 'Intermediate', nodes: 3000 },
  { key: 'master', label: 'Master', nodes: 200000 },
  { key: 'ultra', label: 'Ultra', nodes: 750000, maxMs: 9000, ultra: true },
];

export const DEFAULT_NODES = 3000;

/** Heuristic display rating curve: rating = base + perDecade * log10(nodes). */
export const RATING = { base: 400, perDecade: 300 };

/**
 * Post-game adaptive budget multipliers for non-Ultra tiers.
 * Adaptive play clamps at Master's budget (200,000) so players are never
 * silently auto-promoted into Ultra (which must be selected explicitly).
 */
export const ADAPT = {
  userWin: 1.25,
  engineWin: 0.85,
  draw: 1.0,
  abandoned: 0.97,
  min: 10,
  max: 200000,
};

export const SEARCH = {
  maxDepth: 14,
  minDepth: 3, // default for Intermediate/Master; scaled down automatically for Beginner
  varietyMargin: 2, // only moves within this many points of best (100 = one piece) may vary
  maxMs: 5000, // hard time cap per move (safety on slower devices)
  maxTtSize: 150000, // transposition table capacity with depth-preferred replacement
  timeCheckMask: 127, // check clock every 128 nodes (nodes & 127 === 0)
};

export const RULES = {
  quietPliesForDraw: 50, // moving plies in a row without a capture
  repetitionsForDraw: 3,
};

/**
 * Experimental 3-vs-3 endgame tablebase (assets/f3v3.64b) toggle.
 * Disabled by default because exhaustive 3v3 verification showed the APK's
 * binary encoding contradicts true forced wins under the current decoder.
 * Keep false until a verified tablebase is generated.
 */
export const TABLEBASE = {
  enabled: false,
  url: '/f3v3.64b',
};

/** Base static evaluation weights. */
export const EVAL = {
  material: 100,
  closedMill: 18,
  twoInRow: 12,
  threat: 30,
  mobility: 6,
  blocked: 8,
  openMill: 20,
  junction: 4,
};

/**
 * Tactical and phase-scaling constants used by evaluate.js.
 * Kept symmetric across outer/inner rings so 32-way canonical keys stay valid.
 */
export const EVAL_TUNING = {
  openingScales: {
    closedMill: 0.45,
    junction: 1.8,
    threat: 0.55,
    mobility: 0.5,
    blocked: 0.7,
  },
  midgameBlockedScale: 1.4,
  endgamePieceThreshold: 6,
  endgameThreatMultiplier: 2.5,
  doubleMillHingeBonus: 185,
  lockedMillPenalty: 24,
  // Equal penalty on outer and inner rings preserves exact ring-swap symmetry.
  cornerFreeThreshold: 2,
  cornerPenaltyPerExtra: 14,
  fork: {
    flyingDisjoint: 380,
    flyingNoCounter: 340,
    midDisjointNoCounter: 210,
    midDisjointCounter: 95,
    midOverlapNoCounter: 140,
    placeDisjointNoCounter: 115,
    placeOverlapNoCounter: 80,
    defensiveMargin: 40,
    contestedScale: 0.65,
  },
  blockadeCliff: [300, 110, 50, 18], // indexed by mobility: 0, 1, 2, 3
  pressureDraw: {
    sixPlus: 16,
    five: 10,
    four: 4,
    noCounterThreatBonus: 4,
  },
};

/**
 * Ultra mode settings: rotates strategic personality each game and escalates
 * node/time budget immediately when the human leads or enters the <=6 piece endgame.
 */
export const ULTRA = {
  levelIndex: 3,
  baseNodes: 750000,
  escalatedNodes: 1800000,
  baseMs: 9000,
  escalatedMs: 12000,
  baseVarietyMargin: 2,
};

const ULTRA_BASE = { ...EVAL, material: 112, threat: 36, openMill: 24, blocked: 11 };

export const ULTRA_PROFILES = [
  { key: 'hunter', label: 'Apex Hunter', weights: { ...ULTRA_BASE, threat: 42, twoInRow: 16, closedMill: 22 } },
  { key: 'junction', label: 'Junction Striker', weights: { ...ULTRA_BASE, junction: 9, openMill: 26, mobility: 8 } },
  { key: 'squeeze', label: 'Mobility Squeeze', weights: { ...ULTRA_BASE, mobility: 10, blocked: 15, threat: 38 } },
  { key: 'builder', label: 'Double-Mill Builder', weights: { ...ULTRA_BASE, twoInRow: 17, closedMill: 23, openMill: 28 } },
];

export const STORAGE_KEYS = {
  nodes: 'masterone:nodes',
  experience: 'masterone:exp',
  variations: 'masterone:var',
};

/** Cross-game position learning store bounds (web equivalent of APK exp.wmd / var.wmd). */
export const LEARNING = {
  maxExperienceEntries: 600,
  maxVariationEntries: 600,
  minExperienceDepth: 2,
  winBonus: 22,
  lossPenalty: -32,
  drawDelta: 4,
  maxVarBias: 160,
};

/** Human-like pacing for move delay and sliding animation duration (milliseconds). */
export const THINK = {
  min: 700,
  max: 1700,
  forcedMin: 350,
  forcedMax: 650,
  captureCut: 300,
  sharpAdd: 700,
  longChance: 0.08,
  longMin: 1200,
  longMax: 2400,
  cap: 4500,
  slideMin: 450,
  slideMax: 700,
};
