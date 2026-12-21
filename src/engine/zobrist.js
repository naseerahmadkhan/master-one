/**
 * Deterministic dual-32-bit Zobrist hashing tables for O(1) incremental
 * transposition-table keys without per-node string allocations.
 * Uses Mulberry32 so keys are identical across runs and environments.
 */
import { POINT_COUNT, BLACK } from './board.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const nextRand = mulberry32(0x9e3779b9);

function makeTable(len) {
  const arr = new Uint32Array(len);
  for (let i = 0; i < len; i++) arr[i] = nextRand();
  return arr;
}

/**
 * Random hash keys (high/low 32-bit halves) for stones, hands and side to move.
 * A fixed seed makes every hash reproducible between runs.
 */
export const Z_PIECE_HI = [null, makeTable(POINT_COUNT), makeTable(POINT_COUNT)];
/** Low halves of the stone keys. */
export const Z_PIECE_LO = [null, makeTable(POINT_COUNT), makeTable(POINT_COUNT)];
/** High halves of the in-hand keys. */
export const Z_HAND_HI = [null, makeTable(10), makeTable(10)];
/** Low halves of the in-hand keys. */
export const Z_HAND_LO = [null, makeTable(10), makeTable(10)];
/** High half of the side-to-move key. */
export const Z_TURN_HI = nextRand();
/** Low half of the side-to-move key. */
export const Z_TURN_LO = nextRand();

const SHIFT_21 = 2097152; // 2^21

/**
 * Combine two 32-bit Zobrist hashes into a single exact 53-bit integer key
 * (safe inside IEEE-754 double, zero string allocation).
 */
export const packHash = (hi, lo) => (hi >>> 0) * SHIFT_21 + (lo >>> 11);

/**
 * Compute full Zobrist hash pair [hi, lo] from scratch for a game state.
 * @param {object} s - Game state.
 * @returns {[number, number]} Unsigned 32-bit hash pair.
 */
export function computeZobrist(s) {
  let hi = 0;
  let lo = 0;
  const b = s.board;
  for (let p = 0; p < POINT_COUNT; p++) {
    const c = b[p];
    if (c !== 0) {
      hi ^= Z_PIECE_HI[c][p];
      lo ^= Z_PIECE_LO[c][p];
    }
  }
  hi ^= Z_HAND_HI[1][s.hand[1]] ^ Z_HAND_HI[2][s.hand[2]];
  lo ^= Z_HAND_LO[1][s.hand[1]] ^ Z_HAND_LO[2][s.hand[2]];
  if (s.turn === BLACK) {
    hi ^= Z_TURN_HI;
    lo ^= Z_TURN_LO;
  }
  return [hi >>> 0, lo >>> 0];
}
