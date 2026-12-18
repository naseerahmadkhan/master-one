import assert from 'node:assert/strict';
import { createState, legalMoves, applyMove, undoMove, canonicalPosition, canonicalPositionKey } from '../src/engine/rules.js';
import { evaluate } from '../src/engine/evaluate.js';
import { findBestMove } from '../src/engine/search.js';
import { nearestLevelIndex, clampNodes } from '../src/engine/rating.js';
import { SYMMETRIES, WHITE, BLACK, EMPTY, POINT_COUNT } from '../src/engine/board.js';
import { ULTRA, ULTRA_PROFILES, TABLEBASE } from '../src/config.js';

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

// 1. Tablebase is disabled by default so corrupted f3v3.64b cannot hurt 3v3 play.
assert.equal(TABLEBASE.enabled, false, 'TABLEBASE.enabled should default to false');

// 2. Adaptive play never auto-promotes into Ultra.
assert.equal(nearestLevelIndex(200000), 2, 'Master budget should stay on Master');
assert.equal(nearestLevelIndex(750000), 2, 'High adaptive budget should never auto-select Ultra');
assert.equal(clampNodes(500000), 200000, 'Adaptive clamp must cap at Master');
assert.equal(ULTRA.levelIndex, 3);

// 3. All 32 symmetries produce identical canonical keys AND exact evaluate() scores (incl. ring swap).
const s = createState();
s.hand = [0, 0, 0];
s.onBoard = [0, 6, 5];
s.turn = WHITE;
[0, 2, 4, 9, 11, 16].forEach((p) => (s.board[p] = WHITE));
[1, 5, 13, 18, 22].forEach((p) => (s.board[p] = BLACK));

const baseKey = canonicalPositionKey(s);
const baseEval = evaluate(s, ULTRA_PROFILES[0].weights);
for (let doSwap = 0; doSwap < 2; doSwap++) {
  for (let sym = 0; sym < SYMMETRIES.length; sym++) {
    const t = applySym(s, sym, Boolean(doSwap));
    assert.equal(canonicalPosition(t).key, baseKey, `key mismatch swap=${doSwap} sym=${sym}`);
    assert.equal(evaluate(t, ULTRA_PROFILES[0].weights), baseEval, `eval mismatch swap=${doSwap} sym=${sym}`);
  }
}

// 4. Undo round-trip preserves exact board state across all legal moves.
const snap = JSON.stringify(s);
for (const m of legalMoves(s)) {
  const undo = applyMove(s, m);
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
assert.ok(evaluate(sHinge, ULTRA_PROFILES[0].weights) > 200, 'Expected strong double-mill hinge score');

// 6. Forced 3v3 1-ply win is found cleanly without tablebase interference.
const s3v3 = createState();
s3v3.hand = [0, 0, 0];
s3v3.onBoard = [0, 3, 3];
s3v3.turn = WHITE;
[0, 1, 9].forEach((p) => (s3v3.board[p] = WHITE));
[4, 13, 22].forEach((p) => (s3v3.board[p] = BLACK));
const r3 = findBestMove(s3v3, { maxNodes: 20000, ultra: true, variety: false });
assert.ok(r3 && r3.move.remove >= 0 && r3.score > 29000, 'Expected forced 3v3 winning capture');

console.log('ALL ENGINE TESTS PASSED (symmetry 32x, ring-swap eval, undo, Ultra guard, hinge, 3v3 win)');
