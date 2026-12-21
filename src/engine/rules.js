/**
 * Game rules: state, incremental Zobrist hashing, legal moves,
 * applying/undoing moves, canonical 32-way symmetry keys, and terminal checks.
 */
import { ADJACENT, MILLS_BY_POINT, SYMMETRIES, EMPTY, WHITE, BLACK, POINT_COUNT, other } from './board.js';

// Precompute 24-bit bitboard masks for every mill line containing point p (excluding p itself).
// Build exact partner pairs (excluding point p itself).
const POINT_MILL_MASKS = Array.from({ length: POINT_COUNT }, (_, p) =>
  MILLS_BY_POINT[p].map((line) => {
    let m = 0;
    for (const q of line) if (q !== p) m |= 1 << q;
    return m;
  })
);

function computeMasks(board) {
  let w = 0;
  let b = 0;
  for (let p = 0; p < POINT_COUNT; p++) {
    const c = board[p];
    if (c === WHITE) w |= 1 << p;
    else if (c === BLACK) b |= 1 << p;
  }
  return [w, b];
}

function formsMillBit(myMask, to, from) {
  const m = from >= 0 ? (myMask & ~(1 << from)) : myMask;
  const lines = POINT_MILL_MASKS[to];
  for (let i = 0; i < lines.length; i++) {
    if ((m & lines[i]) === lines[i]) return true;
  }
  return false;
}

function inMillBit(mask, point) {
  const lines = POINT_MILL_MASKS[point];
  for (let i = 0; i < lines.length; i++) {
    if ((mask & lines[i]) === lines[i]) return true;
  }
  return false;
}
import {
  Z_PIECE_HI,
  Z_PIECE_LO,
  Z_HAND_HI,
  Z_HAND_LO,
  Z_TURN_HI,
  Z_TURN_LO,
  computeZobrist,
} from './zobrist.js';
import { RULES } from '../config.js';

// A move is { from, to, remove }. from = -1 means "place from hand", remove = -1 means "no capture".

export function createState() {
  const s = {
    board: new Array(POINT_COUNT).fill(EMPTY),
    hand: [0, 9, 9],
    onBoard: [0, 0, 0],
    turn: WHITE,
    quiet: 0,
    wMask: 0,
    bMask: 0,
    zHi: 0,
    zLo: 0,
  };
  const [hi, lo] = computeZobrist(s);
  s.zHi = hi;
  s.zLo = lo;
  return s;
}

/** Copy a game state, including its bitboards and hash. */
export function cloneState(s) {
  const c = {
    board: s.board.slice(),
    hand: s.hand.slice(),
    onBoard: s.onBoard.slice(),
    turn: s.turn,
    quiet: s.quiet,
    wMask: s.wMask,
    bMask: s.bMask,
    zHi: s.zHi,
    zLo: s.zLo,
  };
  if (c.wMask === undefined || c.bMask === undefined) {
    const [wm, bm] = computeMasks(c.board);
    c.wMask = wm;
    c.bMask = bm;
  }
  if (c.zHi === undefined || c.zLo === undefined) {
    const [hi, lo] = computeZobrist(c);
    c.zHi = hi;
    c.zLo = lo;
  }
  return c;
}

/** Stones a colour still owns: on the board plus in hand. */
export const totalPieces = (s, color) => s.onBoard[color] + s.hand[color];

// Exact orientation key (used for threefold repetition checks in real play).
export function positionKey(s) {
  return s.board.join('') + s.turn + s.hand[1] + s.hand[2];
}

// 32-way symmetry-normalized canonical key (16 spatial x 2 color-swap).
// Used for cross-game exp/var learning where White & Black share lessons.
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

/** String key shared by all 32 symmetric copies of a position. */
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

/** True when the stone on `point` belongs to a completed mill. */
export function inMill(board, point, color) {
  for (const line of MILLS_BY_POINT[point]) {
    if (board[line[0]] === color && board[line[1]] === color && board[line[2]] === color) {
      return true;
    }
  }
  return false;
}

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

/** A colour flies once it is down to 3 stones with none left in hand. */
export function isFlying(s, color) {
  return s.hand[color] === 0 && s.onBoard[color] === 3;
}

function capturableBit(oppMask) {
  const free = [];
  const all = [];
  let m = oppMask;
  while (m) {
    const bit = m & -m;
    const p = 31 - Math.clz32(bit);
    m ^= bit;
    all.push(p);
    if (!inMillBit(oppMask, p)) free.push(p);
  }
  return free.length > 0 ? free : all;
}

