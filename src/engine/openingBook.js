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
 *   2. TRAP potential: the share of the human's replies that would be mistakes (stone-winning chances),
 *   3. its own results with that line (stored in localStorage): lines that lost become rarer,
 *      lines that won become more common. A line already marked as a mistake is never played.
 */
import { applyMove, canonicalPositionKey, undoMove } from './rules.js';
import { BOOK } from '../config.js';

/**
 * Parse the JSON produced by tools/build-opening-book.mjs.
 * @returns {{ positions: Map<string, {score: number, children: {key: string, pressure: number, trap: number}[]}>, size: number, meta: object }}
 */
export function parseBook(json) {
  const positions = new Map();
  if (!json || json.version !== 1 || !json.positions) return { positions, size: 0, meta: {} };
  for (const [key, entry] of Object.entries(json.positions)) {
    positions.set(key, {
      score: entry.s,
      children: entry.c.map(([childKey, pressure, trap]) => ({ key: childKey, pressure, trap })),
    });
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
export function bookLookup(book, s, rootMoves, rootKey, { stats = null, variations = null, random = Math.random } = {}) {
  if (!BOOK.enabled || !book || book.size === 0) return null;
  const entry = book.positions.get(rootKey);
  if (!entry) return null;

  const byChild = new Map(entry.children.map((c) => [c.key, c]));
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

  const keys = [...groups.keys()];
  const topPressure = Math.max(...keys.map((k) => byChild.get(k).pressure));
  const weights = keys.map((k) => {
    const c = byChild.get(k);
    const attack = Math.exp((c.pressure - topPressure) / BOOK.pressureTemp);
    const trap = 1 + BOOK.trapBoost * c.trap;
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
