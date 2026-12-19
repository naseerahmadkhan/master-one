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
import { ULTRA, ULTRA_PROFILES, TABLEBASE, SEARCH, EVAL } from '../src/config.js';
import { nextStreak, nodesAfterGame } from '../src/engine/rating.js';
import { getResult, totalPieces, cloneState, syncMasks } from '../src/engine/rules.js';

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
tt.store(123456789, 5, 42.5, TT_EXACT, pm);
const idx = tt.probe(123456789);
assert.ok(idx >= 0 && tt.depths[idx] === 5 && tt.scores[idx] === 42.5 && tt.flags[idx] === TT_EXACT, 'TT probe mismatch');
tt.clear();
assert.equal(tt.probe(123456789), -1, 'TT clear should empty table');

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

// 9. Evaluation is symmetric on RANDOM positions (regression: fork test used to depend on MILLS scan order).
{
  let seed = 12345;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let checked = 0;
  for (let game = 0; game < 120; game++) {
    const g = createState();
    for (let ply = 0; ply < 80 && !getResult(g).over; ply++) {
      const mv = legalMoves(g);
      applyMove(g, mv[Math.floor(rand() * mv.length)]);
      if (ply % 3 || totalPieces(g, WHITE) < 3 || totalPieces(g, BLACK) < 3) continue;
      const base = evaluate(g, EVAL);
      for (let swap = 0; swap < 2; swap++) {
        for (let sym = 0; sym < SYMMETRIES.length; sym++) {
          assert.equal(evaluate(applySym(g, sym, Boolean(swap)), EVAL), base, `random eval asymmetry swap=${swap} sym=${sym}`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 5000, 'symmetry sweep should cover thousands of positions');
}

// 10. Tablebase is internally consistent: win in n -> some move reaches loss in n-1, loss in n -> every move
//     reaches a win and the best defence lasts n-1, draw -> no move loses and none wins.
{
  const dtmOf = (st) => lookupTablebase(tb, st).dtm;
  let seed = 99;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let checked = 0;
  while (checked < 400) {
    const st = createState();
    st.hand = [0, 0, 0];
    st.onBoard = [0, 3, 3];
    st.turn = WHITE;
    const pts = [...Array(24).keys()].sort(() => rand() - 0.5).slice(0, 6);
    pts.forEach((p, i) => (st.board[p] = i < 3 ? WHITE : BLACK));
    syncMasks(st);
    const d = dtmOf(st);
    const results = [];
    for (const m of legalMoves(st)) {
      if (m.remove >= 0) { results.push('mill'); continue; }
      const c = cloneState(st);
      applyMove(c, m);
      results.push(dtmOf(c));
    }
    if (d === 1) assert.ok(results.includes('mill'), 'win in 1 needs a mill move');
    else if (d > 1) assert.equal(Math.max(...results.filter((x) => x !== 'mill' && x < 0)), -(d - 1), 'fastest win in n needs a loss-in-(n-1) child');
    else if (d < 0) {
      assert.ok(results.every((x) => x !== 'mill' && x > 0), 'every move of a lost position reaches a win for the opponent');
      assert.equal(Math.max(...results), -d - 1, 'longest defence is n-1');
    } else {
      assert.ok(results.every((x) => x !== 'mill' && x >= 0), 'draw: no mill and no move that loses the opponent');
      assert.ok(results.includes(0), 'draw: some move keeps the draw');
    }
    checked++;
  }
}

// 11. Tablebase scores that cannot finish inside the 50-ply quiet limit are draws.
{
  const near = createState();
  near.hand = [0, 0, 0];
  near.onBoard = [0, 3, 3];
  [0, 8, 16].forEach((p) => (near.board[p] = WHITE));
  [3, 12, 21].forEach((p) => (near.board[p] = BLACK));
  syncMasks(near);
  [near.zHi, near.zLo] = computeZobrist(near);
  const exact = lookupTablebase(tb, near).dtm;
  assert.notEqual(exact, 0, 'fixture should be a decisive position');
  near.quiet = 49;
  const late = findBestMove(near, { maxNodes: 1000, tablebase: tb, variety: false });
  assert.ok(Math.abs(late.score) < 29000 || Math.abs(exact) === 1, 'a win that cannot finish before the quiet-move draw must not be scored as a win');
}

// 12. Adaptation: streaks accelerate, draws reset, bounds hold, Ultra is never reached.
{
  let st = 0;
  let n = 3000;
  for (let i = 0; i < 5; i++) { st = nextStreak(st, 'userWin'); n = nodesAfterGame(n, 'userWin', st); }
  assert.equal(n, 200000, 'five straight wins from Intermediate should reach the Master cap');
  assert.equal(nextStreak(3, 'draw'), 0, 'a draw resets the streak');
  assert.ok(nodesAfterGame(3000, 'userWin', 1) > 3000 && nodesAfterGame(3000, 'engineWin', -1) < 3000);
  assert.equal(nodesAfterGame(10, 'engineWin', -5), 10, 'budget never drops below the minimum');
}

// 13. Late-move reductions stay off (they made scores depend on table contents).
assert.equal(SEARCH.lateMoveReductions, false);

console.log('ALL ENGINE TESTS PASSED (tb3v3 exact DTM, flat TT, bitboard, Zobrist O(1), symmetry 32x, ring-swap eval, undo, Ultra guard, hinge, 3v3 win, random eval symmetry, tablebase consistency, quiet-rule guard, adaptive streaks, LMR off)');
