// Failure-path tests for the engine client (no browser needed: fake worker + fake clock).
import assert from 'node:assert/strict';
import { createEngineClient, WATCHDOG_EXTRA_MS } from '../src/game/engineClient.js';

/** Manual clock so the watchdog can be tested without waiting. */
function makeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map();
  return {
    setTimer: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimer: (t) => timers.delete(t),
    advance(ms) {
      now += ms;
      for (const [t, rec] of [...timers]) if (rec.at <= now) { timers.delete(t); rec.fn(); }
    },
  };
}
const tick = () => new Promise((r) => setImmediate(r)); // let async fallbacks finish

function harness(overrides = {}) {
  const clock = makeClock();
  const log = { workers: [], inline: 0, results: [] };
  const client = createEngineClient({
    createWorker: overrides.createWorker || (() => {
      const w = { terminated: false, posted: [], postMessage(m) { w.posted.push(m); }, terminate() { w.terminated = true; } };
      log.workers.push(w);
      return w;
    }),
    runInline: overrides.runInline || (async () => { log.inline++; return { move: 'inline' }; }),
    lastResort: () => ({ move: 'last-resort' }),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { client, clock, log };
}
const reply = (w, data) => w.onmessage({ data });

// 1. normal reply is delivered once and nothing falls back
{
  const { client, log } = harness();
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(f));
  const w = log.workers[0];
  reply(w, { reqId: w.posted[0].reqId, found: { move: 'ok' } });
  reply(w, { reqId: w.posted[0].reqId, found: { move: 'dup' } }); // duplicate must be ignored
  assert.deepEqual(got, [{ move: 'ok' }]);
  assert.equal(log.inline, 0);
}

// 2. worker replies with an error -> inline fallback, worker killed
{
  const { client, log } = harness();
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(f));
  const w = log.workers[0];
  reply(w, { reqId: w.posted[0].reqId, error: 'boom' });
  await tick();
  assert.deepEqual(got, [{ move: 'inline' }]);
  assert.equal(w.terminated, true);
}

// 3. worker error EVENT -> inline fallback (this used to hang the game)
{
  const { client, log } = harness();
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(f));
  log.workers[0].onerror(new Error('crash'));
  await tick();
  assert.deepEqual(got, [{ move: 'inline' }]);
}

// 4. worker never answers -> watchdog fires after maxMs + extra
{
  const { client, clock, log } = harness();
  const got = [];
  client.request({ maxMs: 12000 }, (f) => got.push(f));
  clock.advance(12000 + WATCHDOG_EXTRA_MS - 1);
  await tick();
  assert.equal(got.length, 0, 'must not fire early');
  clock.advance(2);
  await tick();
  assert.deepEqual(got, [{ move: 'inline' }]);
  assert.equal(log.workers[0].terminated, true);
}

// 5. worker cannot be created -> immediate fallback
{
  const { client } = harness({ createWorker: () => { throw new Error('no workers'); } });
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(f));
  await tick();
  assert.deepEqual(got, [{ move: 'inline' }]);
}

// 6. cancel(): later replies and the watchdog are ignored, the busy worker is terminated
{
  const { client, clock, log } = harness();
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(f));
  const w = log.workers[0];
  const reqId = w.posted[0].reqId;
  client.cancel();
  assert.equal(w.terminated, true);
  w.onmessage({ data: { reqId, found: { move: 'late' } } });
  clock.advance(60000);
  await tick();
  assert.equal(got.length, 0);
}

// 7. inline search also fails -> the game still gets a legal move
{
  const { client, log } = harness({ runInline: async () => { throw new Error('inline failed'); } });
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(f));
  reply(log.workers[0], { reqId: log.workers[0].posted[0].reqId, error: 'x' });
  await tick();
  assert.deepEqual(got, [{ move: 'last-resort' }]);
}

// 8. a stale answer (old request id) is ignored; a new request supersedes the old one
{
  const { client, log } = harness();
  const got = [];
  client.request({ maxMs: 1000 }, (f) => got.push(['first', f]));
  const firstWorker = log.workers[0];
  const firstId = firstWorker.posted[0].reqId;
  client.request({ maxMs: 1000 }, (f) => got.push(['second', f])); // cancels the first
  assert.equal(firstWorker.terminated, true);
  firstWorker.onmessage({ data: { reqId: firstId, found: { move: 'stale' } } });
  const w2 = log.workers[1];
  reply(w2, { reqId: w2.posted[0].reqId, found: { move: 'fresh' } });
  assert.deepEqual(got, [['second', { move: 'fresh' }]]);
}

console.log('ENGINE CLIENT TESTS PASSED (reply, error, error event, watchdog, no worker, cancel, inline failure, stale/superseded)');
