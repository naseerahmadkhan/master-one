/**
 * Flat typed-array fixed-size Transposition Table (zero heap objects, zero GC).
 * Uses a power-of-two slot array with depth-preferred replacement, quiet-ply-aware
 * draw-state matching, and packed
 * 15-bit move encoding: (from + 1) | (to << 5) | ((remove + 1) << 10).
 */

export const TT_EMPTY = 0;
export const TT_EXACT = 1;
export const TT_LOWER = 2;
export const TT_UPPER = 3;

export function packMove(m) {
  if (!m) return -1;
  return (m.from + 1) | (m.to << 5) | ((m.remove + 1) << 10);
}

export function unpackMove(code) {
  if (code < 0) return null;
  return {
    from: (code & 31) - 1,
    to: (code >>> 5) & 31,
    remove: ((code >>> 10) & 31) - 1,
  };
}

export function samePackedMove(m, code) {
  return code >= 0 && packMove(m) === code;
}

export class TranspositionTable {
  /**
   * @param {number} [power=20] - Power of 2 slot count (default 2^20 = 1,048,576 entries).
   */
  constructor(power = 20) {
    this.size = 1 << power;
    this.mask = this.size - 1;
    this.keys = new Float64Array(this.size);
    this.depths = new Int8Array(this.size);
    // Quiet-ply count is part of search identity because draw proximity changes value.
    this.quiets = new Uint8Array(this.size);
    this.flags = new Uint8Array(this.size);
    this.scores = new Float32Array(this.size);
    this.moves = new Int32Array(this.size);
    this.moves.fill(-1);
    this.used = 0;
  }

  clear() {
    this.keys.fill(0);
    this.depths.fill(0);
    this.quiets.fill(0);
    this.flags.fill(TT_EMPTY);
    this.scores.fill(0);
    this.moves.fill(-1);
    this.used = 0;
  }

  /**
   * Probe by board hash and quiet-ply count. Quiet count is part of search identity
   * because two otherwise identical positions can have different draw horizons.
   */
  probe(key, quiet = 0) {
    const idx = key & this.mask;
    if (this.flags[idx] !== TT_EMPTY && this.keys[idx] === key && this.quiets[idx] === quiet) {
      return idx;
    }
    return -1;
  }

  /**
   * Store an entry for a specific quiet-ply state. A different quiet count is treated
   * as a collision, never as a reusable entry; depth-preferred replacement remains safe.
   */
  store(key, depth, score, flag, bestMove, quiet = 0) {
    const idx = key & this.mask;
    const prevFlag = this.flags[idx];
    const samePosition = prevFlag !== TT_EMPTY && this.keys[idx] === key && this.quiets[idx] === quiet;
    if (samePosition) {
      if (depth < this.depths[idx]) return;
    } else if (prevFlag !== TT_EMPTY && depth < this.depths[idx]) {
      return;
    } else if (prevFlag === TT_EMPTY) {
      this.used++;
    }
    this.keys[idx] = key;
    this.quiets[idx] = quiet;
    this.depths[idx] = depth;
    this.flags[idx] = flag;
    this.scores[idx] = score;
    this.moves[idx] = packMove(bestMove);
  }
}
