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
  { move: { from: 0, to: 1, remove: -1 }, score: 80, candidates: 1, moveCount: 8, forced: false, fromBook: false },
  () => 0.5,
  { cyberdemon: true, prevScore: 50 },
);
assert.ok(quietKillerDelay >= CYBERDEMON_THINK.dreadMin && quietKillerDelay <= CYBERDEMON_THINK.dreadMax,
  `Quiet killer move should trigger dread pause, got ${quietKillerDelay}`);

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
        [childKeys[0], 40, 1, 10, 0], // low trap (0.1), higher pressure
        [childKeys[1], 10, 6, 10, 0], // high trap (0.6), safe -> Cyberdemon MUST pick this
        [childKeys[2], 99, 9, 10, 1], // unsafe -> MUST ignore
      ],
    },
  },
  black: {},
});
for (let i = 0; i < 10; i++) {
  const pick = bookLookup(fakeBook, s, rootMoves, rootKey, { sharpest: true, random: () => i / 10 });
  const c = cloneState(s);
  applyMove(c, pick.move);
  assert.equal(canonicalPositionKey(c), childKeys[1], 'Sharpest book must choose highest safe trap line');
}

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
