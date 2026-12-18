// Static evaluation, from the point of view of the side to move.
// Combines:
//   - Gasser (1996, Sec. 4.2 & Fig. 14): 3-stone traps + opening junction focus
//   - Gevay & Danner (arXiv:1408.0032v3): conservative pressure-draw bias
//   - Midgame killer defense/attack: live placement/midgame forks & sliding double-mill hinges
import { MILLS, ADJACENT, JUNCTIONS, EMPTY, POINT_COUNT, other } from './board.js';

// 2-neighbor dead-end corners (vulnerable to suffocation blockades).
const OUTER_CORNERS = [0, 2, 4, 6];
const INNER_CORNERS = [16, 18, 20, 22];
import { isFlying } from './rules.js';
import { EVAL } from '../config.js';

function sideFeatures(s, color) {
  const b = s.board;
  const flying = isFlying(s, color);
  const placing = s.hand[color] > 0;
  let mills = 0;
  let twos = 0;
  let threats = 0; // immediate mill-closing threats next move (placement or moving)
  const threatTargets = []; // distinct empty squares that immediately close a mill
  const threatLines = []; // lines contributing to immediate threats
  const closedMillPieces = new Set(); // pieces currently inside a closed mill
  const twoEmptyPoints = new Set(); // empty points that complete a 2-in-a-row line
  let junction = 0;
  let mobility = 0;
  let blocked = 0;
  let openMills = 0; // closed mills with at least one movable stone
  let lockedMills = 0; // closed mills with ZERO legal exits (dead-weight blockade traps)
  let doubleMills = 0; // active sliding hinge: moving a closed-mill piece into a 2-in-a-row closes a new mill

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
      if (!placing) {
        let canOpen = flying;
        for (const p of line) {
          closedMillPieces.add(p);
          if (!canOpen) {
            for (const n of ADJACENT[p]) {
              if (b[n] === EMPTY) {
                canOpen = true;
                break;
              }
            }
          }
        }
        if (canOpen) openMills++;
        else lockedMills++;
      }
    } else if (mine === 2 && empty === 1) {
      twos++;
      twoEmptyPoints.add(emptyPoint);
      if (placing) {
        // In placement, any open 2-in-a-row is an immediate threat (unless blocked).
        threats++;
        if (!threatTargets.includes(emptyPoint)) threatTargets.push(emptyPoint);
        threatLines.push(line);
      } else {
        let canClose = false;
        if (flying) {
          canClose = true;
        } else {
          for (const n of ADJACENT[emptyPoint]) {
            if (b[n] === color && !line.includes(n)) {
              canClose = true;
              break;
            }
          }
        }
        if (canClose) {
          threats++;
          if (!threatTargets.includes(emptyPoint)) threatTargets.push(emptyPoint);
          threatLines.push(line);
        }
      }
    }
  }

  // Detect live midgame sliding double-mill hinges: a piece inside a closed mill
  // is adjacent to an empty square that completes another 2-in-a-row mill.
  if (!placing && closedMillPieces.size > 0 && twoEmptyPoints.size > 0) {
    for (const emptyPt of twoEmptyPoints) {
      let hingeCount = 0;
      for (const n of ADJACENT[emptyPt]) {
        if (closedMillPieces.has(n)) {
          hingeCount++;
          break;
        }
      }
      if (hingeCount > 0) doubleMills++;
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

function hasDisjointThreats(attacker) {
  for (let i = 0; i < attacker.threatLines.length; i++) {
    for (let j = i + 1; j < attacker.threatLines.length; j++) {
      if (!attacker.threatLines[i].some((p) => attacker.threatLines[j].includes(p))) {
        return true;
      }
    }
  }
  return false;
}

// Detects forced 2-ply fork traps in BOTH endgames (3-stone flying) AND midgame/placement:
// 2+ distinct immediate mill-closing squares when the defender cannot counter-mill.
function forkThreatScore(attacker, defender) {
  if (attacker.threatTargets.length < 2) return 0;
  const disjoint = hasDisjointThreats(attacker);
  if (defender.flying) {
    // Gasser (1996, Sec. 4.2): lethal trap against 3-stone defender.
    if (disjoint) return 380;
    if (defender.threats === 0) return 340;
    return 0;
  }
  if (!attacker.placing && !defender.placing) {
    // Midgame double-threat fork (can't block both distinct squares in one move).
    if (disjoint) return defender.threats === 0 ? 210 : 95;
    if (defender.threats === 0) return 140;
    return 0;
  }
  // Placement double-threat fork (massive tempo loss if opponent isn't already threatening a mill).
  if (defender.threats === 0) return disjoint ? 115 : 80;
  return 0;
}

// Conservative pressure-draw tie-breaker inspired by Gevay & Danner's stone-difference
// heuristic (e.g. steering toward 6 vs 3 pressure subspaces). Kept well below material (100)
// and tactical traps so it never overrides concrete tactics.
function pressureDrawBias(attacker, defender) {
  if (!defender.flying) return 0;
  let bonus = 0;
  if (attacker.material >= 6) bonus = 16;
  else if (attacker.material === 5) bonus = 10;
  else if (attacker.material === 4) bonus = 4;
  if (bonus > 0 && defender.threats === 0) bonus += 4;
  return bonus;
}

export function evaluate(s, weights = EVAL) {
  const me = sideFeatures(s, s.turn);
  const opp = sideFeatures(s, other(s.turn));

  // Gasser (1996, Fig. 14): during placement, avoid blindly chasing early closed mills;
  // prioritize flexible junction control instead.
  const opening = s.hand[1] > 0 || s.hand[2] > 0;
  const millWeight = opening ? weights.closedMill * 0.45 : weights.closedMill;
  const junctionWeight = opening ? weights.junction * 1.8 : weights.junction;
  const threatWeight = opening ? weights.threat * 0.55 : weights.threat;
  const mobWeight = opening ? weights.mobility * 0.5 : weights.mobility;
  const blkWeight = opening ? weights.blocked * 0.7 : weights.blocked * 1.4;

  // FIX: Add endgame threat multiplier (2.5x when total pieces <= 6)
  const totalOnBoard = me.material + opp.material;
  const isEndgame = totalOnBoard <= 6;
  const endgameThreatMultiplier = isEndgame ? 2.5 : 1.0;

  let score =
    weights.material * (me.material - opp.material) +
    millWeight * (me.mills - opp.mills) +
    weights.twoInRow * (me.twos - opp.twos) +
    (threatWeight * endgameThreatMultiplier) * (me.threats - opp.threats) +
    mobWeight * (me.mobility - opp.mobility) +
    blkWeight * (opp.blocked - me.blocked) +
    weights.openMill * (me.openMills - opp.openMills) +
    junctionWeight * (me.junction - opp.junction);

  // Midgame sliding double-mill hinge: devastating if left unchecked (kills a stone every turn).
  if (!opening) {
    score += 185 * (me.doubleMills - opp.doubleMills);
  }

  // Fork / double-threat traps across placement, midgame, and 3-stone endgame.
  const oppFork = forkThreatScore(opp, me);
  const myFork = forkThreatScore(me, opp);
  if (oppFork > 0 && me.threats === 0) {
    // Slightly heavier penalty for walking into an opponent's trap than reward for chasing one.
    score -= oppFork + 40;
  } else if (myFork > 0 && opp.threats === 0) {
    score += myFork;
  } else {
    score += (myFork - oppFork) * 0.65;
  }

  // Non-linear blockade danger: squeezing a non-flying side to <=3 legal moves is critical.
  if (!opening) {
    score += blockadePenalty(opp) - blockadePenalty(me);
    score += 24 * (opp.lockedMills - me.lockedMills);
  }

  // Discourage piling 3+ stones onto 2-neighbor dead-end corners of the same ring.
  const myCornerPen = Math.max(0, me.outerCorners - 2) * 14 + Math.max(0, me.innerCorners - 2) * 12;
  const oppCornerPen = Math.max(0, opp.outerCorners - 2) * 14 + Math.max(0, opp.innerCorners - 2) * 12;
  score += oppCornerPen - myCornerPen;

  if (!opening) {
    score += pressureDrawBias(me, opp) - pressureDrawBias(opp, me);
  }

  return score;
}

// Steep penalty when a non-flying side runs out of legal moves (prevents corner-trap blockades).
function blockadePenalty(side) {
  if (side.flying || side.placing) return 0;
  if (side.mobility === 0) return 300;
  if (side.mobility === 1) return 110;
  if (side.mobility === 2) return 50;
  if (side.mobility === 3) return 18;
  return 0;
}
