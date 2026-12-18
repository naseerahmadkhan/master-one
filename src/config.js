// All tunable numbers live here: difficulty, rating, evaluation weights, timing.

export const APP_NAME = 'Master One';

// Difficulty = how many positions the engine may search per move.
export const LEVELS = [
  { key: 'beginner', label: 'Beginner', nodes: 10 },
  { key: 'intermediate', label: 'Intermediate', nodes: 3000 },
  { key: 'master', label: 'Master', nodes: 200000 },
  { key: 'ultra', label: 'Ultra', nodes: 600000, maxMs: 9000, ultra: true },
];

export const DEFAULT_NODES = 3000;

// Displayed rating is derived from the search budget:
// rating = base + perDecade * log10(nodes)
export const RATING = { base: 400, perDecade: 300 };

// After every game the search budget is multiplied by one of these factors,
// so the engine gets stronger when you win and weaker when you lose.
// (Ultra skips weakening so it never drops below its tier.)
export const ADAPT = {
  userWin: 1.25,
  engineWin: 0.85,
  draw: 1.0,
  abandoned: 0.97,
  min: 10,
  max: 2000000,
};

export const SEARCH = {
  maxDepth: 14,
  minDepth: 3, // default for Intermediate/Master; scaled down automatically for Beginner
  varietyMargin: 2, // only moves within this many points of the best (100 = one piece) may be chosen: no weaker moves
  maxMs: 5000, // hard time cap per move (safety on slow devices)
};

export const RULES = {
  quietPliesForDraw: 50, // moving plies in a row without a capture
  repetitionsForDraw: 3,
};

// Weights used by the position evaluation.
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

// Dynamic Ultra mode settings: rotates strategic personality each game and
// escalates thinking depth / locks out variety mid-game if the human plays sharply.
export const ULTRA = {
  levelIndex: 3,
  baseNodes: 750000,
  escalatedNodes: 1800000,
  baseMs: 9000,
  escalatedMs: 12000,
  baseVarietyMargin: 2, // dynamic variety without ever dropping below top-tier strength
  maxExtensionPlies: 0, // disabled: Node tournaments proved extensions starved full-width depth
};

// All Ultra profiles share a strong attacker baseline (high material + threat weight)
// so every game stays dynamic yet relentlessly hunts early safe captures.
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

// Cross-game position learning (mirrors APK exp.wmd / var.wmd).
export const LEARNING = {
  maxExperienceEntries: 600,
  maxVariationEntries: 600,
  minExperienceDepth: 2,
  winBonus: 22,
  lossPenalty: -32,
  drawDelta: 4,
  maxVarBias: 160,
};

// Human-like pacing: the engine waits a varying time before moving, and the piece slides at a varying speed.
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
