#!/usr/bin/env node
/**
 * Generate public/opening-book.json by searching opening positions deeply offline.
 *
 *   node tools/build-opening-book.mjs [--depth 2] [--nodes 300000] [--margin 12]
 *                                     [--trapStones 4] [--safetyStones 4] [--seconds 240]
 *                                     [--out public/opening-book.json] [--state tools/.book-state.json]
 *
 * --depth    how many of the engine's own moves the book covers (2 = first two stones, in each colour)
 * --nodes    search budget per position (more = stronger entries, slower build)
 * --margin   moves within this many points of the best are kept as book alternatives
 * --trapStones / --safetyStones  lookahead (in placed stones) of the exact forced-mill analysis
 * --seconds  stop after this long and save; run the same command again to continue where it stopped
 *
 * Cost grows about x45 per extra depth level, so depth 3 is an overnight job on a normal PC.
 */
import fs from 'node:fs';
import { createState } from '../src/engine/rules.js';
import { expandPosition, distinctReplies } from '../src/engine/bookBuilder.js';
import { TranspositionTable } from '../src/engine/tt.js';
import { CYBERDEMON_WEIGHTS } from '../src/config.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const depth = Number(arg('depth', 2));
const nodes = Number(arg('nodes', 300000));
const margin = Number(arg('margin', 12));
const trapStones = Number(arg('trapStones', 4));
const safetyStones = Number(arg('safetyStones', 4));
const seconds = Number(arg('seconds', 240));
const topK = Number(arg('topK', 0));
const outFile = arg('out', 'public/opening-book.json');
const stateFile = arg('state', 'tools/.book-state.json');
// --cyber: build with Cyberdemon's weights and a complete equal-move check
const cyber = process.argv.includes('--cyber') ? { evalWeights: CYBERDEMON_WEIGHTS, verifyFactor: 3 } : {};

let st;
if (fs.existsSync(stateFile)) {
  st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (st.params.depth !== depth || st.params.nodes !== nodes || st.params.margin !== margin || st.params.trapStones !== trapStones || st.params.safetyStones !== safetyStones) {
    console.error('State file was made with different parameters; delete ' + stateFile + ' to start over.');
    process.exit(1);
  }
} else {
  // Seeds: the engine moves first (empty board), or answers each distinct first stone of the human.
  const start = createState();
  const seeds = [{ state: start, level: 1 }, ...distinctReplies(start).map((r) => ({ state: r.state, level: 1 }))];
  st = { params: { depth, nodes, margin, trapStones, safetyStones, topK }, queue: seeds, positions: {}, searched: 0 };
}

const t0 = Date.now();
const tt = new TranspositionTable(20);
while (st.queue.length > 0 && (Date.now() - t0) / 1000 < seconds) {
  const { state, level } = st.queue.shift();
  const out = expandPosition(state, { nodes, margin, trapStones, safetyStones, tt, topK, ...cyber });
  if (st.positions[out.key]) continue; // reached through another move order
  st.positions[out.key] = { ...out.entry, white: state.turn === 1 }; // White = the first player
  st.searched++;
  if (level < depth) {
    for (const r of out.replies) {
      if (!st.positions[r.key] && !st.queue.some((q) => q.key === r.key)) st.queue.push({ key: r.key, state: r.state, level: level + 1 });
    }
  }
  if (st.searched % 10 === 0) console.log(`searched ${st.searched}, queued ${st.queue.length}, book positions ${Object.keys(st.positions).length}`);
}

fs.writeFileSync(stateFile, JSON.stringify(st));
const done = st.queue.length === 0;
const section = (white) => Object.fromEntries(Object.entries(st.positions).filter(([, e]) => e.white === white).map(([k, e]) => [k, { s: e.s, c: e.c }]));
const allChildren = Object.values(st.positions).flatMap((e) => e.c);
fs.writeFileSync(outFile, JSON.stringify({
  version: 2,
  meta: {
    depth, nodes, margin, trapStones, safetyStones, complete: done, positions: Object.keys(st.positions).length,
    unsafeChildren: allChildren.filter((c) => c[4] === 1).length, children: allChildren.length, built: new Date().toISOString(),
  },
  white: section(true),
  black: section(false),
}));
console.log(done ? `DONE: ${Object.keys(st.positions).length} positions -> ${outFile}` : `PAUSED: ${st.queue.length} positions still queued; run the same command again to continue`);
