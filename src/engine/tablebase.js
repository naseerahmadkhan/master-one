// Decoder and lookup for the original APK's 3-vs-3 endgame tablebase (assets/f3v3.64b).
// Format (from decompiled e.smali):
//   Java ObjectInputStream (magic 0xACED0005) containing TC_BLOCKDATA (0x77, uint8 len)
//   and TC_BLOCKDATALONG (0x7A, uint32 len) chunks of 8-byte big-endian int64 records:
//     bits  0..23 : lo 24-bit piece mask (APK indexing: clockwise from top midpoint)
//     bits 24..47 : hi 24-bit piece mask
//     bit      48 : turn/normalization flag (0 in f3v3.64b)
//     bits 49..53 : depth - 1 (5 bits)
//     bits 54..63 : signed 10-bit score (scaled << 5)
//
// Upgraded with:
//   - Numeric 48-bit Map keys (hi * 2^24 + lo, exact in IEEE-754 double) — zero string allocs
//   - 16-way spatial symmetry lookup (6x more hits from the 4,422 entries)
import { SYMMETRIES, other } from './board.js';

const SHIFT_24 = 16777216; // 2^24

// React board index (ring * 8 + pos, starting at TL) -> APK index (starting at T).
const REACT_TO_APK = Array.from({ length: 24 }, (_, i) => {
  const ring = Math.floor(i / 8);
  const pos = i % 8;
  return ring * 8 + ((pos + 7) % 8);
});

// Precompute 16 spatial symmetry maps directly into APK bit positions (0..23).
const APK_SYM_BITS = SYMMETRIES.map((perm) =>
  perm.map((dst) => 1 << REACT_TO_APK[dst])
);

export function parseTablebase(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const len = view.byteLength;
  const table = new Map();
  if (len < 6) return table;
  if (view.getUint32(0, false) !== 0xaced0005) return table;

  let pos = 4;
  const chunks = [];
  let total = 0;

  while (pos < len) {
    const tc = view.getUint8(pos++);
    let chunkLen = 0;
    if (tc === 0x77) {
      if (pos >= len) break;
      chunkLen = view.getUint8(pos++);
    } else if (tc === 0x7a) {
      if (pos + 4 > len) break;
      chunkLen = view.getUint32(pos, false);
      pos += 4;
    } else {
      break;
    }
    if (pos + chunkLen > len) break;
    chunks.push(new Uint8Array(arrayBuffer, pos, chunkLen));
    total += chunkLen;
    pos += chunkLen;
  }

  const payload = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    payload.set(c, offset);
    offset += c.byteLength;
  }

  const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  for (let i = 0; i + 8 <= payload.byteLength; i += 8) {
    const hi32 = dv.getUint32(i, false);
    const lo32 = dv.getUint32(i + 4, false);
    // bits 0..23
    const loMask = lo32 & 0xffffff;
    // bits 24..47 -> top 8 bits of lo32 + bottom 16 bits of hi32
    const hiMask = ((lo32 >>> 24) | ((hi32 & 0xffff) << 8)) >>> 0;
    // bits 49..53 -> (hi32 >>> 17) & 0x1f
    const depth = ((hi32 >>> 17) & 0x1f) + 1;
    // bits 54..63 -> top 10 bits of hi32 (signed 10-bit)
    let rawScore = (hi32 >>> 22) & 0x3ff;
    if (rawScore >= 512) rawScore -= 1024;
    const score = rawScore << 5;

    table.set(hiMask * SHIFT_24 + loMask, { score, depth });
  }
  return table;
}

export async function loadTablebase(url = '/f3v3.64b') {
  try {
    const res = await fetch(url);
    if (!res.ok) return new Map();
    const buf = await res.arrayBuffer();
    return parseTablebase(buf);
  } catch {
    return new Map();
  }
}

export function is3v3Endgame(s) {
  return s.hand[1] === 0 && s.hand[2] === 0 && s.onBoard[1] === 3 && s.onBoard[2] === 3;
}

export function lookupTablebase(tablebase, s) {
  if (!tablebase || tablebase.size === 0 || !is3v3Endgame(s)) return null;
  const me = s.turn;
  const opp = other(me);
  const b = s.board;
  // Collect exact 6 occupied squares so symmetry checks loop 6 times instead of 24.
  const myPts = [];
  const oppPts = [];
  for (let i = 0; i < 24; i++) {
    const v = b[i];
    if (v === me) myPts.push(i);
    else if (v === opp) oppPts.push(i);
  }
  for (let sym = 0; sym < 16; sym++) {
    const bits = APK_SYM_BITS[sym];
    const myMask = bits[myPts[0]] | bits[myPts[1]] | bits[myPts[2]];
    const oppMask = bits[oppPts[0]] | bits[oppPts[1]] | bits[oppPts[2]];
    const hit = tablebase.get(myMask * SHIFT_24 + oppMask);
    if (hit) return hit;
  }
  return null;
}
