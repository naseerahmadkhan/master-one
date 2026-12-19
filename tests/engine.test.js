import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createState, legalMoves, applyMove, undoMove, canonicalPosition, canonicalPositionKey } from '../src/engine/rules.js';
import { computeZobrist, packHash } from '../src/engine/zobrist.js';
import { TranspositionTable, TT_EXACT, packMove, unpackMove } from '../src/engine/tt.js';
import { evaluate } from '../src/engine/evaluate.js';
import { findBestMove } from '../src/engine/search.js';
import { nearestLevelIndex, clampNodes } from '../src/engine/rating.js';
import { SYMMETRIES, WHITE, BLACK, EMPTY, POINT_COUNT } from '../src/engine/board.js';
import { parseTablebase, lookupTablebase } from '../src/engine/tablebase.js';
import { EVAL, ULTRA, ULTRA_PROFILES, TABLEBASE } from '../src/config.js';

function swapColors(s) {
  return {
    board: s.board.map((c) => (c === 0 ? 0 : 3 - c)),
    hand: [0, s.hand[2], s.hand[1]],
    onBoard: [0, s.onBoard[2], s.onBoard[1]],
    turn: 3 - s.turn,
    quiet: s.quiet,
  };
}

function applySym(s, sym, doSwap) {
  const src = doSwap ? swapColors(s) : s;
  const perm = SYMMETRIES[sym];
  const board = new Array(POINT_COUNT).fill(EMPTY);
  for (let i = 0; i < POINT_COUNT; i++) board[perm[i]] = src.board[i];
  return { board, hand: src.hand.slice(), onBoard: src.onBoard.slice(), turn: src.turn, quiet: src.quiet };
}

// 1. Verified exact 3v3 retrograde tablebase is enabled and intact.
assert.equal(TABLEBASE.enabled, true, 'TABLEBASE.enabled should default to true');
const tbRaw = fs.readFileSync(new URL('../public/tb3v3.bin', import.meta.url));
const tb = parseTablebase(tbRaw.buffer.slice(tbRaw.byteOffset, tbRaw.byteOffset + tbRaw.byteLength));
assert.equal(tb.count, 103154, 'Expected 103,154 canonical entries in tb3v3.bin');

// 2. Adaptive play never auto-promotes into Ultra.
assert.equal(nearestLevelIndex(200000), 2, 'Master budget should stay on Master');
assert.equal(nearestLevelIndex(2000000), 2, 'High adaptive budget should never auto-select Ultra');
assert.equal(clampNodes(500000), 200000, 'Adaptive clamp must cap at Master');
assert.equal(ULTRA.levelIndex, 3);

// 3. All 32 symmetries produce identical canonical keys AND exact evaluate() scores (incl. ring swap).
const s = createState();
s.hand = [0, 0, 0];
s.onBoard = [0, 6, 5];
s.turn = WHITE;
[0, 2, 4, 9, 11, 16].forEach((p) => (s.board[p] = WHITE));
[1, 5, 13, 18, 22].forEach((p) => (s.board[p] = BLACK));
[s.zHi, s.zLo] = computeZobrist(s);

const baseKey = canonicalPositionKey(s);
const baseEval = evaluate(s, ULTRA_PROFILES[0].weights);
for (let doSwap = 0; doSwap < 2; doSwap++) {
  for (let sym = 0; sym < SYMMETRIES.length; sym++) {
    const t = applySym(s, sym, Boolean(doSwap));
    assert.equal(canonicalPosition(t).key, baseKey, `key mismatch swap=${doSwap} sym=${sym}`);
    assert.equal(evaluate(t, ULTRA_PROFILES[0].weights), baseEval, `eval mismatch swap=${doSwap} sym=${sym}`);
  }
}

// 4. Incremental Zobrist hash matches full recomputation after every move & undo.
const sZ = createState();
for (const m of legalMoves(sZ)) {
  const undo = applyMove(sZ, m);
  const [hi, lo] = computeZobrist(sZ);
  assert.equal(sZ.zHi, hi, 'zHi mismatch after applyMove');
  assert.equal(sZ.zLo, lo, 'zLo mismatch after applyMove');
  undoMove(sZ, undo);
  const [uhi, ulo] = computeZobrist(sZ);
  assert.equal(sZ.zHi, uhi, 'zHi mismatch after undoMove');
  assert.equal(sZ.zLo, ulo, 'zLo mismatch after undoMove');
}
const snap = JSON.stringify(s);
for (const m of legalMoves(s)) {
  const undo = applyMove(s, m);
  const [hi, lo] = computeZobrist(s);
  assert.equal(packHash(s.zHi, s.zLo), packHash(hi, lo), 'midgame Zobrist mismatch');
  undoMove(s, undo);
  assert.equal(JSON.stringify(s), snap, `undo mismatch on ${JSON.stringify(m)}`);
}

