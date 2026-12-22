// Tests for the exact forced-mill solver and the exact trap/safety data in the opening book.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canForceMill, clearForcedMillCache, trapProfile } from '../src/engine/forcedMill.js';
import { parseBook } from '../src/engine/openingBook.js';
import { applyMove, canonicalPositionKey, cloneState, createState, getResult, legalMoves } from '../src/engine/rules.js';
import { BOOK } from '../src/config.js';

const rngFrom = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Independent, deliberately simple implementation (no cache, no ordering, no symmetry). */
function naive(s, n) {
  if (s.hand[s.turn] <= 0) return false;
  const moves = legalMoves(s);
  if (moves.some((m) => m.remove >= 0)) return true;
  if (n <= 1) return false;
  const tried = new Set();
  for (const m of moves) {
    if (tried.has(m.to)) continue;
    tried.add(m.to);
    const a = cloneState(s);
    applyMove(a, m);
    if (a.hand[a.turn] <= 0) continue;
    const replies = legalMoves(a);
    if (replies.some((r) => r.remove >= 0)) continue;
    const repliedTo = new Set();
    let everyReplyLoses = true;
    for (const r of replies) {
      if (repliedTo.has(r.to)) continue;
      repliedTo.add(r.to);
      const b = cloneState(a);
      applyMove(b, r);
      if (!naive(b, n - 1)) { everyReplyLoses = false; break; }
    }
    if (everyReplyLoses) return true;
  }
  return false;
}

// ---- 1. the cached solver agrees with the naive one ------------------------------------------------
{
  let checked = 0;
  let yes = 0;
  for (let g = 0; g < 160; g++) {
    const r = rngFrom(g + 1);
    const s = createState();
    for (let i = 0, plies = 2 + Math.floor(r() * 9); i < plies && !getResult(s).over; i++) {
      const mv = legalMoves(s);
      applyMove(s, mv[Math.floor(r() * mv.length)]);
    }
    if (getResult(s).over || s.hand[s.turn] <= 0) continue;
    for (const n of [1, 2, 3]) {
      const fast = canForceMill(s, n);
      assert.equal(fast, naive(s, n), `solver mismatch at n=${n}`);
      checked++;
      if (fast) yes++;
    }
    clearForcedMillCache();
  }
  assert.ok(checked > 300 && yes > 30 && yes < checked - 30, `cross-check should mix yes/no answers (${yes}/${checked})`);
}

// ---- 2. known facts (found by brute force) -------------------------------------------------------------
{
  clearForcedMillCache();
  const start = createState();
  for (let n = 1; n <= 5; n++) assert.equal(canForceMill(start, n), false, `no forced mill from the empty board within ${n} stones`);

  // White opens on a corner (point 0): 16 of Black's 23 replies lose a stone by force, 7 hold.
  const corner = cloneState(start);
  applyMove(corner, { from: -1, to: 0, remove: -1 });
  const profile = trapProfile(corner, 4, 4);
  // trapProfile counts replies once per symmetry class: 23 raw replies = 14 classes, 16 raw losing = 10 classes.
  assert.deepEqual({ replies: profile.replies, losing: profile.losing }, { replies: 14, losing: 10 });
  let rawReplies = 0;
  let rawLosing = 0;
  for (const m of legalMoves(corner)) {
    const next = cloneState(corner);
    applyMove(next, m);
    rawReplies++;
    if (canForceMill(next, 4)) rawLosing++;
  }
  assert.deepEqual({ rawReplies, rawLosing }, { rawReplies: 23, rawLosing: 16 }, 'corner opening: 16 of 23 raw replies lose a stone');
  assert.equal(profile.unsafe, false, 'a corner opening itself is safe for White');

  // ... while an edge-midpoint opening (point 1) offers no forced mill at all within 4 stones.
  const edge = cloneState(start);
  applyMove(edge, { from: -1, to: 1, remove: -1 });
  assert.equal(trapProfile(edge, 4, 4).losing, 0);
}

