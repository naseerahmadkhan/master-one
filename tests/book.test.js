// Tests for the opening book: coverage, quality, learned line weights and safe fallbacks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseBook, lineFactor } from '../src/engine/openingBook.js';
import { findBestMove } from '../src/engine/search.js';
import { judgeMove } from '../src/engine/analysis.js';
import { applyMove, canonicalPositionKey, cloneState, createState, getResult, legalMoves, sameMove } from '../src/engine/rules.js';
import { recordBookResult } from '../src/storage/learning.js';
import { BOOK } from '../src/config.js';

// mulberry32: unlike a plain LCG, neighbouring seeds (1, 2, 3, ...) give unrelated first values.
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
const book = parseBook(JSON.parse(fs.readFileSync(new URL('../public/opening-book.json', import.meta.url), 'utf8')));
assert.ok(book.size >= 100, 'shipped book has positions: ' + book.size);
const childKeyOf = (state, move) => { const c = cloneState(state); applyMove(c, move); return canonicalPositionKey(c); };
const ASK = { ultra: true, variety: true, maxNodes: 2000 };

// ---- 1. pure maths ---------------------------------------------------------------------------------
assert.equal(lineFactor(undefined), 1);
assert.ok(lineFactor({ l: 2 }) < lineFactor({}) && lineFactor({ w: 2 }) > lineFactor({}), 'losses lower, wins raise a line');
assert.equal(lineFactor({ l: 1 }), 1 / 3);

// ---- 2. coverage: the engine's first two moves are always answered from the book ---------------------
{
  let hits = 0;
  let total = 0;
  for (let g = 0; g < 80; g++) {
    const r = rngFrom(g + 1);
    const engineColor = g % 2 === 0 ? 1 : 2;
    const s = createState();
    let engineMoves = 0;
    for (let ply = 0; ply < 8 && !getResult(s).over; ply++) {
      if (s.turn === engineColor && engineMoves < 2) {
        const f = findBestMove(s, { ...ASK, book, random: r });
        total++;
        if (f.fromBook) {
          hits++;
          const entry = book.positions.get(canonicalPositionKey(s));
          assert.ok(entry.children.some((c) => c.key === childKeyOf(s, f.move)), 'booked move leads to a booked child');
          assert.ok(legalMoves(s).some((m) => sameMove(m, f.move)), 'booked move is legal');
        }
        engineMoves++;
        applyMove(s, f.move);
      } else {
        const mv = legalMoves(s);
        applyMove(s, mv[Math.floor(r() * mv.length)]);
      }
    }
  }
  assert.equal(hits, total, `every one of the engine's first two moves should hit the book (${hits}/${total})`);
}

// ---- 3. quality: book moves are not weaker than the best move ------------------------------------------
{
  const positions = [...book.positions.entries()].filter(([, e]) => e.children.length >= 3).slice(0, 4);
  assert.ok(positions.length >= 2, 'need positions with several book moves');
  // rebuild states by replaying: use the start position and its book replies where possible
  let checked = 0;
  const rand = rngFrom(11);
  for (let g = 0; g < 60 && checked < 6; g++) {
    const s = createState();
    const steps = 1 + (g % 3);
    for (let i = 0; i < steps; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(rand() * mv.length)]); }
    const entry = book.positions.get(canonicalPositionKey(s));
    if (!entry || entry.children.length < 2) continue;
    const best = findBestMove(s, { maxNodes: 60000, variety: false, ultra: true });
    for (const move of legalMoves(s)) {
      const key = childKeyOf(s, move);
      if (!entry.children.some((c) => c.key === key)) continue;
      const verdict = judgeMove(s, move, { nodes: 60000, maxMs: 4000, tablebase: null });
      assert.ok(verdict.drop <= 60, `book alternative loses ${verdict.drop} points vs the best (best score ${best.score})`);
    }
    checked++;
  }
  assert.ok(checked >= 3, 'checked several multi-move book positions');
}

// ---- 4. learned line statistics steer the choice ---------------------------------------------------------
const multi = (() => {
  const rand = rngFrom(3);
  for (let g = 0; g < 200; g++) {
    const s = createState();
    for (let i = 0; i < (g % 3); i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(rand() * mv.length)]); }
    const entry = book.positions.get(canonicalPositionKey(s));
    if (entry && entry.children.filter((c) => !c.unsafe).length >= 3) return s;
  }
  return null;
})();
assert.ok(multi, 'a booked position with 3+ safe moves exists');
const shareOf = (state, key, opts) => {
  let n = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const f = findBestMove(state, { ...ASK, book, ...opts, random: rngFrom(seed) });
    if (childKeyOf(state, f.move) === key) n++;
  }
  return n / 400;
};
{
  const mvs = legalMoves(multi);
  const entry = book.positions.get(canonicalPositionKey(multi));
  const key = childKeyOf(multi, mvs.find((m) => entry.children.some((c) => !c.unsafe && c.key === childKeyOf(multi, m))));
  const baseline = shareOf(multi, key, {});
  const stats = new Map();
  for (let i = 0; i < 4; i++) recordBookResult(stats, [key], 'userWin'); // the line lost 4 times
  const afterLosses = shareOf(multi, key, { bookStats: stats });
  assert.ok(baseline > 0.05, 'sanity: the line is normally played (' + baseline + ')');
  assert.ok(afterLosses < baseline * 0.5, `a line that lost 4 times must become rarer (${baseline.toFixed(2)} -> ${afterLosses.toFixed(2)})`);
  const winStats = new Map();
  for (let i = 0; i < 4; i++) recordBookResult(winStats, [key], 'engineWin');
  assert.ok(shareOf(multi, key, { bookStats: winStats }) > baseline, 'a line that won becomes more common');

  // ---- 5. a position with a stored correction is never booked -----------------------------------------------
  const vars = new Map([[key, { bias: -300, correction: true, games: 1, ts: 1 }]]);
  assert.equal(shareOf(multi, key, { variations: vars }), 0, 'a line marked as a mistake is never played');
}

