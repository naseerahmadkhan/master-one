/**
 * Exact 3-vs-3 flying endgame retrograde tablebase (`public/tb3v3.bin`).
 * Covers all 2,691,920 valid 3v3 positions folded into 169,626 canonical
 * states under the 16 spatial symmetries (rotations, flips, ring swap).
 *
 * Binary format (little-endian):
 *   bytes 0..3                  : uint32 entry count (103,154)
 *   bytes 4..(4 + 4*count - 1)  : sorted uint32 canonical keys (myComb * 2024 + oppComb)
 *   next count bytes            : int8 exact DTM (0 = draw, >0 = win in N plies, <0 = loss in -N plies)
 *
 * Immediate 1-ply wins (dtm === 1) are omitted from the sorted table to keep
 * the asset compact; any canonical key absent from the table is an exact win-in-1.
 */
import { SYMMETRIES, other } from './board.js';

const N_COMB = 2024; // C(24, 3)

function combIdx(a, b, c) {
  // Sort 3 distinct indices 0..23 ascending without array allocation.
  let x = a;
  let y = b;
  let z = c;
  if (x > y) { const t = x; x = y; y = t; }
  if (y > z) { const t = y; y = z; z = t; }
  if (x > y) { const t = x; x = y; y = t; }
  return ((z * (z - 1) * (z - 2)) / 6) + ((y * (y - 1)) / 2) + x;
}

/**
 * Parse a `tb3v3.bin` ArrayBuffer into zero-GC typed arrays for O(log N) lookup.
 * @param {ArrayBuffer} arrayBuffer
 * @returns {{ count: number, keys: Uint32Array, vals: Int8Array, size: number }}
 */
export function parseTablebase(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 4) {
    return { count: 0, keys: new Uint32Array(0), vals: new Int8Array(0), size: 0 };
  }
  const dv = new DataView(arrayBuffer);
  const count = dv.getUint32(0, true);
  const expected = 4 + count * 5;
  if (arrayBuffer.byteLength !== expected) {
    return { count: 0, keys: new Uint32Array(0), vals: new Int8Array(0), size: 0 };
  }
  const keys = new Uint32Array(arrayBuffer.slice(4, 4 + count * 4));
  const vals = new Int8Array(arrayBuffer.slice(4 + count * 4, expected));
  return { count, keys, vals, size: count };
}

const EMPTY_TABLEBASE = () => ({ count: 0, keys: new Uint32Array(0), vals: new Int8Array(0), size: 0 });

/**
 * Download and parse the endgame table. Never throws: on any failure the engine simply plays
 * the endgame by search, but the problem is logged so a wrong base path is easy to notice.
 * @param {string} url
 */
export async function loadTablebase(url = '/tb3v3.bin') {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[tablebase] ${url} returned HTTP ${res.status}; endgame table disabled`);
      return EMPTY_TABLEBASE();
    }
    const table = parseTablebase(await res.arrayBuffer());
    if (table.count === 0) {
      console.warn(`[tablebase] ${url} is not a valid tb3v3.bin (wrong size?); endgame table disabled`);
    }
    return table;
  } catch (err) {
    console.warn('[tablebase] download failed; endgame table disabled', err);
    return EMPTY_TABLEBASE();
  }
}

/** True for positions the table covers: three stones each and none in hand. */
export function is3v3Endgame(s) {
  return s.hand[1] === 0 && s.hand[2] === 0 && s.onBoard[1] === 3 && s.onBoard[2] === 3;
}

function binarySearch(keys, count, target) {
  let lo = 0;
  let hi = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = keys[mid];
    if (v === target) return mid;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Look up exact Distance-To-Mate (DTM) for a 3-vs-3 flying endgame state.
 * @param {{ count: number, keys: Uint32Array, vals: Int8Array }} tablebase
 * @param {object} s - Game state.
 * @returns {{ dtm: number }|null} Exact DTM from `s.turn`'s perspective, or null if not 3v3 / unloaded.
 */
export function lookupTablebase(tablebase, s) {
  if (!tablebase || tablebase.count === 0 || !is3v3Endgame(s)) return null;
  const me = s.turn;
  const opp = other(me);
  const b = s.board;
  let m0 = -1, m1 = -1, m2 = -1;
  let o0 = -1, o1 = -1, o2 = -1;
  for (let i = 0; i < 24; i++) {
    const c = b[i];
    if (c === me) {
      if (m0 < 0) m0 = i;
      else if (m1 < 0) m1 = i;
      else m2 = i;
    } else if (c === opp) {
      if (o0 < 0) o0 = i;
      else if (o1 < 0) o1 = i;
      else o2 = i;
    }
  }
  let bestKey = 0x7fffffff;
  for (let sym = 0; sym < 16; sym++) {
    const perm = SYMMETRIES[sym];
    const mc = combIdx(perm[m0], perm[m1], perm[m2]);
    const oc = combIdx(perm[o0], perm[o1], perm[o2]);
    const k = mc * N_COMB + oc;
    if (k < bestKey) bestKey = k;
  }
  const idx = binarySearch(tablebase.keys, tablebase.count, bestKey);
  if (idx < 0) return { dtm: 1 }; // omitted entries are guaranteed 1-ply immediate wins
  return { dtm: tablebase.vals[idx] };
}
