#!/usr/bin/env node
/**
 * Generate public/opening-book.json by searching opening positions deeply offline.
 *
 *   node tools/build-opening-book.mjs [--depth 2] [--nodes 300000] [--margin 12]
 *                                     [--trapNodes 1500] [--seconds 240]
 *                                     [--out public/opening-book.json] [--state tools/.book-state.json]
 *
 * --depth    how many of the engine's own moves the book covers (2 = first two stones, in each colour)
 * --nodes    search budget per position (more = stronger entries, slower build)
 * --margin   moves within this many points of the best are kept as book alternatives
 * --seconds  stop after this long and save; run the same command again to continue where it stopped
 *
 * Cost grows about x45 per extra depth level, so depth 3 is an overnight job on a normal PC.
 */
import fs from 'node:fs';
import { createState } from '../src/engine/rules.js';
import { expandPosition, distinctReplies } from '../src/engine/bookBuilder.js';
import { TranspositionTable } from '../src/engine/tt.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const depth = Number(arg('depth', 2));
const nodes = Number(arg('nodes', 300000));
const margin = Number(arg('margin', 12));
const trapNodes = Number(arg('trapNodes', 1500));
const seconds = Number(arg('seconds', 240));
const outFile = arg('out', 'public/opening-book.json');
const stateFile = arg('state', 'tools/.book-state.json');

let st;
if (fs.existsSync(stateFile)) {
  st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (st.params.depth !== depth || st.params.nodes !== nodes || st.params.margin !== margin) {
    console.error('State file was made with different parameters; delete ' + stateFile + ' to start over.');
    process.exit(1);
  }
} else {
  // Seeds: the engine moves first (empty board), or answers each distinct first stone of the human.
  const start = createState();
  const seeds = [{ state: start, level: 1 }, ...distinctReplies(start).map((r) => ({ state: r.state, level: 1 }))];
  st = { params: { depth, nodes, margin, trapNodes }, queue: seeds, positions: {}, searched: 0 };
}

const t0 = Date.now();
const tt = new TranspositionTable(20);
while (st.queue.length > 0 && (Date.now() - t0) / 1000 < seconds) {
  const { state, level } = st.queue.shift();
  const out = expandPosition(state, { nodes, margin, trapNodes, tt });
  if (st.positions[out.key]) continue; // reached through another move order
  st.positions[out.key] = out.entry;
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
fs.writeFileSync(outFile, JSON.stringify({
  version: 1,
  meta: { depth, nodes, margin, trapNodes, complete: done, positions: Object.keys(st.positions).length, built: new Date().toISOString() },
  positions: Object.fromEntries(Object.entries(st.positions).map(([k, e]) => [k, { s: e.s, c: e.c }])),
}));
console.log(done ? `DONE: ${Object.keys(st.positions).length} positions -> ${outFile}` : `PAUSED: ${st.queue.length} positions still queued; run the same command again to continue`);
