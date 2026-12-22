#!/usr/bin/env node
/**
 * EXPERIMENT: how often does the engine MISS a forced mill in the placing phase?
 *
 * For positions from simulated games, the exact brute-force solver (src/engine/forcedMill.js) tells us whether
 * the side to move can force a mill within K stones against every defence. We then ask the engine to move at
 * the given search budget and check whether its move keeps that forced mill. A high miss rate means a forced-mill
 * finder would add real strength to Ultra; a low rate means it is not worth building.
 *
 *   node tools/experiment-missed-forced-mills.mjs [--games 200] [--playNodes 3000] [--engineNodes 200000]
 *                                                 [--maxK 5] [--limit 3000000] [--seconds 1800]
 *                                                 [--out tools/forced-mill-results] [--ultra 1]
 *
 * --games        games to simulate to collect positions (they stop earlier if --seconds is reached)
 * --playNodes    search budget of the two players that produce the positions (small = more mistakes = more traps)
 * --engineNodes  search budget of the engine being TESTED (use 2000000 to test real Ultra)
 * --maxK         largest number of stones to look ahead (5 is quick; 7 is slow but finds deeper attacks)
 * --limit        positions the solver may visit per question before it answers "unknown" (not counted)
 * --slack        extra stones the engine may take to finish the attack before it counts as a MISS (default 2)
 * --ultra        1 = test with Ultra settings (profile weights, tablebase unused in placing), 0 = default weights
 *
 * Results: <out>.json (summary - please share this one) and <out>-misses.jsonl (the positions where the engine missed).
 */
import fs from 'node:fs';
import { createState, applyMove, cloneState, getResult, legalMoves, canonicalPositionKey } from '../src/engine/rules.js';
import { findBestMove } from '../src/engine/search.js';
import { TranspositionTable } from '../src/engine/tt.js';
import { canForceMillLimited, forcedMillMoves, keepsForcedMill, clearForcedMillCache } from '../src/engine/forcedMill.js';
import { ULTRA, ULTRA_PROFILES } from '../src/config.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const games = Number(arg('games', 200));
const playNodes = Number(arg('playNodes', 3000));
const engineNodes = Number(arg('engineNodes', 200000));
const maxK = Number(arg('maxK', 5));
const limit = Number(arg('limit', 3000000));
const seconds = Number(arg('seconds', 1800));
const outBase = arg('out', 'tools/forced-mill-results');
const slack = Number(arg('slack', 2));
const useUltra = arg('ultra', '1') === '1';

// small, well-mixing random generator so every run is reproducible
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

const engineOptions = (profile) => ({
  maxNodes: engineNodes, maxMs: 600000, variety: false, tt: new TranspositionTable(20),
  ...(useUltra ? { ultra: true, evalWeights: profile.weights } : {}),
});

// ---- 0. self-check: refuse to run if the solver disagrees with a naive implementation -----------------------------
{
  const naive = (s, n) => {
    if (s.hand[s.turn] <= 0) return false;
    const ms = legalMoves(s);
    if (ms.some((m) => m.remove >= 0)) return true;
    if (n <= 1) return false;
    const seen = new Set();
    for (const m of ms) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      const a = cloneState(s); applyMove(a, m);
      if (a.hand[a.turn] <= 0) continue;
      const rs = legalMoves(a);
      if (rs.some((r) => r.remove >= 0)) continue;
      const seenR = new Set();
      let all = true;
      for (const r of rs) {
        if (seenR.has(r.to)) continue;
        seenR.add(r.to);
        const b = cloneState(a); applyMove(b, r);
        if (!naive(b, n - 1)) { all = false; break; }
      }
      if (all) return true;
    }
    return false;
  };
  const r = rngFrom(99);
  for (let g = 0; g < 60; g++) {
    const s = createState();
    for (let i = 0, p = 2 + Math.floor(r() * 8); i < p && !getResult(s).over; i++) { const mv = legalMoves(s); applyMove(s, mv[Math.floor(r() * mv.length)]); }
    if (getResult(s).over || s.hand[s.turn] <= 0) continue;
    for (const n of [1, 2, 3]) {
      if (canForceMillLimited(s, n, 5e6) !== naive(s, n)) { console.error('SELF-CHECK FAILED: solver disagrees with the naive version. Do not trust results.'); process.exit(2); }
    }
    clearForcedMillCache();
  }
  console.log('self-check passed (solver agrees with the naive implementation)');
}

