/**
 * Flat typed-array fixed-size Transposition Table (zero heap objects, zero GC).
 * Uses a power-of-two slot array with depth-preferred replacement and packed
 * 15-bit move encoding: (from + 1) | (to << 5) | ((remove + 1) << 10).
 */

export const TT_EMPTY = 0;
/** Stored score is exact. */
export const TT_EXACT = 1;
/** Stored score is a lower bound (a cutoff happened). */
export const TT_LOWER = 2;
/** Stored score is an upper bound (no move beat alpha). */
export const TT_UPPER = 3;

/** Pack a move into one integer so it fits a typed array. */
export function packMove(m) {
  if (!m) return -1;
  return (m.from + 1) | (m.to << 5) | ((m.remove + 1) << 10);
}

/** Inverse of packMove. */
export function unpackMove(code) {
  if (code < 0) return null;
  return {
    from: (code & 31) - 1,
    to: (code >>> 5) & 31,
    remove: ((code >>> 10) & 31) - 1,
  };
}

/** True when a packed code stands for the given move. */
export function samePackedMove(m, code) {
  return code >= 0 && packMove(m) === code;
}

/** Flat typed-array transposition table with depth-preferred replacement; one table is reused across a game's searches. */
export class TranspositionTable {
  /**
   * @param {number} [power=20] - Power of 2 slot count (default 2^20 = 1,048,576 entries).
   */
  constructor(power = 20) {
    this.size = 1 << power;
    this.mask = this.size - 1;
    this.keys = new Float64Array(this.size);
    this.depths = new Int8Array(this.size);
    this.flags = new Uint8Array(this.size);
    this.scores = new Float32Array(this.size);
    this.moves = new Int32Array(this.size);
    this.moves.fill(-1);
    this.used = 0;
    this.ages = new Uint8Array(this.size); // search generation that wrote each slot
    this.generation = 0;
  }

  /** Call at the start of a search to let it replace entries left over from earlier searches. */
  newSearch() {
    this.generation = (this.generation + 1) & 255;
  }

  clear() {
    this.ages.fill(0);
    this.generation = 0;
    this.keys.fill(0);
    this.depths.fill(0);
    this.flags.fill(TT_EMPTY);
    this.scores.fill(0);
    this.moves.fill(-1);
    this.used = 0;
  }

  /**
   * Probe slot for `key`. Returns slot index if hit, or -1 on miss.
   */
  probe(key) {
    const idx = key & this.mask;
    if (this.flags[idx] !== TT_EMPTY && this.keys[idx] === key) {
      return idx;
    }
    return -1;
  }

  /**
   * Store entry with depth-preferred replacement (always overwrite empty or same-key slots
   * when new depth >= existing depth; overwrite collision when new depth >= existing depth).
   */
  store(key, depth, score, flag, bestMove) {
    const idx = key & this.mask;
    const prevFlag = this.flags[idx];
    if (prevFlag !== TT_EMPTY && this.keys[idx] === key) {
      if (depth < this.depths[idx]) return;
    } else if (prevFlag !== TT_EMPTY && depth < this.depths[idx] && this.ages[idx] === this.generation) {
      return;
    } else if (prevFlag === TT_EMPTY) {
      this.used++;
    }
    this.keys[idx] = key;
    this.ages[idx] = this.generation;
    this.depths[idx] = depth;
    this.flags[idx] = flag;
    this.scores[idx] = score;
    this.moves[idx] = packMove(bestMove);
  }
}