/** All legal moves for the side to move; a mill-forming move carries its `remove` target. */
export function legalMoves(s) {
  const me = s.turn;
  const opp = other(me);
  const board = s.board;
  const myMask = s.wMask !== undefined ? (me === WHITE ? s.wMask : s.bMask) : computeMasks(board)[me === WHITE ? 0 : 1];
  const oppMask = s.wMask !== undefined ? (opp === WHITE ? s.wMask : s.bMask) : computeMasks(board)[opp === WHITE ? 0 : 1];
  const moves = [];

  const add = (from, to) => {
    if (formsMillBit(myMask, to, from)) {
      for (const r of capturableBit(oppMask)) moves.push({ from, to, remove: r });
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

// Fast capture-only move generator used by quiescence search at horizon.
export function captureMoves(s) {
  const me = s.turn;
  const opp = other(me);
  const board = s.board;
  const myMask = s.wMask !== undefined ? (me === WHITE ? s.wMask : s.bMask) : computeMasks(board)[me === WHITE ? 0 : 1];
  const oppMask = s.wMask !== undefined ? (opp === WHITE ? s.wMask : s.bMask) : computeMasks(board)[opp === WHITE ? 0 : 1];
  const moves = [];

  const addIfMill = (from, to) => {
    if (formsMillBit(myMask, to, from)) {
      for (const r of capturableBit(oppMask)) moves.push({ from, to, remove: r });
    }
  };

  if (s.hand[me] > 0) {
    for (let p = 0; p < POINT_COUNT; p++) if (board[p] === EMPTY) addIfMill(-1, p);
  } else if (isFlying(s, me)) {
    for (let from = 0; from < POINT_COUNT; from++) {
      if (board[from] !== me) continue;
      for (let to = 0; to < POINT_COUNT; to++) if (board[to] === EMPTY) addIfMill(from, to);
    }
  } else {
    for (let from = 0; from < POINT_COUNT; from++) {
      if (board[from] !== me) continue;
      for (const to of ADJACENT[from]) if (board[to] === EMPTY) addIfMill(from, to);
    }
  }
  return moves;
}

// Mutates state in place with O(1) incremental Zobrist hash updates.
export function applyMove(s, m) {
  const me = s.turn;
  const opp = other(me);
  const undo = { m, quiet: s.quiet, wMask: s.wMask, bMask: s.bMask, zHi: s.zHi, zLo: s.zLo };
  let hi = s.zHi;
  let lo = s.zLo;
  let wM = s.wMask;
  let bM = s.bMask;
  const isW = me === WHITE;

  if (m.from === -1) {
    hi ^= Z_HAND_HI[me][s.hand[me]] ^ Z_HAND_HI[me][s.hand[me] - 1];
    lo ^= Z_HAND_LO[me][s.hand[me]] ^ Z_HAND_LO[me][s.hand[me] - 1];
    s.hand[me]--;
    s.onBoard[me]++;
  } else {
    s.board[m.from] = EMPTY;
    const fromBit = 1 << m.from;
    if (isW) wM ^= fromBit; else bM ^= fromBit;
    hi ^= Z_PIECE_HI[me][m.from];
    lo ^= Z_PIECE_LO[me][m.from];
  }

  s.board[m.to] = me;
  const toBit = 1 << m.to;
  if (isW) wM |= toBit; else bM |= toBit;
  hi ^= Z_PIECE_HI[me][m.to];
  lo ^= Z_PIECE_LO[me][m.to];

  if (m.remove >= 0) {
    s.board[m.remove] = EMPTY;
    s.onBoard[opp]--;
    const remBit = 1 << m.remove;
    if (isW) bM ^= remBit; else wM ^= remBit;
    hi ^= Z_PIECE_HI[opp][m.remove];
    lo ^= Z_PIECE_LO[opp][m.remove];
  }

  s.quiet = m.from === -1 || m.remove >= 0 ? 0 : s.quiet + 1;
  s.turn = opp;
  s.wMask = wM;
  s.bMask = bM;
  s.zHi = (hi ^ Z_TURN_HI) >>> 0;
  s.zLo = (lo ^ Z_TURN_LO) >>> 0;
  return undo;
}

/** Reverse a move made with applyMove, using the record that applyMove returned. */
export function undoMove(s, undo) {
  const m = undo.m;
  const opp = s.turn;
  const me = other(opp);
  s.turn = me;
  s.quiet = undo.quiet;
  s.wMask = undo.wMask;
  s.bMask = undo.bMask;
  s.zHi = undo.zHi;
  s.zLo = undo.zLo;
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

/** Game status {over, winner, reason}; winner 0 means a draw. */
export function getResult(s) {
  const me = s.turn;
  const opp = other(me);
  if (totalPieces(s, me) < 3) return { over: true, winner: opp, reason: 'pieces' };
  if (totalPieces(s, opp) < 3) return { over: true, winner: me, reason: 'pieces' };
  if (s.quiet >= RULES.quietPliesForDraw) return { over: true, winner: 0, reason: 'quiet' };
  if (legalMoves(s).length === 0) return { over: true, winner: opp, reason: 'blocked' };
  return { over: false, winner: 0, reason: '' };
}

/** True when two moves have the same from, to and remove. */
export const sameMove = (a, b) =>
  !!a && !!b && a.from === b.from && a.to === b.to && a.remove === b.remove;

/** Rebuild the bitboards from `board` (call after editing a state by hand). */
export function syncMasks(s) {
  const [w, b] = computeMasks(s.board);
  s.wMask = w;
  s.bMask = b;
  return s;
}
