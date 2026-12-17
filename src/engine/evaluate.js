// Static evaluation, from the point of view of the side to move.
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
        if (flying) threats++;
        else {
          for (const n of ADJACENT[emptyPoint]) {
            if (b[n] === color && !line.includes(n)) {
              threats++;
              break;
            }
          }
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
  return { material: s.onBoard[color] + s.hand[color], mills, twos, threats, junction, mobility, blocked, openMills };
}

export function evaluate(s, weights = EVAL) {
  const me = sideFeatures(s, s.turn);
  const opp = sideFeatures(s, other(s.turn));
  return (
    weights.material * (me.material - opp.material) +
    weights.closedMill * (me.mills - opp.mills) +
    weights.twoInRow * (me.twos - opp.twos) +
    weights.threat * (me.threats - opp.threats) +
    weights.mobility * (me.mobility - opp.mobility) +
    weights.blocked * (opp.blocked - me.blocked) +
    weights.openMill * (me.openMills - opp.openMills) +
    weights.junction * (me.junction - opp.junction)
  );
}
