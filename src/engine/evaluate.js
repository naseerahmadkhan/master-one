/**
 * Static board evaluation from the perspective of the side to move.
 * Combines:
 *   - Gasser (1996, Sec. 4.2 & Fig. 14): 3-stone traps and opening junction focus
 *   - Gevay & Danner (arXiv:1408.0032v3): conservative pressure-draw bias
 *   - Midgame & endgame tactics: sliding double-mill hinges, forks, blockade cliffs,
 *     locked-mill penalties, and ring-symmetric dead-end corner penalties
 *
 * Strictly invariant under all 32 canonical symmetries (16 spatial incl. ring swap x color swap).
 */
import { MILLS, ADJACENT, JUNCTIONS, EMPTY, POINT_COUNT, other } from './board.js';
import { isFlying } from './rules.js';
import { EVAL, EVAL_TUNING } from '../config.js';

const OUTER_CORNERS = [0, 2, 4, 6];
const INNER_CORNERS = [16, 18, 20, 22];

function sideFeatures(s, color) {
  const b = s.board;
  const flying = isFlying(s, color);
  const placing = s.hand[color] > 0;
  let mills = 0;
  let twos = 0;
  let threats = 0;
  // Empty points where this side could complete a mill next turn, and for each such point
  // EVERY line that would be completed there. Keeping all lines (not just the first found)
  // makes the fork test independent of the order in which MILLS is scanned.
  const threatTargets = [];
  const threatLines = []; // threatLines[i] = lines completed at threatTargets[i]
  const closedMillPieces = new Set();
  const twoEmptyPoints = new Set();
  let junction = 0;
  let mobility = 0;
  let blocked = 0;
  let openMills = 0;
  let lockedMills = 0;
  let doubleMills = 0;

  const recordThreat = (point, line) => {
    const i = threatTargets.indexOf(point);
    if (i < 0) {
      threatTargets.push(point);
      threatLines.push([line]);
    } else {
      threatLines[i].push(line);
    }
  };

  for (const line of MILLS) {
    let mine = 0;
    let empty = 0;
    let emptyPoint = -1;
    for (const p of line) {
      if (b[p] === color) mine++;
      else if (b[p] === EMPTY) {
        empty++;
        emptyPoint = p;
      }
    }
    if (mine === 3) {
      mills++;
      let canOpen = flying;
      for (const p of line) {
        if (!placing) closedMillPieces.add(p);
        if (!canOpen) {
          for (const n of ADJACENT[p]) {
            if (b[n] === EMPTY) {
              canOpen = true;
              break;
            }
          }
        }
      }
      if (canOpen) {
        if (!placing) openMills++;
      } else {
        lockedMills++;
      }
    } else if (mine === 2 && empty === 1) {
      twos++;
      twoEmptyPoints.add(emptyPoint);
      if (placing) {
        threats++;
        recordThreat(emptyPoint, line);
      } else {
        let canClose = flying;
        if (!canClose) {
          for (const n of ADJACENT[emptyPoint]) {
            if (b[n] === color && !line.includes(n)) {
              canClose = true;
              break;
            }
          }
        }
        if (canClose) {
          threats++;
          recordThreat(emptyPoint, line);
        }
      }
    }
  }

  // Sliding double-mill hinge: a piece inside a closed mill can slide into an empty
  // square that completes another 2-in-a-row mill.
  if (!placing && closedMillPieces.size > 0 && twoEmptyPoints.size > 0) {
    for (const emptyPt of twoEmptyPoints) {
      for (const n of ADJACENT[emptyPt]) {
        if (closedMillPieces.has(n)) {
          doubleMills++;
          break;
        }
      }
    }
  }

  for (const p of JUNCTIONS) if (b[p] === color) junction++;

  let outerCorners = 0;
  let innerCorners = 0;
  for (const p of OUTER_CORNERS) if (b[p] === color) outerCorners++;
  for (const p of INNER_CORNERS) if (b[p] === color) innerCorners++;

  if (flying) {
    for (let p = 0; p < POINT_COUNT; p++) if (b[p] === EMPTY) mobility++;
  } else {
    for (let p = 0; p < POINT_COUNT; p++) {
      if (b[p] !== color) continue;
      let free = 0;
      for (const n of ADJACENT[p]) if (b[n] === EMPTY) free++;
      mobility += free;
      if (free === 0) blocked++;
    }
  }

  return {
    hand: s.hand[color],
    material: s.onBoard[color] + s.hand[color],
    mills,
    twos,
    threats,
    threatTargets,
    threatLines,
    junction,
    mobility,
    blocked,
    openMills,
    lockedMills,
    doubleMills,
    outerCorners,
    innerCorners,
    flying,
    placing,
  };
}

/**
 * True when the attacker has two DIFFERENT target points whose completing lines share no
 * point, so one defensive move cannot stop both. Every line at each target is tried.
 */
