// Game rules: state, legal moves, applying and undoing moves, game result.
import { ADJACENT, MILLS_BY_POINT, SYMMETRIES, EMPTY, WHITE, POINT_COUNT, other } from './board.js';
import { RULES } from '../config.js';

// A move is { from, to, remove }.  from = -1 means "place from hand",
// remove = -1 means "no capture".

export function createState() {
  return {
    board: new Array(POINT_COUNT).fill(EMPTY),
    hand: [0, 9, 9], // pieces still to place, indexed by colour
    onBoard: [0, 0, 0],
    turn: WHITE,
    quiet: 0, // moving plies since the last capture or placement
  };
}

export function cloneState(s) {
  return {
    board: s.board.slice(),
    hand: s.hand.slice(),
    onBoard: s.onBoard.slice(),
    turn: s.turn,
    quiet: s.quiet,
  };
}

export const totalPieces = (s, color) => s.onBoard[color] + s.hand[color];

// Exact orientation key (used for threefold repetition checks in real play).
export function positionKey(s) {
  return s.board.join('') + s.turn + s.hand[1] + s.hand[2];
}

// Symmetry-normalized canonical key (up to 32-fold reduction):
// combines Gasser's (1996) 16 board symmetries with Gevay & Danner's (arXiv:1408.0032v3)
// 2x color-swap symmetry by always normalizing the side to move as WHITE (1).
// Negamax scores and move indices remain directly reusable across both colors.
export function canonicalPosition(s) {
  const b = s.board;
  const swapColors = s.turn !== WHITE;
  const myHand = swapColors ? s.hand[2] : s.hand[1];
  const oppHand = swapColors ? s.hand[1] : s.hand[2];
  let bestKey = null;
  let bestSym = 0;
  for (let sym = 0; sym < SYMMETRIES.length; sym++) {
    const perm = SYMMETRIES[sym];
    let str = '';
    if (swapColors) {
      for (let i = 0; i < POINT_COUNT; i++) {
        const c = b[perm[i]];
        str += c === 0 ? 0 : 3 - c;
      }
    } else {
      for (let i = 0; i < POINT_COUNT; i++) str += b[perm[i]];
    }
    if (bestKey === null || str < bestKey) {
      bestKey = str;
      bestSym = sym;
    }
  }
  return { key: bestKey + myHand + oppHand, sym: bestSym, swapped: swapColors };
}

export const canonicalPositionKey = (s) => canonicalPosition(s).key;

function formsMill(board, to, color, from) {
  for (const line of MILLS_BY_POINT[to]) {
    let complete = true;
    for (const p of line) {
      if (p === to) continue;
      if (p === from || board[p] !== color) {
        complete = false;
        break;
      }
    }
    if (complete) return true;
  }
  return false;
}

export function inMill(board, point, color) {
  for (const line of MILLS_BY_POINT[point]) {
    if (board[line[0]] === color && board[line[1]] === color && board[line[2]] === color) {
      return true;
    }
  }
  return false;
}

// Opponent pieces that may be captured: pieces outside mills,
// or every piece if all of them are in mills.
function capturable(board, opp) {
  const free = [];
  const all = [];
  for (let p = 0; p < POINT_COUNT; p++) {
    if (board[p] !== opp) continue;
    all.push(p);
    if (!inMill(board, p, opp)) free.push(p);
  }
  return free.length > 0 ? free : all;
}

export function isFlying(s, color) {
  return s.hand[color] === 0 && s.onBoard[color] === 3;
}

export function legalMoves(s) {
  const me = s.turn;
  const opp = other(me);
  const board = s.board;
  const moves = [];

  const add = (from, to) => {
    if (formsMill(board, to, me, from)) {
      for (const r of capturable(board, opp)) moves.push({ from, to, remove: r });
    } else {
      moves.push({ from, to, remove: -1 });
    }
  };

  if (s.hand[me] > 0) {
    for (let p = 0; p < POINT_COUNT; p++) if (board[p] === EMPTY) add(-1, p);
  } else if (isFlying(s, me)) {
    for (let from = 0; from < POINT_COUNT; from++) {
      if (board[from] !== me) continue;
      for (let to = 0; to < POINT_COUNT; to++) if (board[to] === EMPTY) add(from, to);
    }
  } else {
    for (let from = 0; from < POINT_COUNT; from++) {
      if (board[from] !== me) continue;
      for (const to of ADJACENT[from]) if (board[to] === EMPTY) add(from, to);
    }
  }
  return moves;
}

// Mutates the state. Returns an undo record for undoMove().
export function applyMove(s, m) {
  const me = s.turn;
  const opp = other(me);
  const undo = { m, quiet: s.quiet };
  if (m.from === -1) {
    s.hand[me]--;
    s.onBoard[me]++;
  } else {
    s.board[m.from] = EMPTY;
  }
  s.board[m.to] = me;
  if (m.remove >= 0) {
    s.board[m.remove] = EMPTY;
    s.onBoard[opp]--;
  }
  s.quiet = m.from === -1 || m.remove >= 0 ? 0 : s.quiet + 1;
  s.turn = opp;
  return undo;
}

export function undoMove(s, undo) {
  const m = undo.m;
  const opp = s.turn;
  const me = other(opp);
  s.turn = me;
  s.quiet = undo.quiet;
  if (m.remove >= 0) {
    s.board[m.remove] = opp;
    s.onBoard[opp]++;
  }
  s.board[m.to] = EMPTY;
  if (m.from === -1) {
    s.hand[me]++;
    s.onBoard[me]--;
  } else {
    s.board[m.from] = me;
  }
}

// winner: WHITE / BLACK, or 0 for a draw.
export function getResult(s) {
  const me = s.turn;
  const opp = other(me);
  if (totalPieces(s, me) < 3) return { over: true, winner: opp, reason: 'pieces' };
  if (totalPieces(s, opp) < 3) return { over: true, winner: me, reason: 'pieces' };
  if (s.quiet >= RULES.quietPliesForDraw) return { over: true, winner: 0, reason: 'quiet' };
  if (legalMoves(s).length === 0) return { over: true, winner: opp, reason: 'blocked' };
  return { over: false, winner: 0, reason: '' };
}

export const sameMove = (a, b) =>
  !!a && !!b && a.from === b.from && a.to === b.to && a.remove === b.remove;
