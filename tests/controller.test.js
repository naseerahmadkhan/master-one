// Integration test of the REAL useMorrisGame hook (React stubbed, worker code run in-process).
// Run with plain `node tests/controller.test.js` - no browser and no build needed.
import assert from 'node:assert/strict';
import { store, runUntil, clearAllTimers, behaviour, workerLog } from './helpers/fake-browser.mjs';

const { renderHook } = await import('./helpers/react-stub.mjs');
const { default: useMorrisGame } = await import('../src/game/useMorrisGame.js');
const { findBestMove } = await import('../src/engine/search.js');
const { parseTablebase } = await import('../src/engine/tablebase.js');
const fsMod = await import('node:fs');
const tbRaw = fsMod.readFileSync(new URL('../public/tb3v3.bin', import.meta.url));
const humanTablebase = parseTablebase(tbRaw.buffer.slice(tbRaw.byteOffset, tbRaw.byteOffset + tbRaw.byteLength)); // the simulated player knows the endgame too
const { WHITE } = await import('../src/engine/board.js');
const { legalMoves } = await import('../src/engine/rules.js');
const { STORAGE_KEYS, LEARNING, ULTRA } = await import('../src/config.js');

// Small budgets so complete games finish in seconds.
ULTRA.baseNodes = 1500; ULTRA.escalatedNodes = 2500; ULTRA.baseMs = 600; ULTRA.escalatedMs = 600;
LEARNING.analysisNodes = 2500; LEARNING.analysisConfirmNodes = 5000; LEARNING.analysisMaxMs = 800; LEARNING.analysisWindow = 4;

const NODES_KEY = STORAGE_KEYS.nodes;
const mount = async (saved) => {
  store.clear();
  if (saved !== undefined) store.set(NODES_KEY, String(saved));
  behaviour.engine = 'normal';
  const h = renderHook(useMorrisGame);
  await runUntil(() => false, { maxRounds: 2, settleMs: 30 }); // let loadNodes() resolve
  return h;
};
const G = (h) => h.result.current.game;
const A = (h) => h.result.current.actions;

/** Make it the player's turn as White (re-rolling colours with New Game when needed). */
async function asWhite(h) {
  for (let i = 0; i < 30 && G(h).human !== WHITE; i++) A(h).newGame();
  assert.equal(G(h).human, WHITE, 'could not roll White');
}
function humanPlay(h, move) {
  const a = A(h);
  if (move.from < 0) a.pressPoint(move.to); else { a.pressPoint(move.from); a.pressPoint(move.to); }
  if (move.remove >= 0) a.pressPoint(move.remove);
}
/** Play a whole game as the human, using a strong search for the player's moves. */
async function playGame(h, { maxTurns = 120, random = false } = {}) {
  if (G(h).result) A(h).newGame(); // a finished game must be replaced by a fresh one
  await asWhite(h);
  for (let t = 0; t < maxTurns && !G(h).result; t++) {
    const ok = await runUntil(() => G(h).result || (G(h).state.turn === G(h).human && !G(h).thinking));
    assert.ok(ok, 'engine never answered (game stuck on thinking)');
    if (G(h).result) break;
    if (random) {
      const moves = legalMoves(G(h).state);
      humanPlay(h, moves[Math.floor(Math.random() * moves.length)]);
    } else {
      humanPlay(h, findBestMove(G(h).state, { maxNodes: 20000, variety: false, tablebase: humanTablebase }).move);
    }
  }
  await runUntil(() => Boolean(G(h).result), { maxRounds: 20 });
  return G(h).result;
}

// ---- 1. New Game while the engine is thinking abandons that search --------------------------
{
  const h = await mount();
  let rolls = 0;
  do { A(h).newGame(); } while (G(h).human === WHITE && ++rolls < 40); // land on a Black game: the engine starts
  assert.equal(G(h).human === WHITE, false, 'could not roll Black');
  assert.ok(G(h).thinking, 'engine should be thinking when the player is Black');
  const before = workerLog.terminated;
  A(h).newGame();
  assert.ok(workerLog.terminated > before, 'New Game must kill the busy worker instead of queueing behind it');
  h.unmount(); clearAllTimers();
}