function hasDisjointThreats(attacker) {
  const groups = attacker.threatLines;
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      for (const a of groups[i]) {
        for (const b of groups[j]) {
          if (!a.some((p) => b.includes(p))) return true;
        }
      }
    }
  }
  return false;
}

function forkThreatScore(attacker, defender) {
  if (attacker.threatTargets.length < 2) return 0;
  const f = EVAL_TUNING.fork;
  const disjoint = hasDisjointThreats(attacker);
  if (defender.flying) {
    if (disjoint) return f.flyingDisjoint;
    if (defender.threats === 0) return f.flyingNoCounter;
    return 0;
  }
  if (!attacker.placing && !defender.placing) {
    if (disjoint) return defender.threats === 0 ? f.midDisjointNoCounter : f.midDisjointCounter;
    if (defender.threats === 0) return f.midOverlapNoCounter;
    return 0;
  }
  if (defender.threats === 0) return disjoint ? f.placeDisjointNoCounter : f.placeOverlapNoCounter;
  return 0;
}

function pressureDrawBias(attacker, defender) {
  if (!defender.flying) return 0;
  const p = EVAL_TUNING.pressureDraw;
  let bonus = 0;
  if (attacker.material >= 6) bonus = p.sixPlus;
  else if (attacker.material === 5) bonus = p.five;
  else if (attacker.material === 4) bonus = p.four;
  if (bonus > 0 && defender.threats === 0) bonus += p.noCounterThreatBonus;
  return bonus;
}

function blockadePenalty(side) {
  if (side.flying) return 0;
  const scales = EVAL_TUNING.latePlacementBlockadeScales;
  const scale = side.hand < scales.length ? scales[side.hand] : 0;
  if (scale === 0) return 0;
  const cliff = EVAL_TUNING.blockadeCliff;
  const base = side.mobility < cliff.length ? cliff[side.mobility] : 0;
  return base * scale;
}

function cornerSaturationPenalty(side) {
  const free = EVAL_TUNING.cornerFreeThreshold;
  const per = EVAL_TUNING.cornerPenaltyPerExtra;
  return (Math.max(0, side.outerCorners - free) + Math.max(0, side.innerCorners - free)) * per;
}

/**
 * Evaluate a board state for the side to move.
 * @param {object} s - Game state.
 * @param {object} [weights=EVAL] - Feature weight profile.
 * @returns {number} Score where positive favors `s.turn`.
 */
export function evaluate(s, weights = EVAL) {
  const me = sideFeatures(s, s.turn);
  const opp = sideFeatures(s, other(s.turn));
  const os = EVAL_TUNING.openingScales;

  const opening = s.hand[1] > 0 || s.hand[2] > 0;
  const millWeight = opening ? weights.closedMill * os.closedMill : weights.closedMill;
  const junctionWeight = opening ? weights.junction * os.junction : weights.junction;
  const threatWeight = opening ? weights.threat * os.threat : weights.threat;
  const mobWeight = opening ? weights.mobility * os.mobility : weights.mobility;
  const blkWeight = opening ? weights.blocked * os.blocked : weights.blocked * EVAL_TUNING.midgameBlockedScale;

  const totalPieces = me.material + opp.material;
  const endgameThreatMultiplier =
    totalPieces <= EVAL_TUNING.endgamePieceThreshold ? EVAL_TUNING.endgameThreatMultiplier : 1.0;

  let score =
    weights.material * (me.material - opp.material) +
    millWeight * (me.mills - opp.mills) +
    weights.twoInRow * (me.twos - opp.twos) +
    threatWeight * endgameThreatMultiplier * (me.threats - opp.threats) +
    mobWeight * (me.mobility - opp.mobility) +
    blkWeight * (opp.blocked - me.blocked) +
    weights.openMill * (me.openMills - opp.openMills) +
    junctionWeight * (me.junction - opp.junction);

  if (!opening) {
    score += EVAL_TUNING.doubleMillHingeBonus * (me.doubleMills - opp.doubleMills);
  }

  const f = EVAL_TUNING.fork;
  const oppFork = forkThreatScore(opp, me);
  const myFork = forkThreatScore(me, opp);
  if (oppFork > 0 && me.threats === 0) {
    score -= oppFork + f.defensiveMargin;
  } else if (myFork > 0 && opp.threats === 0) {
    score += myFork;
  } else {
    score += (myFork - oppFork) * f.contestedScale;
  }

  // Apply blockade & locked-mill penalties smoothly during late placement (hand <= 3)
  // so the engine never walks blindly into a zero-move trap on ply 18.
  const lockedScale = opening ? EVAL_TUNING.openingLockedMillScale : 1.0;
  score += blockadePenalty(opp) - blockadePenalty(me);
  score += EVAL_TUNING.lockedMillPenalty * lockedScale * (opp.lockedMills - me.lockedMills);

  if (!opening) {
    score += pressureDrawBias(me, opp) - pressureDrawBias(opp, me);
  }

  score += cornerSaturationPenalty(opp) - cornerSaturationPenalty(me);

  return score;
}
