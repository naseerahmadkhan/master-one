// Human-like pacing so the engine does not move at a machine-regular rhythm.
// Cyberdemon mode swaps human-like pacing for weaponized pacing: instant snap-captures
// on blunders and deliberate dread pauses on forced wins or quiet killer moves.
import { CYBERDEMON_THINK, THINK } from '../config.js';

const between = (lo, hi, random) => lo + random() * (hi - lo);

// How long the engine should take before it plays (milliseconds).
export function thinkTime(found, random = Math.random, options = {}) {
  const { cyberdemon = false, prevScore = null } = options || {};

  if (cyberdemon && found) {
    const isCapture = Boolean(found.move && found.move.remove >= 0);
    if (isCapture) {
      return between(CYBERDEMON_THINK.punishMin, CYBERDEMON_THINK.punishMax, random);
    }

    const isForcedWin = typeof found.score === 'number' && found.score > 29000;
    if (isForcedWin) {
      return between(CYBERDEMON_THINK.dreadMin, CYBERDEMON_THINK.dreadMax, random);
    }

    const bigJump = typeof prevScore === 'number' && typeof found.score === 'number'
      && (found.score - prevScore) >= CYBERDEMON_THINK.punishScoreJump;
    if (bigJump) {
      return between(CYBERDEMON_THINK.punishMin, CYBERDEMON_THINK.punishMax, random);
    }

    // Only a lone good move played while clearly winning counts (measured: without the score condition 55% of
    // all moves paused for 2.5-3.5 s, because most positions have a single best move).
    const winning = typeof found.score === 'number' && found.score > CYBERDEMON_THINK.coldThreshold;
    const isQuietKiller = !found.forced && !found.fromBook && found.candidates === 1 && found.moveCount > 4 && winning;
    if (isQuietKiller) {
      return between(CYBERDEMON_THINK.dreadMin, CYBERDEMON_THINK.dreadMax, random);
    }

    if (found.forced) return between(CYBERDEMON_THINK.punishMin, CYBERDEMON_THINK.punishMax, random);
    const cold = typeof found.score === 'number' && found.score > CYBERDEMON_THINK.coldThreshold;
    let t = between(THINK.min, THINK.max, random);
    if (!cold && random() < THINK.longChance) t += between(THINK.longMin, THINK.longMax, random);
    return Math.max(CYBERDEMON_THINK.punishMin, Math.min(THINK.cap, t));
  }

  if (!found || found.forced) return between(THINK.forcedMin, THINK.forcedMax, random);
  let t = between(THINK.min, THINK.max, random);
  if (found.move && found.move.remove >= 0) t -= THINK.captureCut * random(); // obvious mill
  if (found.candidates <= 2 && found.moveCount > 6) t += THINK.sharpAdd * random(); // few good moves: think
  if (random() < THINK.longChance) t += between(THINK.longMin, THINK.longMax, random);
  return Math.max(THINK.forcedMin, Math.min(THINK.cap, t));
}

// How long the piece takes to slide to its destination.
export const slideTime = (random = Math.random) => between(THINK.slideMin, THINK.slideMax, random);