// ---- 1. play games, analyse every placing-phase position ---------------------------------------------------------------
const byK = {}; // minimal K -> { positions, engineKept, engineMissed }
for (let k = 1; k <= maxK; k++) byK[k] = { positions: 0, exactMoveFound: 0, keptWithinSlack: 0, missed: 0 };
let analysed = 0, noForced = 0, unknown = 0, gamesPlayed = 0;
const misses = fs.createWriteStream(outBase + '-misses.jsonl');
const t0 = Date.now();

for (let g = 0; g < games && (Date.now() - t0) / 1000 < seconds; g++) {
  gamesPlayed++;
  const r = rngFrom(g * 7919 + 13);
  const profile = ULTRA_PROFILES[g % ULTRA_PROFILES.length];
  const s = createState();
  const tt = [new TranspositionTable(17), new TranspositionTable(17)];
  for (let ply = 0; ply < 18 && !getResult(s).over; ply++) {
    if (s.hand[s.turn] <= 0) break;
    if (ply >= 2) { // the first two plies are random so games differ
      // --- is there a forced mill for the side to move? (smallest K that works)
      let minK = 0;
      let isUnknown = false;
      for (let k = 1; k <= maxK; k++) {
        const ans = canForceMillLimited(s, k, limit);
        if (ans === null) { isUnknown = true; break; }
        if (ans) { minK = k; break; }
      }
      analysed++;
      if (isUnknown && minK === 0) unknown++;
      else if (minK === 0) noForced++;
      else {
        const winners = forcedMillMoves(s, minK);
        const winTo = new Set(winners.map((w) => w.move.to));
        const found = findBestMove(s, { ...engineOptions(profile), random: r });
        // exact: the engine played one of the moves that wins within minK stones
        const exact = winners.some((w) => w.move.to === found.move.to && w.immediate === (found.move.remove >= 0));
        // loose: the engine's move still keeps a forced mill if we allow `slack` extra stones (it may simply
        // be a stronger way to win material, e.g. a second threat). Only losing it entirely is a real MISS.
        const kept = exact || keepsForcedMill(s, found.move, minK + slack);
        byK[minK].positions++;
        if (exact) byK[minK].exactMoveFound++;
        if (kept) byK[minK].keptWithinSlack++;
        else {
          byK[minK].missed++;
          misses.write(JSON.stringify({ k: minK, board: s.board.join(''), hand: s.hand.slice(1), turn: s.turn, engineMove: found.move, engineScore: Math.round(found.score), winningPoints: [...winTo] }) + '\n');
        }
      }
      if (analysed % 50 === 0) console.log(`games ${gamesPlayed}, positions ${analysed}, with forced mill ${Object.values(byK).reduce((a, b) => a + b.positions, 0)}, elapsed ${Math.round((Date.now() - t0) / 1000)} s`);
    }
    // --- play on with the weaker "positions generator" players
    let move;
    if (ply < 2) { const mv = legalMoves(s); move = mv[Math.floor(r() * mv.length)]; }
    else move = findBestMove(s, { maxNodes: playNodes, maxMs: 600000, variety: true, varietyMargin: 8, tt: tt[s.turn - 1], random: r }).move;
    applyMove(s, move);
  }
  if (g % 10 === 0) clearForcedMillCache();
}
misses.end();

// ---- 2. summary -------------------------------------------------------------------------------------------------------------
const rows = Object.entries(byK).map(([k, v]) => ({ stonesNeeded: Number(k), ...v, missRatePercent: v.positions ? Math.round((1000 * v.missed) / v.positions) / 10 : null,
  notExactMovePercent: v.positions ? Math.round((1000 * (v.positions - v.exactMoveFound)) / v.positions) / 10 : null }));
const total = rows.reduce((a, b) => ({ p: a.p + b.positions, m: a.m + b.missed }), { p: 0, m: 0 });
const summary = {
  settings: { games: gamesPlayed, playNodes, engineNodes, maxK, limit, slack, ultraSettings: useUltra, ultraBaseNodes: ULTRA.baseNodes },
  placingPositionsAnalysed: analysed, positionsWithoutForcedMill: noForced, solverGaveUp: unknown,
  positionsWithForcedMill: total.p, engineLostTheForcedMill: total.m,
  overallMissRatePercent: total.p ? Math.round((1000 * total.m) / total.p) / 10 : null,
  byStonesNeeded: rows, seconds: Math.round((Date.now() - t0) / 1000), node: process.version,
};
fs.writeFileSync(outBase + '.json', JSON.stringify(summary, null, 2));
console.log('\n' + JSON.stringify(summary, null, 2));
console.log(`\nPlease share: ${outBase}.json`);