// ---- 2-4. engine failures never freeze the game ------------------------------------------------
for (const mode of ['error', 'throw', 'hang']) {
  const h = await mount();
  behaviour.engine = mode;
  await asWhite(h);
  humanPlay(h, findBestMove(G(h).state, { maxNodes: 2000, variety: false }).move);
  const moved = await runUntil(() => G(h).moveCount >= 2, { maxRounds: 60 });
  assert.ok(moved, `engine must still move after worker failure mode "${mode}"`);
  assert.equal(G(h).thinking, false);
  h.unmount(); clearAllTimers();
}

// ---- 5. Ultra never overwrites the saved adaptive rating --------------------------------------
// ---- 6. ...and an Ultra result never leaks into the win/loss streak of the normal levels --------
{
  const h = await mount(3000);
  assert.equal(store.get(NODES_KEY), '3000');
  A(h).setLevel(3); // Ultra
  assert.equal(store.get(NODES_KEY), '3000', 'choosing Ultra must not overwrite the saved rating');
  // A random-moving player always loses to Ultra, so the result is a guaranteed engine win.
  const ultra = await playGame(h, { random: true });
  assert.notEqual(ultra.winner, G(h).human, 'Ultra must beat a random mover');
  assert.equal(store.get(NODES_KEY), '3000', 'an Ultra game must not change the saved rating');
  assert.equal(G(h).levelIndex, 3, 'stays on Ultra');
  // the worker really loaded the shipped book and Ultra answered its first moves from it ...
  assert.ok(workerLog.bookHits >= 1, 'Ultra should play opening moves from the book (' + workerLog.bookHits + ')');
  // ... and the game's result was stored for those lines (Ultra won, so wins are recorded)
  const lines = JSON.parse(store.get(STORAGE_KEYS.book) || '[]');
  assert.ok(lines.length > 0 && lines.every(([, v]) => v.w >= 1), 'line statistics saved for the won game');
  // If that Ultra win leaked into the streak, the next engine win at Intermediate would shrink the
  // budget by 0.65^1.5 (3000 -> 1572) instead of a plain 0.65 (3000 -> 1950).
  A(h).setLevel(1);
  const hitsBefore = workerLog.bookHits;
  const r = await playGame(h, { random: true });
  assert.equal(workerLog.bookHits, hitsBefore, 'the book is for Ultra only');
  assert.notEqual(r.winner, G(h).human, 'a random mover must lose to Intermediate');
  assert.equal(store.get(NODES_KEY), '1950', 'first adaptive loss must be a plain x0.65 (a leaked Ultra win gives 1572)');
  h.unmount(); clearAllTimers();
}

// ---- 6b. Beginner games are not analysed ----------------------------------------------------------
{
  const h = await mount(10);
  const before = workerLog.analysisStarts;
  const r = await playGame(h);
  assert.equal(r.winner, G(h).human, 'the strong "human" should beat Beginner');
  assert.equal(store.get(NODES_KEY), '16');
  assert.equal(workerLog.analysisStarts, before, 'Beginner games are not analysed');
  h.unmount(); clearAllTimers();
}

// ---- 7. a lost game at Intermediate+ triggers background analysis, and the game keeps working ----
{
  const h = await mount(3000);
  assert.equal(G(h).levelIndex, 1);
  const before = workerLog.analysisStarts;
  let won = false;
  for (let g = 0; g < 4 && !won; g++) { const r = await playGame(h); won = r.winner === G(h).human; }
  assert.ok(won, 'the strong "human" should beat Intermediate within a few games');
  assert.ok(workerLog.analysisStarts > before, 'a lost game must start the mistake analysis worker');
  const done = await runUntil(() => workerLog.analysisTerminated > 0, { maxRounds: 200, settleMs: 200 });
  assert.ok(done, 'analysis worker should finish and be cleaned up');
  const vars = JSON.parse(store.get(STORAGE_KEYS.variations) || '[]');
  console.log(`   analysis finished; ${vars.filter(([, v]) => v.correction).length} correction(s) stored`);
  h.unmount(); clearAllTimers();
}

console.log('CONTROLLER TESTS PASSED (cancel on New Game, crash/throw/hang recovery, Ultra keeps saved rating, streak isolation, analysis trigger)');
process.exit(0);