// ---- 6. variety: more than one opening move over many games -------------------------------------------------
{
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) seen.add(JSON.stringify(findBestMove(multi, { ...ASK, book, random: rngFrom(seed) }).move));
  assert.ok(seen.size >= 2, 'book offers more than one move here (' + seen.size + ')');
}

// ---- 7. safe fallbacks -----------------------------------------------------------------------------------------
{
  const s = createState();
  for (let i = 0; i < 12; i++) { const mv = legalMoves(s); applyMove(s, mv[i % mv.length]); } // deep into placement
  assert.equal(findBestMove(s, { ...ASK, book }).fromBook, undefined, 'positions outside the book are searched');
  const moving = createState();
  moving.hand = [0, 0, 0];
  moving.onBoard = [0, 4, 4];
  [0, 2, 4, 6].forEach((p) => (moving.board[p] = 1));
  [9, 11, 13, 15].forEach((p) => (moving.board[p] = 2));
  assert.equal(findBestMove(moving, { ...ASK, book }).fromBook, undefined, 'the book never applies after placement');
  assert.equal(findBestMove(createState(), { ...ASK, book: parseBook(null) }).fromBook, undefined, 'an empty book is ignored');
}

// ---- 8. White and Black weigh traps differently; unsafe moves are filtered ----------------------------------
{
  const childKey = (state, to) => childKeyOf(state, { from: -1, to, remove: -1 });
  const start = createState();
  const afterWhite = cloneState(start);
  applyMove(afterWhite, { from: -1, to: 0, remove: -1 }); // Black to move
  /** a tiny hand-made book: two equal-pressure moves, one with every reply losing, one with none */
  const synthetic = (state, a, b, extra = {}) => ({
    version: 2,
    meta: {},
    white: state === start ? { [canonicalPositionKey(state)]: { s: 0, c: [[childKey(state, a), 0, 10, 10, 0], [childKey(state, b), 0, 0, 10, 0]] } } : {},
    black: state === afterWhite ? { [canonicalPositionKey(state)]: { s: 0, c: [[childKey(state, a), 0, 10, 10, 0], [childKey(state, b), 0, 0, 10, 0]] } } : {},
    ...extra,
  });
  const shareHigh = (state, a, b) => {
    const bk = parseBook(synthetic(state, a, b));
    let hits = 0;
    for (let seed = 1; seed <= 900; seed++) {
      const f = findBestMove(state, { ...ASK, book: bk, random: rngFrom(seed) });
      if (childKey(state, f.move.to) === childKey(state, a)) hits++;
    }
    return hits / 900;
  };
  const white = shareHigh(start, 0, 9); // corner = all replies lose, junction = none
  const black = shareHigh(afterWhite, 2, 4);
  assert.ok(BOOK.white.trapBoost > BOOK.black.trapBoost, 'White is configured to chase traps harder than Black');
  assert.ok(white > black + 0.05, `White favours the trap line more than Black (${white.toFixed(2)} vs ${black.toFixed(2)})`);
  assert.ok(black > 0.5, 'Black still leans toward its trap line, just less strongly');

  // unsafe flag: the unsafe move is never played while a safe one exists ...
  const flagged = parseBook({ version: 2, meta: {}, white: { [canonicalPositionKey(start)]: { s: 0, c: [[childKey(start, 0), 99, 10, 10, 1], [childKey(start, 9), 0, 0, 10, 0]] } }, black: {} });
  for (let seed = 1; seed <= 200; seed++) {
    const f = findBestMove(start, { ...ASK, book: flagged, random: rngFrom(seed) });
    assert.equal(childKey(start, f.move.to), childKey(start, 9), 'an unsafe book move must never be chosen when a safe one exists');
  }
  // ... but if every move is unsafe the book still answers instead of giving up
  const allBad = parseBook({ version: 2, meta: {}, white: { [canonicalPositionKey(start)]: { s: 0, c: [[childKey(start, 0), 0, 0, 10, 1], [childKey(start, 9), 0, 0, 10, 1]] } }, black: {} });
  assert.equal(findBestMove(start, { ...ASK, book: allBad, random: rngFrom(1) }).fromBook, true, 'all-unsafe positions still use the book');
}

console.log(`BOOK TESTS PASSED (${book.size} positions: coverage, quality, line statistics, corrections, variety, fallbacks)`);