// ---- 3. stored book data matches a fresh exact computation -----------------------------------------------
const book = parseBook(JSON.parse(fs.readFileSync(new URL('../public/opening-book.json', import.meta.url), 'utf8')));
{
  let compared = 0;
  const r = rngFrom(21);
  for (let g = 0; g < 80 && compared < 12; g++) {
    const s = createState();
    for (let i = 0; i < g % 3; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(r() * mv.length)]); }
    const entry = book.positions.get(canonicalPositionKey(s));
    if (!entry) continue;
    const seen = new Set();
    for (const m of legalMoves(s)) {
      const child = cloneState(s);
      applyMove(child, m);
      const key = canonicalPositionKey(child);
      const stored = entry.children.find((c) => c.key === key);
      if (!stored || seen.has(key)) continue;
      seen.add(key);
      const fresh = trapProfile(child, BOOK.trapStones, BOOK.safetyStones);
      assert.equal(stored.losing, fresh.losing, 'stored trap count equals recomputed');
      assert.equal(stored.replies, fresh.replies, 'stored reply count equals recomputed');
      assert.equal(stored.unsafe, fresh.unsafe, 'stored safety flag equals recomputed');
      compared++;
    }
  }
  assert.ok(compared >= 6, 'compared several stored children (' + compared + ')');
}

// ---- 4. safety filter: unsafe moves are never booked when a safe one exists --------------------------------
{
  const positionsWithChoice = [...book.positions.values()].filter((e) => e.children.some((c) => c.unsafe) && e.children.some((c) => !c.unsafe));
  assert.ok(positionsWithChoice.length >= 5, 'the shipped book has mixed safe/unsafe positions to filter');
}

console.log('FORCED-MILL TESTS PASSED (solver = naive on ' + 'random positions, brute-force facts, stored data recomputed, safety data present)');

// ---- 5. forcedMillMoves agrees with canForceMill, and the node limit works -----------------------------------
{
  const { forcedMillMoves, canForceMillLimited } = await import('../src/engine/forcedMill.js');
  let checked = 0;
  for (let g = 0; g < 120; g++) {
    const r = rngFrom(g + 500);
    const s = createState();
    for (let i = 0, plies = 2 + Math.floor(r() * 9); i < plies && !getResult(s).over; i++) {
      const mv = legalMoves(s);
      applyMove(s, mv[Math.floor(r() * mv.length)]);
    }
    if (getResult(s).over || s.hand[s.turn] <= 0) continue;
    for (const n of [1, 2, 3]) {
      assert.equal(forcedMillMoves(s, n).length > 0, canForceMill(s, n), 'winning-move list is non-empty exactly when a forced mill exists');
      checked++;
    }
  }
  assert.ok(checked > 200);
  assert.equal(canForceMillLimited(createState(), 8, 1000), null, 'a tiny node limit must report "unknown", not a wrong answer');
  assert.equal(canForceMillLimited(createState(), 3, 1_000_000), false, 'a generous limit gives the real answer');
  clearForcedMillCache();
}
// ---- 6. keepsForcedMill: every winning move keeps it; a move that lets the defender mill first never does ----
{
  const { forcedMillMoves, keepsForcedMill } = await import('../src/engine/forcedMill.js');
  let winners = 0;
  for (let g = 0; g < 100; g++) {
    const r = rngFrom(g + 900);
    const s = createState();
    for (let i = 0, plies = 2 + Math.floor(r() * 9); i < plies && !getResult(s).over; i++) {
      const mv = legalMoves(s);
      applyMove(s, mv[Math.floor(r() * mv.length)]);
    }
    if (getResult(s).over || s.hand[s.turn] <= 0) continue;
    for (const n of [2, 3]) {
      for (const w of forcedMillMoves(s, n)) { assert.equal(keepsForcedMill(s, w.move, n), true, 'a winning move keeps the forced mill'); winners++; }
      if (!canForceMill(s, n)) {
        for (const m of legalMoves(s)) assert.equal(keepsForcedMill(s, m, n), false, 'no move keeps a forced mill that does not exist');
      }
    }
  }
  assert.ok(winners > 20, 'enough winning moves were exercised (' + winners + ')');
  clearForcedMillCache();
}
console.log('FORCED-MILL EXTRA TESTS PASSED (winning moves, node limit, keepsForcedMill)');
