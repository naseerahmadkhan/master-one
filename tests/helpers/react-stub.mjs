// Minimal stand-in for React's hooks so the real useMorrisGame hook can run in plain Node.
// Supports exactly what the hook uses: useState, useRef, useEffect, useCallback.
let current = null; // the hook instance being rendered

export function renderHook(hookFn) {
  const inst = { slots: [], idx: 0, hookFn, result: { current: undefined }, dirty: false, mounted: true, cleanups: [] };
  const render = () => {
    current = inst;
    inst.idx = 0;
    inst.result.current = hookFn();
    current = null;
  };
  inst.render = render;
  render();
  // run effects after the first render, like React does after commit
  for (const slot of inst.slots) if (slot && slot.effect) { const c = slot.effect(); if (typeof c === 'function') inst.cleanups.push(c); }
  return { result: inst.result, unmount: () => { inst.mounted = false; inst.cleanups.forEach((c) => c()); } };
}

export function useState(initial) {
  const inst = current;
  const i = inst.idx++;
  if (!inst.slots[i]) {
    inst.slots[i] = { value: typeof initial === 'function' ? initial() : initial };
    inst.slots[i].set = (v) => {
      inst.slots[i].value = typeof v === 'function' ? v(inst.slots[i].value) : v;
      if (inst.mounted) inst.render();
    };
  }
  return [inst.slots[i].value, inst.slots[i].set];
}
export function useRef(initial) {
  const inst = current;
  const i = inst.idx++;
  if (!inst.slots[i]) inst.slots[i] = { ref: { current: initial } };
  return inst.slots[i].ref;
}
export function useCallback(fn, deps) {
  const inst = current;
  const i = inst.idx++;
  const prev = inst.slots[i];
  if (prev && deps && prev.deps && deps.every((d, k) => Object.is(d, prev.deps[k]))) return prev.fn;
  inst.slots[i] = { fn, deps };
  return fn;
}
export function useEffect(fn) {
  const inst = current;
  const i = inst.idx++;
  if (!inst.slots[i]) inst.slots[i] = { effect: fn }; // first render only (the hook's effect has [] deps)
}
export default { useState, useRef, useCallback, useEffect };
