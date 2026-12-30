#!/usr/bin/env node
/**
 * Cyberdemon Weakness Audit Script
 * Plays Cyberdemon against Ultra (alternating colours) and audits every Cyberdemon move
 * against a deeper oracle search to pinpoint exact weaknesses.
 *
 * Usage (from project root):
 *   node tools/audit-cyberdemon.mjs --games 20 --nodes 50000 --oracleNodes 250000
 *   node tools/audit-cyberdemon.mjs --games 40 --nodes 80000 --oracleNodes 400000 --drop 80
 *
 * Flags:
 *   --games        Total games to play (alternating White/Black, default 20)
 *   --nodes        Search budget per move for both Cyberdemon and Ultra (default 50000)
 *   --oracleNodes  Deeper search budget used to judge Cyberdemon's moves (default 250000)
 *   --drop         Eval drop threshold (points; 100 = 1 stone) to count as a blunder (default 80)
 *   --seed         Starting RNG seed (default 1)
 *   --book         Path to Cyberdemon book (auto-detects public/cyberdemon-book.json, else opening-book.json)
 */
import fs from 'node:fs';
import { createState, cloneState, applyMove, getResult, positionKey, canonicalPositionKey, totalPieces } from '../src/engine/rules.js';
import { findBestMove } from '../src/engine/search.js';
import { TranspositionTable } from '../src/engine/tt.js';
import { parseTablebase } from '../src/engine/tablebase.js';
import { parseBook } from '../src/engine/openingBook.js';
import { CYBERDEMON, CYBERDEMON_WEIGHTS, ULTRA, RULES } from '../src/config.js';
import { other } from '../src/engine/board.js';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : fallback;
};

const totalGames = Math.max(2, Number(flag('games', 20)));
const nodes = Number(flag('nodes', 50000));
const oracleNodes = Number(flag('oracleNodes', 250000));
const dropThreshold = Number(flag('drop', 80));
const seed0 = Number(flag('seed', 1));

const rawTb = fs.readFileSync(new URL('../public/tb3v3.bin', import.meta.url));
const tablebase = parseTablebase(rawTb.buffer.slice(rawTb.byteOffset, rawTb.byteOffset + rawTb.byteLength));

const loadBookFile = (relPath) => {
  const url = new URL('../' + relPath, import.meta.url);
  if (!fs.existsSync(url)) return null;
  return parseBook(JSON.parse(fs.readFileSync(url, 'utf8')));
};

const ultraBook = loadBookFile('public/opening-book.json');
const customBookPath = flag('book', null);
const cyberBook = customBookPath
  ? loadBookFile(customBookPath)
  : (loadBookFile('public/cyberdemon-book.json') || ultraBook);

const makeRng = (seed) => {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 0x100000000);
};

function classifyPhase(s, color) {
  if (s.hand[color] > 0) return 'placement';
  const my = totalPieces(s, color);
  const opp = totalPieces(s, other(color));
  if (my === 3 && opp === 3) return '3v3_flying';
  if ((my === 4 && opp === 3) || (my === 3 && opp === 4)) return '4v3_transition';
  if (my === 4 && opp === 4) return '4v4_endgame';
  if (my === 3 || opp === 3) return 'flying_other';
  return 'sliding_midgame';
}

const sameMove = (a, b) => a && b && a.from === b.from && a.to === b.to && a.remove === b.remove;

const stats = {
  overall: { w: 0, l: 0, d: 0 },
  asWhite: { w: 0, l: 0, d: 0 },
  asBlack: { w: 0, l: 0, d: 0 },
  drawReasons: {},
  bookMoves: 0,
  firstOutOfBookBlunders: 0,
  firstOutOfBookTotal: 0,
  phases: {},
  endgameStatesSeen: { '4v4': { w: 0, l: 0, d: 0 }, '4v3': { w: 0, l: 0, d: 0 }, '3v3': { w: 0, l: 0, d: 0 } },
  worst: [],
};

const phaseBucket = (name) => stats.phases[name] || (stats.phases[name] = { moves: 0, blunders: 0, totalDrop: 0, missedCapture: 0 });

