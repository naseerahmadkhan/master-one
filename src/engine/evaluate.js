// Static evaluation, from the point of view of the side to move.
// Includes Gasser (1996) insights:
//   - Section 4.2: instant 3-stone double-open-mill trap detection (helps 4v3/5v3 too)
//   - Section 6.2 (Figure 14): reduce closed-mill chase bias & favor junction flexibility in opening
// Includes Gevay & Danner (arXiv:1408.0032v3) insight:
//   - Gentle pressure-draw bias favoring asymmetric 6+/5+ vs 3-stone states over passive draws
import { MILLS, ADJACENT, JUNCTIONS, EMPTY, POINT_COUNT, other } from './board.js';
import { isFlying } from './rules.js';
import { EVAL } from '../config.js';

function sideFeatures(s, color) {
  const b = s.board;
  const flying = isFlying(s, color);
  const placing = s.hand[color] > 0;
  let mills = 0;
  let twos = 0;
  let threats = 0; // two in a row whose third point one of our pieces can reach next move
  let threatTargets = []; // distinct empty squares that immediately close a mill
  let threatLines = []; // lines contributing to immediate threats
  let junction = 0;
  let mobility = 0;
  let blocked = 0;
  let openMills = 0; // closed mills that can be opened and closed again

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
      if (!placing && !flying) {
        for (const p of line) {
          let free = false;
          for (const n of ADJACENT[p]) if (b[n] === EMPTY) free = true;
          if (free) {
            openMills++;
            break;
          }
        }
      }
    } else if (mine === 2 && empty === 1) {
      twos++;
      if (!placing) {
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
          if (!threatTargets.includes(emptyPoint)) {
            threatTargets.push(emptyPoint);
          }
          threatLines.push(line);
        }
      }
    }
  }
  for (const p of JUNCTIONS) if (b[p] === color) junction++;

  if (!placing) {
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
    flying,
  };
}

// Gasser (1996, Section 4.2): detects forced 2-ply trap against a 3-stone defender
// when attacker has two immediate open mill threats on different target squares
// (especially disjoint lines with no stones in common), and defender can't close a mill now.
function hasDoubleThreatTrap(attacker, defender) {
  if (!defender.flying) return false;
  if (attacker.threatTargets.length < 2) return false;
  // Disjoint threat lines (no common occupied stone) cannot both be blocked or broken easily.
  for (let i = 0; i < attacker.threatLines.length; i++) {
    for (let j = i + 1; j < attacker.threatLines.length; j++) {
      const a = attacker.threatLines[i];
      const b = attacker.threatLines[j];
      const disjoint = !a.some((p) => b.includes(p));
      if (disjoint) return true;
    }
  }
  // Even overlapping threats are deadly if the 3-stone defender cannot close a mill immediately.
  return defender.threats === 0;
}

export function evaluate(s, weights = EVAL) {
  const me = sideFeatures(s, s.turn);
  const opp = sideFeatures(s, other(s.turn));

  // Gasser (1996, Fig. 14): during placement, avoid blindly chasing early closed mills;
  // prioritize flexible junction control instead.
  const opening = s.hand[1] > 0 || s.hand[2] > 0;
  const millWeight = opening ? weights.closedMill * 0.45 : weights.closedMill;
  const junctionWeight = opening ? weights.junction * 1.8 : weights.junction;

  let score =
    weights.material * (me.material - opp.material) +
    millWeight * (me.mills - opp.mills) +
    weights.twoInRow * (me.twos - opp.twos) +
    weights.threat * (me.threats - opp.threats) +
    weights.mobility * (me.mobility - opp.mobility) +
    weights.blocked * (opp.blocked - me.blocked) +
    weights.openMill * (me.openMills - opp.openMills) +
    junctionWeight * (me.junction - opp.junction);

  if (hasDoubleThreatTrap(opp, me) && me.threats === 0) {
    score -= 420;
  } else if (hasDoubleThreatTrap(me, opp) && opp.threats === 0) {
    score += 360;
  }

  if (!opening) {
    score += pressureDrawBias(me, opp) - pressureDrawBias(opp, me);
  }

  return score;
}

// Conservative pressure-draw tie-breaker inspired by Gevay & Danner's stone-difference
// heuristic (e.g. steering toward 6 vs 3 pressure subspaces). Kept well below material (100)
// and double-threat traps (360/420) so it never overrides concrete tactics.
function pressureDrawBias(attacker, defender) {
  if (!defender.flying) return 0;
  let bonus = 0;
  if (attacker.material >= 6) bonus = 16;
  else if (attacker.material === 5) bonus = 10;
  else if (attacker.material === 4) bonus = 4;
  if (bonus > 0 && defender.threats === 0) bonus += 4;
  return bonus;
}
