/**
 * Engine client: runs ONE search at a time in a Web Worker and guarantees that every request
 * is answered, even when the worker crashes, throws, hangs or cannot be created.
 *
 * Why it exists: the game controller used to ignore worker failures, which left the board stuck
 * on "thinking" forever. Keeping this logic out of React also makes it testable in plain Node.
 *
 * Failure handling (all lead to the same place - a slower inline search, then a legal move):
 *   1. worker creation throws          -> fallback right away
 *   2. worker replies with an error    -> fallback
 *   3. worker raises an error event    -> fallback
 *   4. worker never replies (watchdog) -> fallback after maxMs + WATCHDOG_EXTRA_MS
 *   5. the inline search itself fails  -> `lastResort` picks any legal move
 */

/** Extra time allowed beyond a search's own time cap before the worker is declared hung. */
export const WATCHDOG_EXTRA_MS = 8000;

/**
 * @param {object} deps
 * @param {() => Worker} deps.createWorker   Builds a fresh worker (may throw).
 * @param {(request: object, reason: string) => Promise<object>} deps.runInline
 *        Slower main-thread search used when the worker fails.
 * @param {(request: object) => object} deps.lastResort  Returns a legal move result with no search.
 * @param {Function} [deps.setTimer]    Injectable for tests.
 * @param {Function} [deps.clearTimer]  Injectable for tests.
 */
export function createEngineClient({ createWorker, runInline, lastResort, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let worker = null;
  let pending = null; // the single in-flight real request
  let ponderReqId = 0; // non-null while a background TT warm-up is running
  let nextReqId = 0;

  function terminateWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }

  /** Deliver a result exactly once and forget the request. */
  function settle(p, found) {
    if (p.settled) return;
    p.settled = true;
    clearTimer(p.timer);
    if (pending === p) pending = null;
    p.onResult(found);
  }

  /** Worker path failed: drop it, search inline, and as a last resort just play a legal move. */
  async function fallback(p, reason) {
    if (p.settled || p.fallingBack) return;
    p.fallingBack = true;
    terminateWorker();
    let found = null;
    try {
      found = await runInline(p.request, reason);
    } catch {
      found = null;
    }
    if (!found || !found.move) found = lastResort(p.request);
    settle(p, found);
  }

  function ensureWorker() {
    if (worker) return worker;
    const w = createWorker();
    w.onmessage = (event) => {
      const { reqId, found, error, ponder } = event.data || {};
      if (ponder || reqId === ponderReqId) {
        if (reqId === ponderReqId) ponderReqId = 0;
        return; // background TT warm-up finished cleanly; keep worker alive!
      }
      if (!pending || pending.reqId !== reqId) return; // stale answer from an abandoned request
      if (error) fallback(pending, 'worker error: ' + error);
      else settle(pending, found);
    };
    w.onerror = () => {
      if (pending) fallback(pending, 'worker error event');
    };
    worker = w;
    return w;
  }

  /**
   * Start a search. Any request still in flight is abandoned silently.
   * @param {object} request  Payload sent to the worker (a `reqId` is added).
   * @param {(found: object) => void} onResult  Called exactly once with the search result.
   */
  function request(req, onResult) {
    if (pending || ponderReqId !== 0) {
      // Worker is busy (real search or in-flight ponder); terminate so we never queue behind it.
      cancel();
    }
    const p = { reqId: ++nextReqId, request: req, onResult, settled: false, fallingBack: false, timer: null };
    pending = p;
    p.timer = setTimer(() => fallback(p, 'watchdog timeout'), (req.maxMs || 0) + WATCHDOG_EXTRA_MS);
    try {
      ensureWorker().postMessage({ ...req, reqId: p.reqId });
    } catch {
      fallback(p, 'worker unavailable');
    }
  }

  /** Abandon the current search (e.g. New Game). The busy worker is killed, not queued behind. */
  /** Warm the worker's transposition table during the human's turn (best-effort, never blocks UI). */
  function ponder(req) {
    if (pending || ponderReqId !== 0) return;
    const reqId = ++nextReqId;
    ponderReqId = reqId;
    try {
      ensureWorker().postMessage({ ...req, reqId, ponder: true });
    } catch {
      ponderReqId = 0;
    }
  }

  function cancel() {
    ponderReqId = 0;
    if (pending) {
      pending.settled = true;
      clearTimer(pending.timer);
      pending = null;
    }
    terminateWorker();
  }

  return { request, ponder, cancel, dispose: cancel };
}
