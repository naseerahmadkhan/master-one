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
  { key: 'ultra', label: 'Ultra', nodes: 2000000, maxMs: 12000, ultra: true },
  { key: 'cyberdemon', label: 'Cyberdemon', nodes: 4000000, maxMs: 16000, ultra: true, cyberdemon: true },
];

/** Search budget (nodes) a brand-new player starts with: Intermediate. */
export const DEFAULT_NODES = 3000;

/** Heuristic display rating curve: rating = base + perDecade * log10(nodes). */
export const RATING = { base: 400, perDecade: 300 };

/**
 * Post-game adaptive budget multipliers for non-Ultra tiers.
 * Adaptive play clamps at Master's budget (200,000) so players are never
 * silently auto-promoted into Ultra (which must be selected explicitly).
 */
export const ADAPT = {
  userWin: 1.6, // budget multiplier after a player win (measured: x1.25 was imperceptible)
  engineWin: 0.65, // ...and after an engine win
  draw: 1.0,
  abandoned: 0.97,
  streakBoost: 0.5, // each extra win/loss in a row raises the step's exponent by this much
  maxStreakBoosts: 3, // the boost stops growing after this many extra games
  min: 10,
  max: 200000,
};

/** Shared search settings: depth limits, time cap, variety margin, quiescence. */
export const SEARCH = {
  maxDepth: 18,
  minDepth: 3, // default for Intermediate/Master; scaled down automatically for Beginner
  varietyMargin: 2, // only moves within this many points of best (100 = one piece) may vary
  maxMs: 5000, // hard time cap per move (safety on slower devices)
  lateMoveReductions: false, // LMR measured as no stronger at equal nodes but made scores table-dependent
  maxQuiescePlies: 2, // capped capture-only quiescence depth at horizon
  timeCheckMask: 255, // check clock every 256 nodes (nodes & 255 === 0)
};

/** Draw rules: quiet-move limit and how many repetitions make a draw. */
export const RULES = {
  quietPliesForDraw: 50, // moving plies in a row without a capture
  repetitionsForDraw: 3,
};

/**
 * Verified exact 3-vs-3 flying endgame retrograde tablebase (`public/tb3v3.bin`).
 * Covers all 2,691,920 3v3 positions with exact Distance-To-Mate (DTM).
 */
// BASE_URL is '/' by default; for a sub-folder deployment build with VITE_BASE=/sub/folder/
// (see vite.config.js). It is empty-safe so the Node test suite can import this file too.
const BASE_URL = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';

/** Exact 3-vs-3 endgame table: on/off switch and the URL it is downloaded from. */
export const TABLEBASE = {
  enabled: true,
  url: BASE_URL + 'tb3v3.bin',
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
  openingLockedMillScale: 0.6,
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
  latePlacementBlockadeScales: [1.0, 0.85, 0.55, 0.3], // indexed by stones left in hand (0..3)
  pressureDraw: {
    sixPlus: 16,
    five: 10,
    four: 4,
    noCounterThreatBonus: 4,
  },
};

/**
 * Ultra mode settings: rotates strategic personality across games, uses a deep
 * Zobrist persistent-TT search budget (2M base / 4M escalated), disables random
 * weakening variety, and never drops below its tier.
 */
export const ULTRA = {
  levelIndex: 3,
  baseNodes: 2000000,
  escalatedNodes: 4000000,
  baseMs: 12000,
  escalatedMs: 16000,
  // Moves within this many points (100 = one piece) of the best count as equal and may be chosen.
  // Measured at equal nodes: 4 (old) and 8-12 are equally strong; 25 loses badly (9 wins to 26).
  baseVarietyMargin: 8,
  // Among equal moves, prefer the ones that leave the most attacking structure (softmax
  // temperature in points; 0 = pick at random). Tested neutral-to-positive: 38-29-62 vs baseline.
  attackBias: 20,
  // Draw contempt was tested and left OFF: 25 changed nothing, 70 lost 8-22 and did not reduce draws.
  contempt: 0,
};

const ULTRA_BASE = { ...EVAL, material: 112, threat: 36, openMill: 24, blocked: 11 };

/** Ultra's rotating personalities: evaluation weights, one picked per game. */
export const ULTRA_PROFILES = [
  { key: 'hunter', label: 'Apex Hunter', weights: { ...ULTRA_BASE, threat: 42, twoInRow: 16, closedMill: 22 } },
  { key: 'junction', label: 'Junction Striker', weights: { ...ULTRA_BASE, junction: 9, openMill: 26, mobility: 8 } },
  { key: 'squeeze', label: 'Mobility Squeeze', weights: { ...ULTRA_BASE, mobility: 10, blocked: 15, threat: 38 } },
  { key: 'builder', label: 'Double-Mill Builder', weights: { ...ULTRA_BASE, twoInRow: 17, closedMill: 23, openMill: 28 } },
  // Sharpest attacker: heavy weight on live threats and mills. Measured as strong as 'hunter'
  // (16-14-28 at equal nodes) with slightly more captures per game.
  { key: 'assassin', label: 'Shadow Assassin', weights: { ...ULTRA_BASE, threat: 56, twoInRow: 20, closedMill: 27, openMill: 27 } },
];

