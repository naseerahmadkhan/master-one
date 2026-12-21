// Fake browser pieces for the controller test: localStorage, a controllable clock, and a Worker
// that runs the REAL engine / analysis worker code in-process.
import { register } from 'node:module';
register('./react-resolver.mjs', import.meta.url);

import fs from 'node:fs';
export const store = new Map();

// Serve the real files from public/ so the worker loads the genuine tablebase and opening book.
globalThis.fetch = async (url) => {
  const file = new URL('../../public' + url, import.meta.url);
  if (!fs.existsSync(file)) return { ok: false, status: 404 };
  const buf = fs.readFileSync(file);
  return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), json: async () => JSON.parse(buf.toString('utf8')) };
};
globalThis.window = { localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };

// ---- controllable timers --------------------------------------------------------------------
const timers = new Map();
let timerId = 0;
let virtualNow = 0;
globalThis.setTimeout = (fn, ms = 0) => { timers.set(++timerId, { at: virtualNow + ms, fn }); return timerId; };
globalThis.clearTimeout = (id) => timers.delete(id);
const realDelay = (ms) => new Promise((r) => setImmediate(() => setTimeout.real(r, ms)));
setTimeout.real = (fn, ms) => globalThis.__realSetTimeout(fn, ms);
globalThis.__realSetTimeout = (await import('node:timers')).setTimeout;
/** Let real work (worker searches) finish, then fire the earliest due timer; repeat until idle. */
export async function runUntil(predicate, { maxRounds = 400, settleMs = 120 } = {}) {
  for (let i = 0; i < maxRounds; i++) {
    if (predicate()) return true;
    await realDelay(settleMs);
    if (predicate()) return true;
    const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) continue;
    timers.delete(next[0]);
    virtualNow = Math.max(virtualNow, next[1].at);
    next[1].fn();
  }
  return predicate();
}
export const pendingTimers = () => timers.size;
export const clearAllTimers = () => timers.clear();

// ---- fake Worker running the real worker modules --------------------------------------------
const handlers = []; // [engine, analysis] in import order
const selfObj = {
  set onmessage(fn) { handlers.push(fn); },
  postMessage(msg) { if (msg && msg.found && msg.found.fromBook) workerLog.bookHits++; const w = route(msg); if (w && w.onmessage) queueMicrotask(() => w.onmessage({ data: structuredClone(msg) })); },
};
globalThis.self = selfObj;
await import('../../src/engine/engine.worker.js'); // handlers[0]
await import('../../src/engine/analysis.worker.js'); // handlers[1]

const live = { engine: null, analysis: null };
const route = (msg) => ('reqId' in msg ? live.engine : live.analysis);

export const behaviour = { engine: 'normal' }; // 'normal' | 'error' | 'hang' | 'throw'
export const workerLog = { engineStarts: 0, analysisStarts: 0, terminated: 0, analysisTerminated: 0, bookHits: 0 };

export class FakeWorker {
  constructor(url) {
    const isAnalysis = String(url).includes('analysis');
    if (!isAnalysis && behaviour.engine === 'throw') throw new Error('Workers unavailable');
    this.kind = isAnalysis ? 'analysis' : 'engine';
    live[this.kind] = this;
    if (isAnalysis) workerLog.analysisStarts++; else workerLog.engineStarts++;
    this.dead = false;
  }
  postMessage(data) {
    if (this.dead) return;
    if (this.kind === 'engine') {
      if (behaviour.engine === 'hang') return; // never answers
      if (behaviour.engine === 'error') { queueMicrotask(() => this.onmessage && this.onmessage({ data: { reqId: data.reqId, id: data.id, error: 'simulated crash' } })); return; }
      handlers[0]({ data: structuredClone(data) });
    } else {
      handlers[1]({ data: structuredClone(data) });
    }
  }
  terminate() { this.dead = true; workerLog.terminated++; if (this.kind === 'analysis') workerLog.analysisTerminated++; if (live[this.kind] === this) live[this.kind] = null; }
}
globalThis.Worker = FakeWorker;
const origOnMessage = null;
