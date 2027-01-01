/**
 * Opening book: instant, varied, deeply-searched answers for the first stones of a game.
 *
 * The book maps a POSITION (by its symmetry-canonical key) to the moves that a deep offline search
 * verified as equal to the best move. Moves are stored as the canonical key of the position they
 * lead to, so one entry serves every rotated, mirrored or colour-swapped copy of the position.
 *
 * When Ultra is to move in a booked position it does not always repeat the top move. It picks among
 * the book moves with a weight made of three parts:
 *   1. attacking PRESSURE the move leaves behind (softmax, so every book move stays possible),
 *   2. TRAP value: the exact share of the opponent's replies that let us force a mill (computed by
 *      brute force when the book was built, see forcedMill.js),
 *   3. its own results with that line (stored in localStorage): lines that lost become rarer,
 *      lines that won become more common. A line already marked as a mistake is never played.
 * Moves flagged UNSAFE (the opponent can force a mill against them) are never played unless every
 * book move in that position is unsafe.
 * White (first player) and Black (second player) use different settings: see BOOK.white / BOOK.black.
 */
import { applyMove, canonicalPositionKey, undoMove } from './rules.js';
import { BOOK, CYBERDEMON } from '../config.js';

/**
 * Parse the JSON produced by tools/build-opening-book.mjs (format 2; format 1 is still accepted).
 * @returns {{ positions: Map<string, {score: number, children: {key: string, pressure: number, losing: number, replies: number, trap: number, unsafe: boolean}[]}>, size: number, meta: object }}
 */
export function parseBook(json) {
  const positions = new Map();
  if (!json || (json.version !== 1 && json.version !== 2)) return { positions, size: 0, meta: {} };
  const sections = json.version === 2 ? [json.white || {}, json.black || {}] : [json.positions || {}];
  for (const section of sections) {
    for (const [key, entry] of Object.entries(section)) {
      positions.set(key, {
        score: entry.s,
        children: entry.c.map((c) =>
          json.version === 2
            ? { key: c[0], pressure: c[1], losing: c[2], replies: c[3], trap: c[3] > 0 ? c[2] / c[3] : 0, unsafe: c[4] === 1 }
            : { key: c[0], pressure: c[1], losing: 0, replies: 0, trap: c[2] || 0, unsafe: false }),
      });
    }
  }
  return { positions, size: positions.size, meta: json.meta || {} };
}

/** Weight multiplier from this player's own results with a line: (1 + wins + draws/2) / (1 + 2 x losses). */
export function lineFactor(stat) {
  if (!stat) return 1;
  return (1 + (stat.w || 0) + 0.5 * (stat.d || 0)) / (1 + 2 * (stat.l || 0));
}

/**
 * Pick a book move for the position `s`, or null when the position is not in the book.
 * @param {object} book         Result of parseBook.
 * @param {object} s            Current state (modified temporarily, then restored).
 * @param {object[]} rootMoves  Legal moves for the side to move.
 * @param {string} rootKey      Canonical key of `s`.
 * @param {{ stats?: Map<string, object>, variations?: Map<string, object>, random?: () => number }} ctx
 */
export function bookLookup(book, s, rootMoves, rootKey, { stats = null, variations = null, random = Math.random, sharpest = false } = {}) {
  if (!BOOK.enabled || !book || book.size === 0) return null;
  const entry = book.positions.get(rootKey);
  if (!entry) return null;

  // Never walk into a forced mill: drop unsafe moves unless that would leave nothing to play.
  const safeChildren = entry.children.filter((c) => !c.unsafe);
  // Cyberdemon searches when nothing safe is booked; Ultra keeps the old fallback.
  const usable = safeChildren.length > 0 || sharpest ? safeChildren : entry.children;
  const byChild = new Map(usable.map((c) => [c.key, c]));
  const bookCfg = sharpest ? CYBERDEMON.book : BOOK;
  const role = s.turn === 1 ? bookCfg.white : bookCfg.black; // White moves first and attacks; Black defends first
  /** child key -> raw moves that lead to it (symmetric twins share one key) */
  const groups = new Map();
  for (const move of rootMoves) {
    const undo = applyMove(s, move);
    const childKey = canonicalPositionKey(s);
    undoMove(s, undo);
    if (!byChild.has(childKey)) continue;
    const learned = variations && variations.get(childKey);
    if (learned && learned.correction && learned.bias <= BOOK.avoidBias) continue; // known mistake
    if (!groups.has(childKey)) groups.set(childKey, []);
    groups.get(childKey).push(move);
  }
  if (groups.size === 0) return null; // stale book or everything marked bad: fall back to search

  // `sharpest` (Cyberdemon) only changes the WEIGHTS (see CYBERDEMON.book): trap lines are strongly preferred but never
  // the only option. A hard "top trap only" filter was removed: it left a single line, so the engine could not
  // move away from an opening that kept losing (line statistics need a choice to act on).
  const keys = [...groups.keys()];
  const topPressure = Math.max(...keys.map((k) => byChild.get(k).pressure));
  const weights = keys.map((k) => {
    const c = byChild.get(k);
    const attack = Math.exp((c.pressure - topPressure) / role.pressureTemp);
    const trap = 1 + role.trapBoost * c.trap;
    return attack * trap * lineFactor(stats && stats.get(k));
  });
  let roll = random() * weights.reduce((a, b) => a + b, 0);
  let pick = keys.length - 1;
  for (let i = 0; i < keys.length; i++) {
    roll -= weights[i];
    if (roll <= 0) { pick = i; break; }
  }
  const twins = groups.get(keys[pick]);
  const move = twins[Math.floor(random() * twins.length)];
  return {
    move,
    score: entry.score,
    depth: 0,
    nodes: 0,
    moveCount: rootMoves.length,
    forced: false,
    candidates: keys.length,
    rootKey,
    fromBook: true,
  };
}

/**
 * Download and parse the book. Never throws: without a book the engine just searches every move,
 * and the reason is logged so a wrong base path is easy to notice.
 * @param {string} url
 */
export async function loadBook(url = BOOK.url) {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[opening book] ${url} returned HTTP ${res.status}; book disabled`);
      return parseBook(null);
    }
    return parseBook(await res.json());
  } catch (err) {
    console.warn('[opening book] could not be loaded; book disabled', err);
    return parseBook(null);
  }
}