// 5. Midgame sliding double-mill hinge is strongly rewarded.
const sHinge = createState();
sHinge.hand = [0, 0, 0];
sHinge.onBoard = [0, 5, 5];
sHinge.turn = WHITE;
[0, 1, 2, 8, 10].forEach((p) => (sHinge.board[p] = WHITE));
[4, 5, 6, 18, 20].forEach((p) => (sHinge.board[p] = BLACK));
[sHinge.zHi, sHinge.zLo] = computeZobrist(sHinge);
assert.ok(evaluate(sHinge, ULTRA_PROFILES[0].weights) > 200, 'Expected strong double-mill hinge score');

// 6. Forced 3v3 1-ply win is found cleanly.
const s3v3 = createState();
s3v3.hand = [0, 0, 0];
s3v3.onBoard = [0, 3, 3];
s3v3.turn = WHITE;
[0, 1, 9].forEach((p) => (s3v3.board[p] = WHITE));
[4, 13, 22].forEach((p) => (s3v3.board[p] = BLACK));
[s3v3.zHi, s3v3.zLo] = computeZobrist(s3v3);
assert.equal(lookupTablebase(tb, s3v3).dtm, 1, 'Expected exact DTM=1 win in 3v3');
const r3 = findBestMove(s3v3, { maxNodes: 20000, tablebase: tb, ultra: true, variety: false });
assert.ok(r3 && r3.move.remove >= 0 && r3.score > 29000, 'Expected forced 3v3 winning capture');



// 7. Flat typed-array TranspositionTable & packed move round-trip.
const tt = new TranspositionTable(10);
const pm = { from: 4, to: 11, remove: 22 };
assert.deepEqual(unpackMove(packMove(pm)), pm, 'packMove/unpackMove mismatch');
tt.store(123456789, 5, 42.5, TT_EXACT, pm, 7);
const idx = tt.probe(123456789, 7);
assert.ok(idx >= 0 && tt.depths[idx] === 5 && tt.scores[idx] === 42.5 && tt.flags[idx] === TT_EXACT, 'TT probe mismatch');
assert.equal(tt.probe(123456789, 8), -1, 'TT must not reuse a position across different quiet-ply draw horizons');
tt.store(123456789, 6, 12, TT_EXACT, pm, 8);
assert.equal(tt.probe(123456789, 7), -1, 'TT replacement must not alias a different quiet-ply state');
assert.ok(tt.probe(123456789, 8) >= 0, 'TT should find the matching quiet-ply state');
tt.clear();
assert.equal(tt.probe(123456789, 8), -1, 'TT clear should empty table');

// 8. Incremental 24-bit bitboard masks match board after applyMove & undoMove.
const sB = createState();
for (const m of legalMoves(sB)) {
  const u = applyMove(sB, m);
  let wm = 0, bm = 0;
  for (let p = 0; p < 24; p++) {
    if (sB.board[p] === WHITE) wm |= 1 << p;
    else if (sB.board[p] === BLACK) bm |= 1 << p;
  }
  assert.equal(sB.wMask, wm, 'wMask mismatch after applyMove');
  assert.equal(sB.bMask, bm, 'bMask mismatch after applyMove');
  undoMove(sB, u);
  assert.equal(sB.wMask, 0, 'wMask mismatch after undoMove');
  assert.equal(sB.bMask, 0, 'bMask mismatch after undoMove');
}


// 9. Exact 16-way spatial symmetry check across 2,000 random sliding positions.
let rng = 0xdeadbeef;
const nextR = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
for (let i = 0; i < 2000; i++) {
  const st = createState();
  st.hand = [0, 0, 0];
  const nw = 4 + Math.floor(nextR() * 4);
  const nb = 4 + Math.floor(nextR() * 4);
  st.onBoard = [0, nw, nb];
  st.turn = i % 2 === 0 ? WHITE : BLACK;
  const pts = [];
  while (pts.length < nw + nb) {
    const p = Math.floor(nextR() * 24);
    if (!pts.includes(p)) pts.push(p);
  }
  for (let j = 0; j < nw; j++) st.board[pts[j]] = WHITE;
  for (let j = nw; j < nw + nb; j++) st.board[pts[j]] = BLACK;
  const bSc = evaluate(st, EVAL);
  for (let sym = 1; sym < SYMMETRIES.length; sym++) {
    const perm = SYMMETRIES[sym];
    const b2 = new Array(POINT_COUNT).fill(EMPTY);
    for (let k = 0; k < POINT_COUNT; k++) b2[perm[k]] = st.board[k];
    assert.equal(evaluate({ ...st, board: b2 }, EVAL), bSc, `eval asymmetry on sample ${i} sym ${sym}`);
  }
}

console.log('ALL ENGINE TESTS PASSED (tb3v3 exact DTM, flat TT, bitboard, Zobrist O(1), symmetry 32x, ring-swap eval, undo, Ultra guard, hinge, 3v3 win)');
