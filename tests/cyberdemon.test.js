import assert from 'node:assert/strict';
import { LEVELS, CYBERDEMON, CYBERDEMON_THINK, CYBERDEMON_WEIGHTS } from '../src/config.js';
import { nearestLevelIndex } from '../src/engine/rating.js';
import { thinkTime } from '../src/game/humanize.js';
import { parseBook, bookLookup } from '../src/engine/openingBook.js';
import { applyMove, canonicalPositionKey, cloneState, createState, legalMoves } from '../src/engine/rules.js';
import { findBestMove } from '../src/engine/search.js';

// 1. Config & rating exclusion
assert.equal(LEVELS.length, 5, 'LEVELS should have 5 tiers');
assert.equal(LEVELS[4].key, 'cyberdemon', '5th level key should be cyberdemon');
assert.equal(LEVELS[4].label, 'Cyberdemon', '5th level label should be Cyberdemon');
assert.equal(CYBERDEMON.levelIndex, 4);
assert.equal(nearestLevelIndex(4000000), 2, 'Adaptive rating must clamp to Master, never auto-pick Ultra/Cyberdemon');

// 2. Weaponized pacing
const capDelay = thinkTime(
  { move: { from: -1, to: 0, remove: 5 }, score: 120, candidates: 2, moveCount: 10, forced: false },
  () => 0.5,
  { cyberdemon: true, prevScore: 0 },
);
assert.ok(capDelay >= CYBERDEMON_THINK.punishMin && capDelay <= CYBERDEMON_THINK.punishMax,
  `Capture should snap in ${CYBERDEMON_THINK.punishMin}-${CYBERDEMON_THINK.punishMax}ms, got ${capDelay}`);

const blunderDelay = thinkTime(
  { move: { from: -1, to: 0, remove: -1 }, score: 150, candidates: 2, moveCount: 10, forced: false },
  () => 0.5,
  { cyberdemon: true, prevScore: 10 },
);
assert.ok(blunderDelay >= CYBERDEMON_THINK.punishMin && blunderDelay <= CYBERDEMON_THINK.punishMax,
  `Blunder punish should snap fast, got ${blunderDelay}`);

const dreadWinDelay = thinkTime(
  { move: { from: 0, to: 1, remove: -1 }, score: 29950, candidates: 1, moveCount: 8, forced: false },
  () => 0.5,
  { cyberdemon: true, prevScore: 500 },
);
assert.ok(dreadWinDelay >= CYBERDEMON_THINK.dreadMin && dreadWinDelay <= CYBERDEMON_THINK.dreadMax,
  `Forced win should trigger dread pause, got ${dreadWinDelay}`);

const quietKillerDelay = thinkTime(
  { move: { from: 0, to: 1, remove: -1 }, score: 150, candidates: 1, moveCount: 8, forced: false, fromBook: false },
  () => 0.5,
  { cyberdemon: true, prevScore: 140 },
);
assert.ok(quietKillerDelay >= CYBERDEMON_THINK.dreadMin && quietKillerDelay <= CYBERDEMON_THINK.dreadMax,
  `A lone good move while clearly winning should trigger a dread pause, got ${quietKillerDelay}`);

// ...but a lone move in an even game must NOT (measured: 79% of moves are single-candidate, so this would slow
// most of the game: 55% of moves paused for 2.5-3.5 s before the winning condition was added).
const evenGameDelay = thinkTime(
  { move: { from: 0, to: 1, remove: -1 }, score: 20, candidates: 1, moveCount: 8, forced: false, fromBook: false },
  () => 0.5,
  { cyberdemon: true, prevScore: 15 },
);
assert.ok(evenGameDelay < CYBERDEMON_THINK.dreadMin, `Even positions use normal pacing, got ${evenGameDelay}`);

// Normal pacing remains backwards-compatible
const normalDelay = thinkTime({ move: { from: -1, to: 0, remove: -1 }, score: 0, candidates: 3, moveCount: 10, forced: false }, () => 0.5);
assert.ok(normalDelay >= 700 && normalDelay <= 1700, `Normal pacing changed unexpectedly: ${normalDelay}`);

// 3. Sharpest-line book selection
const s = createState();
const rootMoves = legalMoves(s);
const rootKey = canonicalPositionKey(s);
const childKeys = [];
const seen = new Set();
for (const m of rootMoves) {
  const c = cloneState(s);
  applyMove(c, m);
  const k = canonicalPositionKey(c);
  if (!seen.has(k)) {
    seen.add(k);
    childKeys.push(k);
  }
  if (childKeys.length >= 3) break;
}
const fakeBook = parseBook({
  version: 2,
  white: {
    [rootKey]: {
      s: 20,
      c: [
        [childKeys[0], 10, 1, 10, 0], // low trap (0.1)
        [childKeys[1], 10, 6, 10, 0], // high trap (0.6), safe: strongly preferred
        [childKeys[2], 99, 9, 10, 1], // unsafe -> must never be played
      ],
    },
  },
  black: {},
});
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
const shareOfTrapLine = (stats) => {
  let trap = 0;
  const runs = 600;
  for (let i = 1; i <= runs; i++) {
    const pick = bookLookup(fakeBook, s, rootMoves, rootKey, { sharpest: true, stats, random: rngFrom(i) });
    const c = cloneState(s);
    applyMove(c, pick.move);
    const key = canonicalPositionKey(c);
    assert.notEqual(key, childKeys[2], 'an unsafe line is never played');
    if (key === childKeys[1]) trap++;
  }
  return trap / runs;
};
const trapShare = shareOfTrapLine(null);
assert.ok(trapShare > 0.65 && trapShare < 0.95, `Sharpest book prefers the high-trap line strongly but not exclusively (${trapShare.toFixed(2)})`);
// Learning must still work: after the trap line lost 4 times it becomes clearly rarer (this failed while a hard
// "top trap only" filter left a single line to choose from).
const lostStats = new Map([[childKeys[1], { w: 0, l: 4, d: 0 }]]);
const afterLosses = shareOfTrapLine(lostStats);
assert.ok(afterLosses < trapShare * 0.6, `A line that keeps losing must become rarer (${trapShare.toFixed(2)} -> ${afterLosses.toFixed(2)})`);

// 4. Search with cliffTieBreak runs cleanly and returns legal move
const found = findBestMove(s, {
  maxNodes: 2000,
  maxMs: 2000,
  ultra: true,
  cliffTieBreak: true,
  sharpestBook: true,
  evalWeights: CYBERDEMON_WEIGHTS,
  variety: true,
  varietyMargin: CYBERDEMON.baseVarietyMargin,
});
assert.ok(found && found.move, 'Cyberdemon search should return a legal move');
assert.ok(rootMoves.some((m) => m.from === found.move.from && m.to === found.move.to && m.remove === found.move.remove));

console.log('cyberdemon.test.js PASSED');
