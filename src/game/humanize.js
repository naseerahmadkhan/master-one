// Human-like pacing so the engine does not move at a machine-regular rhythm.
import { THINK } from '../config.js';

const between = (lo, hi, random) => lo + random() * (hi - lo);

// How long the engine should take before it plays (milliseconds).
export function thinkTime(found, random = Math.random) {
  if (!found || found.forced) return between(THINK.forcedMin, THINK.forcedMax, random);
  let t = between(THINK.min, THINK.max, random);
  if (found.move && found.move.remove >= 0) t -= THINK.captureCut * random(); // obvious mill
  if (found.candidates <= 2 && found.moveCount > 6) t += THINK.sharpAdd * random(); // few good moves: think
  if (random() < THINK.longChance) t += between(THINK.longMin, THINK.longMax, random);
  return Math.max(THINK.forcedMin, Math.min(THINK.cap, t));
}

// How long the piece takes to slide to its destination.
export const slideTime = (random = Math.random) => between(THINK.slideMin, THINK.slideMax, random);