const t0 = Date.now();
const ttCd = new TranspositionTable(20);
const ttU = new TranspositionTable(20);
const ttOracle = new TranspositionTable(20);

console.log(`Auditing Cyberdemon vs Ultra: ${totalGames} games @ ${nodes} nodes (oracle: ${oracleNodes}, blunder >= ${dropThreshold})`);
console.log(`Cyberdemon book: ${cyberBook ? cyberBook.size + ' positions' : 'none'} | Ultra book: ${ultraBook ? ultraBook.size + ' positions' : 'none'}`);

for (let g = 0; g < totalGames; g++) {
  const cdColor = g % 2 === 0 ? 1 : 2;
  const rng = makeRng(seed0 + g * 97 + 13);
  const s = createState();
  const reps = new Map();
  ttCd.clear();
  ttU.clear();

  let wasInBook = false;
  let checkedFirstOut = false;
  const touched = new Set();
  let result = { over: false, winner: 0, reason: '' };

  for (let ply = 0; ply < 220; ply++) {
    result = getResult(s);
    if (result.over) break;
    const pKey = positionKey(s);
    const seen = (reps.get(pKey) || 0) + 1;
    reps.set(pKey, seen);
    if (seen >= RULES.repetitionsForDraw) {
      result = { over: true, winner: 0, reason: 'repetition' };
      break;
    }

    const myP = totalPieces(s, cdColor);
    const opP = totalPieces(s, other(cdColor));
    if (myP === 4 && opP === 4) touched.add('4v4');
    if ((myP === 4 && opP === 3) || (myP === 3 && opP === 4)) touched.add('4v3');
    if (myP === 3 && opP === 3) touched.add('3v3');

    const isCd = s.turn === cdColor;
    const beforeState = isCd ? cloneState(s) : null;
    const found = findBestMove(s, isCd
      ? {
          maxNodes: nodes,
          maxMs: 15000,
          ultra: true,
          cliffTieBreak: true,
          sharpestBook: true,
          evalWeights: CYBERDEMON_WEIGHTS,
          variety: true,
          varietyMargin: CYBERDEMON.baseVarietyMargin,
          book: s.hand[s.turn] > 0 ? cyberBook : null,
          tablebase,
          history: reps,
          tt: ttCd,
          random: rng,
        }
      : {
          maxNodes: nodes,
          maxMs: 15000,
          ultra: true,
          evalWeights: CYBERDEMON_WEIGHTS, // equal or Ultra base
          attackBias: ULTRA.attackBias,
          variety: true,
          varietyMargin: ULTRA.baseVarietyMargin,
          book: s.hand[s.turn] > 0 ? ultraBook : null,
          tablebase,
          history: reps,
          tt: ttU,
          random: rng,
        });

    if (!found || !found.move) {
      result = { over: true, winner: other(s.turn), reason: 'no_moves' };
      break;
    }

    if (isCd) {
      const phase = classifyPhase(beforeState, cdColor);
      const bucket = phaseBucket(phase);
      bucket.moves++;
      const inBook = Boolean(found.fromBook);
      if (inBook) {
        stats.bookMoves++;
        wasInBook = true;
      } else {
        const isFirstOut = wasInBook && !checkedFirstOut;
        if (isFirstOut) {
          checkedFirstOut = true;
          stats.firstOutOfBookTotal++;
        }
        // Judge Cyberdemon's move against the deeper oracle search
        if (!found.forced && phase !== '3v3_flying') {
          ttOracle.clear();
          const oracle = findBestMove(beforeState, {
            maxNodes: oracleNodes,
            maxMs: 15000,
            ultra: true,
            evalWeights: CYBERDEMON_WEIGHTS,
            variety: false,
            tablebase,
            history: reps,
            tt: ttOracle,
            random: makeRng(999),
          });
          if (oracle && oracle.move && !sameMove(oracle.move, found.move)) {
            // Re-evaluate Cyberdemon's actual played move at oracle depth
            const afterCd = cloneState(beforeState);
            applyMove(afterCd, found.move);
            const reply = findBestMove(afterCd, {
              maxNodes: Math.max(40000, Math.floor(oracleNodes * 0.5)),
              maxMs: 10000,
              ultra: true,
              evalWeights: CYBERDEMON_WEIGHTS,
              variety: false,
              tablebase,
              history: reps,
              tt: ttOracle,
              random: makeRng(1001),
            });
            const playedScore = reply ? -reply.score : oracle.score;
            const drop = oracle.score - playedScore;
            if (drop > 0) bucket.totalDrop += drop;
            if (drop >= dropThreshold) {
              bucket.blunders++;
              if (isFirstOut) stats.firstOutOfBookBlunders++;
              if (oracle.move.remove >= 0 && found.move.remove < 0) bucket.missedCapture++;
              stats.worst.push({
                game: g + 1,
                color: cdColor === 1 ? 'W' : 'B',
                ply,
                phase,
                drop: Math.round(drop),
                oracleScore: Math.round(oracle.score),
                playedScore: Math.round(playedScore),
                missedCapture: oracle.move.remove >= 0 && found.move.remove < 0,
                key: canonicalPositionKey(beforeState),
              });
            }
          }
        }
      }
    }

    applyMove(s, found.move);
  }

  const outcomeKey = result.winner === 0 ? 'd' : result.winner === cdColor ? 'w' : 'l';
  stats.overall[outcomeKey]++;
  (cdColor === 1 ? stats.asWhite : stats.asBlack)[outcomeKey]++;
  if (outcomeKey === 'd') {
    const r = result.reason || 'ply_cap';
    stats.drawReasons[r] = (stats.drawReasons[r] || 0) + 1;
  }
  for (const tag of touched) stats.endgameStatesSeen[tag][outcomeKey]++;
  process.stdout.write(`Game ${g + 1}/${totalGames} (${cdColor === 1 ? 'W' : 'B'}): ${outcomeKey.toUpperCase()} (${result.reason || 'normal'})\n`);
}

