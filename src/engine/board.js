// Board geometry for Nine Men's Morris.
// 24 points on three nested squares ("rings"): 0 = outer, 1 = middle, 2 = inner.
// Inside a ring the 8 points run clockwise from the top-left corner:
//   0 TL, 1 T, 2 TR, 3 R, 4 BR, 5 B, 6 BL, 7 L
// Point index = ring * 8 + position.

export const EMPTY = 0;
/** Piece colours: 1 = White (moves first), 2 = Black. */
export const WHITE = 1;
/** Piece colour 2 (Black). */
export const BLACK = 2;
/** Number of board points (3 rings x 8). */
export const POINT_COUNT = 24;

/** The opposing colour. */
export const other = (color) => 3 - color;

const index = (ring, pos) => ring * 8 + pos;

/** ADJACENT[p] = the points a stone on p can slide to. */
export const ADJACENT = Array.from({ length: POINT_COUNT }, () => []);
for (let ring = 0; ring < 3; ring++) {
  for (let pos = 0; pos < 8; pos++) {
    const list = ADJACENT[index(ring, pos)];
    list.push(index(ring, (pos + 1) % 8), index(ring, (pos + 7) % 8));
    if (pos % 2 === 1) {
      if (ring > 0) list.push(index(ring - 1, pos));
      if (ring < 2) list.push(index(ring + 1, pos));
    }
  }
}

/** All 16 three-in-a-row lines (12 ring sides plus 4 spokes). */
export const MILLS = [];
for (let ring = 0; ring < 3; ring++) {
  for (let k = 0; k < 4; k++) {
    MILLS.push([index(ring, 2 * k), index(ring, 2 * k + 1), index(ring, (2 * k + 2) % 8)]);
  }
}
for (const pos of [1, 3, 5, 7]) {
  MILLS.push([index(0, pos), index(1, pos), index(2, pos)]);
}

/** MILLS_BY_POINT[p] = the mills that pass through point p. */
export const MILLS_BY_POINT = Array.from({ length: POINT_COUNT }, () => []);
MILLS.forEach((line) => line.forEach((p) => MILLS_BY_POINT[p].push(line)));

// Points with four neighbours (the middle ring's side midpoints).
export const JUNCTIONS = [9, 11, 13, 15];

// 16 exact board symmetries (Gasser 1996, Section 4.1):
// 4 rotations x 2 reflections x 2 ring swaps (outer ring 0 <-> inner ring 2).
export const SYMMETRIES = [];
/** Inverse permutation of each board symmetry (undoes SYMMETRIES). */
export const INV_SYMMETRIES = [];
for (let swap = 0; swap < 2; swap++) {
  for (let flip = 0; flip < 2; flip++) {
    for (let rot = 0; rot < 4; rot++) {
      const perm = new Array(POINT_COUNT);
      const inv = new Array(POINT_COUNT);
      for (let ring = 0; ring < 3; ring++) {
        const nr = swap ? 2 - ring : ring;
        for (let pos = 0; pos < 8; pos++) {
          const fp = flip ? (8 - pos) % 8 : pos;
          const np = (fp + rot * 2) % 8;
          const src = index(ring, pos);
          const dst = index(nr, np);
          perm[src] = dst;
          inv[dst] = src;
        }
      }
      SYMMETRIES.push(perm);
      INV_SYMMETRIES.push(inv);
    }
  }
}

// Normalised (0..1) screen position of every point, measured directly from
// the decompiled APK's brettsw.jpg (800x800) line centers.
const RING_MARGIN = [0.1088, 0.2281, 0.3531];
/** Drawing coordinates of each point, used by the board component. */
export const POINT_POSITIONS = [];
for (let ring = 0; ring < 3; ring++) {
  const lo = RING_MARGIN[ring];
  const hi = 1 - lo;
  const mid = 0.5;
  const layout = [
    [lo, lo], [mid, lo], [hi, lo], [hi, mid],
    [hi, hi], [mid, hi], [lo, hi], [lo, mid],
  ];
  layout.forEach(([x, y]) => POINT_POSITIONS.push({ x, y }));
}
export { RING_MARGIN };