/**
 * Cyberdemon (5th tier): builds on Ultra with sharpest-line trap book selection,
 * cliff-move tie-breaking (preferring lines where fewer human replies survive),
 * cold conversion when ahead, and weaponized psychological pacing.
 */
export const CYBERDEMON = {
  levelIndex: 4,
  baseNodes: 4000000,
  escalatedNodes: 6000000,
  baseMs: 16000,
  escalatedMs: 20000,
  ttBits: 21, // 2,097,152 flat TT slots so deep + pondered searches do not thrash
  ttAging: false, // let new searches replace old table entries; test with: match.mjs --preset aging
  useNullMove: false, // tested 2-7 worse vs baseline at 80k nodes (midgame zugzwang); kept gated off
  verifyFactor: 0.4, // extra nodes for the equal-move check (x the move budget)
  verifyMs: 0, // extra time for it; keep below WATCHDOG_EXTRA_MS (8000)
  baseVarietyMargin: 4, // tight equal-move pool for cliff-move tie-breaking
  cliffDropThreshold: 80, // human reply drop (points) counted as a mistake in cliff scoring
  cliffMinBestReplies: 1,
  ponder: {
    enabled: true,
    maxNodes: 1200000,
    maxMs: 2500,
  },
  book: {
  url: BASE_URL + 'cyberdemon-book.json',
  white: { pressureTemp: 20, trapBoost: 4 },
  black: { pressureTemp: 25, trapBoost: 2 },
},
};

export const CYBERDEMON_WEIGHTS = {
  ...ULTRA_BASE,
  threat: 56,
  twoInRow: 20,
  closedMill: 27,
  openMill: 27,
  mobility: 10,
  blocked: 15,
};

/** Opening book (public/opening-book.json): how Ultra chooses among book moves. */
export const BOOK = {
  enabled: true,
  url: BASE_URL + 'opening-book.json',
  // Exact forced-mill analysis used when the book is built (see src/engine/forcedMill.js).
  trapStones: 4, // a reply is a mistake if we can force a mill within this many of our own placements
  safetyStones: 4, // a book move is unsafe if the opponent can force a mill within this many placements
  // The two sides play the opening differently. White moves first and attacks: it leans toward lines where
  // many replies are mistakes. Black defends first (unsafe moves are never booked) and counter-attacks more mildly.
  white: { pressureTemp: 20, trapBoost: 3 },
  black: { pressureTemp: 30, trapBoost: 1 },
  avoidBias: -120, // a position with a stored correction at least this negative is never booked
  maxStatEntries: 800, // learned per-line results kept in localStorage
  recordPlies: 8, // only the engine's first N moves of a game update the line statistics
};

/** localStorage keys for the saved rating and the learned data. */
export const STORAGE_KEYS = {
  nodes: 'masterone:nodes',
  experience: 'masterone:exp',
  variations: 'masterone:var',
  book: 'masterone:book',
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
  // ---- Post-game mistake analysis ("learn from a loss") ----
  analysisEnabled: true,
  analysisMinLevel: 1, // skip Beginner (level 0): nearly every move there is a mistake
  analyzeOutcomes: ['userWin'], // games worth studying; add 'draw' to learn from draws too
  analysisNodes: 300000, // search budget used to judge each engine move
  analysisConfirmNodes: 600000, // a suspected mistake must also hold up at this larger budget
  analysisMaxMs: 6000, // wall-clock cap per analysis search
  analysisWindow: 16, // only the last N engine moves before the loss are studied (8 missed mistakes in 5 of 18 test games)
  analysisDropThreshold: 80, // points (100 = one piece) a move must lose versus the best move
  maxCorrectionsPerGame: 4,
  correctionAvoidMin: 120, // penalty range for a move that led to a confirmed mistake
  correctionAvoidMax: 600,
  correctionPreferBonus: 60, // small bonus for the move the analysis preferred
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

/** Weaponized pacing overrides used exclusively by Cyberdemon mode. */
export const CYBERDEMON_THINK = {
  punishMin: 350, // not shorter than the player's 320 ms slide
  punishMax: 600,
  punishScoreJump: 90,
  dreadMin: 2500,
  dreadMax: 3500,
  coldThreshold: 100,
};