stats.worst.sort((a, b) => b.drop - a.drop);
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

console.log('\n=== CYBERDEMON AUDIT REPORT (' + elapsed + 's) ===');
console.log(`Overall : ${stats.overall.w}W - ${stats.overall.l}L - ${stats.overall.d}D`);
console.log(`As White: ${stats.asWhite.w}W - ${stats.asWhite.l}L - ${stats.asWhite.d}D`);
console.log(`As Black: ${stats.asBlack.w}W - ${stats.asBlack.l}L - ${stats.asBlack.d}D`);
console.log(`Draws   : ${JSON.stringify(stats.drawReasons)}`);
console.log(`Book    : ${stats.bookMoves} book moves | First-move-out-of-book blunders: ${stats.firstOutOfBookBlunders}/${stats.firstOutOfBookTotal}`);

console.log('\n--- Outcome When Endgame Phase Reached ---');
for (const [tag, rec] of Object.entries(stats.endgameStatesSeen)) {
  const n = rec.w + rec.l + rec.d;
  if (n > 0) console.log(`  ${tag.padEnd(4)}: ${rec.w}W - ${rec.l}L - ${rec.d}D (${n} games)`);
}

console.log('\n--- Blunders By Phase (vs Deeper Oracle) ---');
for (const [phase, b] of Object.entries(stats.phases)) {
  const rate = b.moves > 0 ? ((b.blunders / b.moves) * 100).toFixed(1) : '0.0';
  const avg = b.blunders > 0 ? (b.totalDrop / b.blunders).toFixed(0) : '0';
  console.log(`  ${phase.padEnd(16)}: ${b.moves} moves | ${b.blunders} blunders (${rate}%) | avg drop ${avg} | missed cap: ${b.missedCapture}`);
}

console.log('\n--- Top 5 Worst Positions ---');
for (const w of stats.worst.slice(0, 5)) {
  console.log(`  G${w.game}(${w.color}) ply ${w.ply} [${w.phase}] drop=${w.drop} (${w.oracleScore} -> ${w.playedScore})${w.missedCapture ? ' MISSED_CAPTURE' : ''} key=${w.key}`);
}