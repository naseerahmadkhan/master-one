// Tests for "learn from a loss": mistake analysis, correction storage and their effect on search.
import assert from 'node:assert/strict';
import { analyzeEngineMoves, judgeMove } from '../src/engine/analysis.js';
import { findBestMove } from '../src/engine/search.js';
import { applyMove, canonicalPositionKey, cloneState, createState, getResult, legalMoves } from '../src/engine/rules.js';
import { applyCorrections, applyVariationLearning } from '../src/storage/learning.js';

const rngFrom = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const childKey = (state, move) => { const c = cloneState(state); applyMove(c, move); return canonicalPositionKey(c); };
const BEGINNER = { maxNodes: 10, maxMs: 2000, variety: true, varietyMargin: 2 };

// ---- 1. storage rules -------------------------------------------------------------------
{
  const store = new Map();
  assert.equal(applyCorrections(store, [{ key: 'A', bias: -300 }]), true);
  assert.equal(store.get('A').correction, true);
  // a later, weaker avoid must not weaken it; a prefer must not override an avoid
  applyCorrections(store, [{ key: 'A', bias: -150 }]);
  assert.equal(store.get('A').bias, -300, 'stronger avoid is kept');
  applyCorrections(store, [{ key: 'A', bias: 60 }]);
  assert.equal(store.get('A').bias, -300, 'prefer cannot cancel an avoid');
  // ordinary win/loss learning must leave a correction untouched
  applyVariationLearning(store, ['A'], 'engineWin');
  assert.equal(store.get('A').bias, -300, 'win/loss nudging must not dilute a correction');
  assert.equal(applyCorrections(store, [{ key: '', bias: 5 }, { key: 'B', bias: NaN }]), false, 'junk is ignored');
}

// ---- 2. find real engine blunders: positions where the weak engine plays a clearly bad move ---
const blunders = [];
{
  const rand = rngFrom(2024);
  for (let g = 0; g < 400 && blunders.length < 3; g++) {
    const s = createState();
    const plies = 6 + Math.floor(rand() * 40);
    for (let i = 0; i < plies && !getResult(s).over; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(rand() * mv.length)]); }
    if (getResult(s).over) continue;
    const pre = cloneState(s);
    const played = findBestMove(pre, { ...BEGINNER, random: rngFrom(g + 1) });
    if (played.forced) continue;
    const verdict = judgeMove(pre, played.move, { nodes: 20000, maxMs: 4000, tablebase: null });
    if (!verdict.same && verdict.drop >= 150 && verdict.bestScore > -29000) blunders.push({ pre, move: played.move, seed: g + 1 });
  }
  assert.ok(blunders.length >= 2, 'the Beginner engine should make findable blunders (found ' + blunders.length + ')');
}

// ---- 3. analysis flags each blunder and stores an AVOID for exactly the move that was played ---
const small = { nodes: 20000, confirmNodes: 40000, maxMs: 4000, window: 8, threshold: 80, tablebase: null };
const learned = new Map();
for (const b of blunders) {
  const out = analyzeEngineMoves([{ state: b.pre, move: b.move }], small);
  assert.ok(out.mistakes.length === 1, 'blunder must be recognised as a mistake');
  const avoid = out.corrections.find((c) => c.kind === 'avoid');
  assert.ok(avoid && avoid.bias <= -120 && avoid.bias >= -600, 'avoid penalty within configured range');
  assert.equal(avoid.key, childKey(b.pre, b.move), 'avoid key = canonical position after the played move');
  b.avoidKey = avoid.key;
  applyCorrections(learned, out.corrections);
}

// ---- 4. with the corrections loaded, the same engine no longer repeats the blunder ----------
{
  let before = 0;
  let after = 0;
  let trials = 0;
  for (const b of blunders) {
    for (let seed = 1; seed <= 12; seed++) {
      trials++;
      const base = findBestMove(b.pre, { ...BEGINNER, random: rngFrom(seed) });
      const fixed = findBestMove(b.pre, { ...BEGINNER, variations: learned, random: rngFrom(seed) });
      if (childKey(b.pre, base.move) === b.avoidKey) before++;
      if (childKey(b.pre, fixed.move) === b.avoidKey) after++;
    }
  }
  assert.ok(before > 0, 'sanity: without learning the blunder is actually repeated sometimes');
  assert.equal(after, 0, `learned engine repeated the blunder ${after}/${trials} times (was ${before}/${trials})`);
}

// ---- 5. corrections are local: other positions are unaffected --------------------------------
{
  const rand = rngFrom(77);
  const s = createState();
  for (let i = 0; i < 12; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(rand() * mv.length)]); }
  for (let seed = 1; seed <= 5; seed++) {
    const a = findBestMove(s, { ...BEGINNER, random: rngFrom(seed) });
    const b = findBestMove(s, { ...BEGINNER, variations: learned, random: rngFrom(seed) });
    assert.deepEqual(a.move, b.move, 'unrelated position must be played identically');
  }
}

// ---- 6. a GOOD move is never "corrected" -----------------------------------------------------
{
  const b = blunders[0];
  const best = findBestMove(b.pre, { maxNodes: 40000, maxMs: 4000, variety: false });
  const out = analyzeEngineMoves([{ state: b.pre, move: best.move }], small);
  assert.equal(out.corrections.length, 0, 'the best move must not produce corrections');
}

console.log(`LEARNING TESTS PASSED (storage rules, ${blunders.length} real blunders found, flagged, avoided, local, no false positives)`);
